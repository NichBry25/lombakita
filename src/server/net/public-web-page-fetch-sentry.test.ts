// @vitest-environment node

// Runs in a child process: Sentry hooks node:http only when it is required after the client starts,
// and vitest on Node 20 loads node:http before any test code runs.

import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";

type SentryChildReport = {
  node: string;
  page: {
    outcome: string;
    requests: number;
    httpBreadcrumbs: number;
    sentryTrace: boolean;
    baggage: boolean;
  };
  redirect: {
    outcome: string;
    requests: number;
    httpBreadcrumbs: number;
    sentryTrace: boolean[];
    baggage: boolean[];
  };
  plain: { httpBreadcrumbs: number; sentryTrace: boolean };
};

const CHILD_TIMEOUT_MS = 60_000;

let report: SentryChildReport;

const runSentryChild = (): SentryChildReport => {
  const childScript = resolve(import.meta.dirname, "public-web-page-fetch-sentry-child.cjs");
  const fetchModule = resolve(import.meta.dirname, "public-web-page-fetch.ts");
  const output = execFileSync(
    process.execPath,
    ["--require", "tsx/cjs", childScript, fetchModule],
    { encoding: "utf8", timeout: CHILD_TIMEOUT_MS },
  );
  const childLine = output.trim().split("\n").pop() ?? "";
  console.log(`CHILD LINE ${process.version}: ${childLine}`);
  return JSON.parse(childLine) as SentryChildReport;
};

beforeAll(() => {
  report = runSentryChild();
}, CHILD_TIMEOUT_MS + 5_000);

describe("the page fetch and Sentry", () => {
  it("a fetch of the page records no http breadcrumb and sends no trace header", () => {
    expect(report.page.outcome).toBe("text");
    expect(report.page.requests).toBe(1);
    expect(report.page.httpBreadcrumbs).toBe(0);
    expect(report.page.sentryTrace).toBe(false);
    expect(report.page.baggage).toBe(false);
  });

  it("a fetch through one redirect records no http breadcrumb on either hop", () => {
    expect(report.redirect.outcome).toBe("text");
    expect(report.redirect.requests).toBe(2);
    expect(report.redirect.httpBreadcrumbs).toBe(0);
    expect(report.redirect.sentryTrace).toEqual([false, false]);
    expect(report.redirect.baggage).toEqual([false, false]);
  });

  it("a plain node:http request in the same process records an http breadcrumb and sends a trace header", () => {
    expect(report.plain.httpBreadcrumbs).toBe(1);
    expect(report.plain.sentryTrace).toBe(true);
  });
});
