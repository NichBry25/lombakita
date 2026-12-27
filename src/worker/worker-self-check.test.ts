// @vitest-environment node
//
// How the checks behave among themselves, read from the log and from Sentry. The reports of failing
// probes reached through the bootstrap are in bootstrap.test.ts.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  isDatabaseConfigured: vi.fn(),
  isRedisConfigured: vi.fn(),
  isMeilisearchConfigured: vi.fn(),
  isR2Configured: vi.fn(),
  captureMessage: vi.fn(),
  logError: vi.fn(),
  logInfo: vi.fn(),
  probeDatabase: vi.fn(),
  probeDatabaseIdentity: vi.fn(),
  probeRedis: vi.fn(),
  probeMeilisearch: vi.fn(),
  probeR2: vi.fn(),
}));

vi.mock("@/server/runtime/assert-server-only", () => ({ assertServerOnly: vi.fn() }));
vi.mock("@/config/env.server", () => ({
  serverEnv: { appEnv: "preview", sentryDsn: "https://key@o1.ingest.sentry.io/2" },
}));
vi.mock("@/lib/logger", () => ({
  logger: { warn: vi.fn(), error: mocks.logError, info: mocks.logInfo },
}));
vi.mock("@sentry/node", () => ({
  captureMessage: mocks.captureMessage,
  withScope: (run: (scope: { addEventProcessor: () => void }) => void) =>
    run({ addEventProcessor: () => undefined }),
}));
vi.mock("@/server/redis/client", () => ({ getRedisClient: () => ({ on: () => undefined }) }));
vi.mock("@/server/db/probe", () => ({
  isDatabaseConfigured: mocks.isDatabaseConfigured,
  probeDatabase: mocks.probeDatabase,
}));
vi.mock("@/server/db/database-identity-probe", () => ({
  probeDatabaseIdentity: mocks.probeDatabaseIdentity,
}));
vi.mock("@/server/redis/probe", () => ({
  isRedisConfigured: mocks.isRedisConfigured,
  probeRedis: mocks.probeRedis,
}));
vi.mock("@/server/search/probe", () => ({
  isMeilisearchConfigured: mocks.isMeilisearchConfigured,
  probeMeilisearch: mocks.probeMeilisearch,
}));
vi.mock("@/server/storage/probe", () => ({
  isR2Configured: mocks.isR2Configured,
  probeR2Bucket: mocks.probeR2,
}));

import { runWorkerSelfCheck } from "@/worker/worker-self-check";

const reported = (): [string, unknown][] => {
  return mocks.captureMessage.mock.calls.map(([message, context]) => [
    message as string,
    (context as { extra: { failure: unknown } }).extra.failure,
  ]);
};

const completedLines = (): unknown[] => {
  return mocks.logInfo.mock.calls
    .filter(([message]) => message === "worker.self_check.completed")
    .map(([, meta]) => meta);
};

const neverAnswers = () => new Promise<void>(() => undefined);

beforeEach(() => {
  vi.resetAllMocks();
  mocks.isDatabaseConfigured.mockReturnValue(true);
  mocks.isRedisConfigured.mockReturnValue(true);
  mocks.isMeilisearchConfigured.mockReturnValue(true);
  mocks.isR2Configured.mockReturnValue(true);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("runWorkerSelfCheck", () => {
  it("reports a failing check while another one has not answered yet", async () => {
    mocks.probeMeilisearch.mockImplementation(neverAnswers);
    mocks.probeDatabaseIdentity.mockRejectedValue(new Error("down"));
    mocks.probeRedis.mockRejectedValue(new Error("down"));

    void runWorkerSelfCheck();

    await vi.waitFor(() => expect(mocks.captureMessage).toHaveBeenCalledTimes(2));
    expect(reported()).toContainEqual(["worker_self_check_redis", "Error"]);
    expect(reported()).toContainEqual(["worker_self_check_database_identity", "Error"]);
  });

  it("asks for the database identity after the database has answered a query", async () => {
    const order: string[] = [];
    mocks.probeDatabase.mockImplementation(async () => {
      await new Promise((resolve) => setImmediate(resolve));
      order.push("query answered");
    });
    mocks.probeDatabaseIdentity.mockImplementation(async () => {
      order.push("identity asked");
    });

    await runWorkerSelfCheck();

    expect(order).toEqual(["query answered", "identity asked"]);
    expect(mocks.probeDatabaseIdentity).toHaveBeenCalledWith("preview");
  });

  it("does not ask for the identity of a database that did not answer the query", async () => {
    mocks.probeDatabase.mockRejectedValue(new Error("down"));
    mocks.probeDatabaseIdentity.mockRejectedValue(new Error("down"));

    await runWorkerSelfCheck();

    expect(mocks.probeDatabaseIdentity).not.toHaveBeenCalled();
    expect(reported()).toEqual([["worker_self_check_postgres", "Error (after 2 attempts)"]]);
  });

  it("does not report a database that answers on the second attempt", async () => {
    mocks.probeDatabase.mockRejectedValueOnce(new Error("asleep"));

    await runWorkerSelfCheck();

    expect(mocks.probeDatabase).toHaveBeenCalledTimes(2);
    expect(mocks.captureMessage).not.toHaveBeenCalled();
    expect(mocks.logError).not.toHaveBeenCalled();
    expect(completedLines()).toEqual([{ failedChecks: [] }]);
  });

  it.each([
    ["postgres", mocks.isDatabaseConfigured, mocks.probeDatabase],
    ["redis", mocks.isRedisConfigured, mocks.probeRedis],
    ["meilisearch", mocks.isMeilisearchConfigured, mocks.probeMeilisearch],
    ["r2", mocks.isR2Configured, mocks.probeR2],
  ])(
    "reports %s as not configured when its settings are absent",
    async (check, isConfigured, probe) => {
      isConfigured.mockReturnValue(false);

      await runWorkerSelfCheck();

      expect(probe).not.toHaveBeenCalled();
      expect(reported()).toEqual([[`worker_self_check_${check}`, "not configured"]]);
      expect(mocks.logError).toHaveBeenCalledWith("worker.self_check.failed", {
        check,
        failure: "not configured",
      });
      expect(completedLines()).toEqual([{ failedChecks: [check] }]);
    },
  );

  it("asks the bucket check for the environment of the worker", async () => {
    await runWorkerSelfCheck();

    expect(mocks.probeR2).toHaveBeenCalledWith("preview");
  });

  it("reports the two bucket names of a mismatch", async () => {
    const mismatch = 'bucket: observed "lombakita-prod", expected "lombakita-preview"';
    mocks.probeR2.mockRejectedValue(new Error(mismatch));

    await runWorkerSelfCheck();

    expect(reported()).toEqual([["worker_self_check_r2", mismatch]]);
  });

  it("names the failed checks once in one completed line", async () => {
    mocks.probeR2.mockRejectedValue(new Error("down"));
    mocks.probeDatabaseIdentity.mockRejectedValue(new Error("down"));

    await runWorkerSelfCheck();

    expect(completedLines()).toEqual([{ failedChecks: ["database_identity", "r2"] }]);
  });

  it("reports a probe that does not answer within 30 seconds as no answer", async () => {
    vi.useFakeTimers();
    mocks.probeMeilisearch.mockImplementation(neverAnswers);

    const selfCheck = runWorkerSelfCheck();
    await vi.advanceTimersByTimeAsync(29_999);
    expect(mocks.captureMessage).not.toHaveBeenCalled();
    expect(completedLines()).toEqual([]);

    await vi.advanceTimersByTimeAsync(1);

    expect(reported()).toEqual([["worker_self_check_meilisearch", "no answer"]]);
    expect(completedLines()).toEqual([{ failedChecks: ["meilisearch"] }]);
    await selfCheck;
  });

  it("gives each of the two attempts at the database its own 30 seconds", async () => {
    vi.useFakeTimers();
    mocks.probeDatabase.mockImplementation(neverAnswers);

    const selfCheck = runWorkerSelfCheck();
    await vi.advanceTimersByTimeAsync(59_999);
    expect(mocks.captureMessage).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1);

    expect(reported()).toEqual([["worker_self_check_postgres", "no answer (after 2 attempts)"]]);
    await selfCheck;
  });

  it("leaves no timer behind once every probe has answered", async () => {
    vi.useFakeTimers();
    mocks.probeRedis.mockRejectedValue(new Error("down"));

    await runWorkerSelfCheck();

    expect(vi.getTimerCount()).toBe(0);
  });

  it.each([
    ["ENOTFOUND", "Error ENOTFOUND"],
    ["28P01", "Error 28P01"],
    ["search.internal.invalid", "Error"],
    ["10.20.30.44:5432", "Error"],
    [42, "Error"],
  ])("reports the driver code %s as %s and never the message", async (code, failure) => {
    const driverError = Object.assign(new Error("connect 10.20.30.45 refused"), { code });
    mocks.probeR2.mockRejectedValue(driverError);

    await runWorkerSelfCheck();

    expect(reported()).toEqual([["worker_self_check_r2", failure]]);
    expect(mocks.logError).toHaveBeenCalledWith("worker.self_check.failed", {
      check: "r2",
      failure,
    });
  });
});
