// @vitest-environment node
//
// What a self check event holds when the real Sentry SDK sends it. Only the transport is replaced,
// by one that keeps the events in memory.

import { afterAll, describe, expect, it, vi } from "vitest";

type SentEvent = { message?: string; breadcrumbs?: unknown[] };

const mocks = vi.hoisted(() => ({ sentEvents: [] as unknown[] }));

vi.mock("@sentry/node", async (importOriginal) => {
  const sdk = await importOriginal<typeof import("@sentry/node")>();

  return {
    ...sdk,
    init: (options: Parameters<typeof sdk.init>[0]) =>
      sdk.init({
        ...options,
        transport: () => ({
          send: async (envelope) => {
            for (const [header, payload] of envelope[1]) {
              if (header.type === "event") {
                mocks.sentEvents.push(payload);
              }
            }
            return {};
          },
          flush: async () => true,
        }),
      }),
  };
});
vi.mock("@/server/runtime/assert-server-only", () => ({ assertServerOnly: vi.fn() }));
vi.mock("@/lib/logger", () => ({ logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() } }));
vi.mock("@/config/env.server", () => ({
  serverEnv: { appEnv: "preview", sentryDsn: "https://key@sentry.invalid/1" },
}));

import * as Sentry from "@sentry/node";
import {
  initializeWorkerSentry,
  reportWorkerSelfCheckFailure,
} from "@/server/observability/worker-sentry";

const PLANTED_URL = "http://search.internal.invalid:7700/health";

const sentEvent = (message: string): SentEvent | undefined => {
  return (mocks.sentEvents as SentEvent[]).find((event) => event.message === message);
};

afterAll(async () => {
  await Sentry.close(2_000);
});

describe("worker self check event", () => {
  it("is sent without breadcrumbs, and a later event of another path keeps them", async () => {
    initializeWorkerSentry();
    // The shape the SDK's own HTTP integration adds for an outgoing request.
    Sentry.addBreadcrumb({
      type: "http",
      category: "http",
      data: { url: PLANTED_URL, "http.method": "GET", status_code: 503 },
    });

    reportWorkerSelfCheckFailure({ check: "meilisearch", failure: "Error" });
    await Sentry.flush(2_000);

    const selfCheckEvent = sentEvent("worker_self_check_meilisearch");
    expect(selfCheckEvent).toBeDefined();
    expect(JSON.stringify(selfCheckEvent)).not.toContain("search.internal.invalid");
    expect(selfCheckEvent!.breadcrumbs).toBeUndefined();

    Sentry.captureMessage("another_path");
    await Sentry.flush(2_000);

    expect(JSON.stringify(sentEvent("another_path")?.breadcrumbs)).toContain(PLANTED_URL);
  });
});
