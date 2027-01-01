import type { Breadcrumb, Event, StackFrame } from "@sentry/nextjs";
import { ACCOUNT_STATE_UNAVAILABLE_MESSAGE } from "./account-state-unavailable";

// The `where` tag of a report sent while an account is being de-identified.
export const ACCOUNT_DEIDENTIFICATION_REPORT_WHERE = "an account de-identification";

export const ALLOWED_REQUEST_HEADERS = new Set([
  "user-agent",
  "accept-language",
  "content-type",
  "host",
  "x-vercel-id",
]);

function stripUrlSuffix(url: string): string {
  const suffixStart = url.search(/[?#]/);
  return suffixStart === -1 ? url : url.slice(0, suffixStart);
}

function stripSentryFrameContext(frame: StackFrame): StackFrame {
  const strippedFrame = { ...frame };
  delete strippedFrame.vars;
  delete strippedFrame.pre_context;
  delete strippedFrame.context_line;
  delete strippedFrame.post_context;
  return strippedFrame;
}

function scrubSentryRequest(request: NonNullable<Event["request"]>): NonNullable<Event["request"]> {
  const scrubbedRequest = { ...request };
  delete scrubbedRequest.cookies;
  delete scrubbedRequest.data;
  delete scrubbedRequest.query_string;
  delete scrubbedRequest.env;

  if (request.headers) {
    const allowedHeaders = Object.entries(request.headers).filter(([name]) =>
      ALLOWED_REQUEST_HEADERS.has(name.toLowerCase()),
    );
    scrubbedRequest.headers = Object.fromEntries(allowedHeaders);
  }

  if (typeof request.url === "string") {
    scrubbedRequest.url = stripUrlSuffix(request.url);
  }

  return scrubbedRequest;
}

// A request path, breadcrumb or inherited scope can identify an account despite a safe exception.
function withholdAmbientContext<T extends Event>(
  event: T,
  onlyTags: NonNullable<Event["tags"]>,
): T {
  const withheldEvent = { ...event };
  delete withheldEvent.request;
  delete withheldEvent.contexts;
  delete withheldEvent.extra;
  delete withheldEvent.breadcrumbs;
  delete withheldEvent.transaction;
  withheldEvent.tags = onlyTags;
  if (withheldEvent.exception?.values) {
    withheldEvent.exception = {
      ...withheldEvent.exception,
      values: withheldEvent.exception.values.map((exception) => ({
        ...exception,
        stacktrace: exception.stacktrace
          ? {
              ...exception.stacktrace,
              frames: exception.stacktrace.frames?.map(stripSentryFrameContext),
            }
          : undefined,
      })),
    };
  }
  return withheldEvent;
}

export function scrubSentryEvent<T extends Event>(event: T): T {
  const scrubbedEvent = { ...event };
  delete scrubbedEvent.user;

  if (event.request) {
    scrubbedEvent.request = scrubSentryRequest(event.request);
  }

  const nextjs = event.contexts?.nextjs;
  if (typeof nextjs?.request_path === "string") {
    scrubbedEvent.contexts = {
      ...event.contexts,
      nextjs: { ...nextjs, request_path: stripUrlSuffix(nextjs.request_path) },
    };
  }

  const chainHasDrizzle =
    event.exception?.values?.some(({ value }) => value?.includes("Failed query:")) ?? false;
  if (chainHasDrizzle && event.exception?.values) {
    scrubbedEvent.exception = {
      ...event.exception,
      values: event.exception.values.map((exception) => {
        const value = exception.value;
        const queryStart = value?.indexOf("Failed query:") ?? -1;
        if (!value || queryStart === -1) {
          return { ...exception, value: "[redacted: database error]" };
        }
        const paramsStart = value.indexOf("\nparams:", queryStart);
        if (paramsStart === -1) {
          return exception;
        }
        return { ...exception, value: `${value.slice(0, paramsStart)}\nparams: [redacted]` };
      }),
    };
  }

  if (event.breadcrumbs) {
    scrubbedEvent.breadcrumbs = event.breadcrumbs
      .map(scrubSentryBreadcrumb)
      .filter((breadcrumb): breadcrumb is Breadcrumb => breadcrumb !== null);
  }

  if (event.tags?.subsystem === "auth-live-account-read") {
    return withholdAmbientContext(scrubbedEvent, { subsystem: "auth-live-account-read" });
  }
  if (event.tags?.where === ACCOUNT_DEIDENTIFICATION_REPORT_WHERE) {
    return withholdAmbientContext(scrubbedEvent, { where: ACCOUNT_DEIDENTIFICATION_REPORT_WHERE });
  }

  return scrubbedEvent;
}

export function scrubServerSentryEvent<T extends Event>(event: T): T | null {
  const exceptions = event.exception?.values;
  if (
    event.tags?.subsystem !== "auth-live-account-read" &&
    exceptions?.length === 1 &&
    exceptions[0]?.value === ACCOUNT_STATE_UNAVAILABLE_MESSAGE
  ) {
    return null;
  }
  return scrubSentryEvent(event);
}

export function scrubSentryBreadcrumb(breadcrumb: Breadcrumb): Breadcrumb | null {
  if (breadcrumb.category === "console") {
    return null;
  }

  if (!breadcrumb.data) {
    return { ...breadcrumb };
  }

  const data = { ...breadcrumb.data };
  delete data["http.query"];
  delete data["http.fragment"];
  for (const key of ["url", "from", "to"]) {
    if (typeof data[key] === "string") {
      data[key] = stripUrlSuffix(data[key]);
    }
  }

  return { ...breadcrumb, data };
}
