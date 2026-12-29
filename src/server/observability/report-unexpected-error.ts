import { after } from "next/server";
import { logger } from "@/lib/logger";

const SENTRY_FLUSH_TIMEOUT_MS = 2000;

type UnexpectedErrorDetails = { errorClass: string; stackFrames?: string } | { errorType: string };

/**
 * The "at" lines of an error's stack. The stack opens with the message, which can span several
 * lines and carry query parameters, so those opening lines are dropped by count.
 */
const readStackFrames = (stack: string, message: string): string =>
  stack
    .split("\n")
    .slice(message.split("\n").length)
    .filter((line) => line.trimStart().startsWith("at "))
    .join("\n");

const describeUnexpectedError = (error: unknown): UnexpectedErrorDetails => {
  if (!(error instanceof Error)) {
    return { errorType: typeof error };
  }
  // Reporting must never replace the caller's fixed answer, so an error whose fields cannot be
  // read as text is described by its class alone.
  try {
    const { stack, message } = error;
    const errorClass = String(error.constructor.name);
    if (typeof stack !== "string" || typeof message !== "string") {
      return { errorClass };
    }
    return { errorClass, stackFrames: readStackFrames(stack, message) };
  } catch {
    return { errorClass: "unreadable" };
  }
};

type SentryCapture = (sentry: typeof import("@sentry/nextjs")) => void;

type SentrySend = {
  // The log event a failed or skipped send is recorded under, and the place it came from.
  logEvent: string;
  where: string;
  capture: SentryCapture;
};

const sendToSentryAndFlush = async ({ logEvent, where, capture }: SentrySend): Promise<void> => {
  try {
    const Sentry = await import("@sentry/nextjs");
    capture(Sentry);
    const flushed = await Sentry.flush(SENTRY_FLUSH_TIMEOUT_MS);
    if (!flushed) {
      logger.warn(`${logEvent}.sentry_unflushed`, { where });
    }
  } catch {
    logger.warn(`${logEvent}.sentry_failed`, { where });
  }
};

// NEXT_RUNTIME is set by Next.js in both of its runtimes and never by the Railway worker, which
// also loads this module (its own Sentry setup is src/server/observability/worker-sentry.ts).
// after() keeps a Vercel function alive until the flush settles, and throws outside a request.
export const captureInSentryAfterResponse = (send: SentrySend): void => {
  if (!process.env.NEXT_RUNTIME) {
    return;
  }
  try {
    after(() => sendToSentryAndFlush(send));
  } catch {
    logger.warn(`${send.logEvent}.sentry_skipped`, { where: send.where });
  }
};

/**
 * Records an error that a caller did not expect, before the caller answers with its fixed error.
 * The log line carries only the error's class and the "at" lines of its stack, never its message.
 * Inside Next.js the whole error also goes to Sentry, whose server beforeSend replaces a database
 * error's parameters (src/lib/observability/scrub-sentry-event.ts).
 */
export const reportUnexpectedError = (where: string, error: unknown): void => {
  logger.error("route.unexpected_error", { where, ...describeUnexpectedError(error) });
  captureInSentryAfterResponse({
    logEvent: "route.unexpected_error",
    where,
    capture: (Sentry) => Sentry.captureException(error, { tags: { where } }),
  });
};

const errorWithSummaryAsText = (summary: string, details: UnexpectedErrorDetails): Error => {
  const stackFrames = "stackFrames" in details ? details.stackFrames : "";
  const stripped = new Error(summary);
  stripped.stack = `Error: ${summary}\n${stackFrames}`;
  return stripped;
};

/**
 * As reportUnexpectedError, for a caller whose errors can quote what a person wrote. Sentry gets an
 * error made of the summary and the "at" lines of the stack, and neither the message nor the cause
 * of the error itself.
 */
export const reportUnexpectedErrorWithoutText = (
  where: string,
  error: unknown,
  summary: string,
): void => {
  const details = describeUnexpectedError(error);
  logger.error("route.unexpected_error", { where, ...details });
  const stripped = errorWithSummaryAsText(summary, details);
  captureInSentryAfterResponse({
    logEvent: "route.unexpected_error",
    where,
    capture: (Sentry) => Sentry.captureException(stripped, { tags: { where } }),
  });
};
