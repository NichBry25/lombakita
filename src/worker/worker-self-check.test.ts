// @vitest-environment node
//
// How the checks behave among themselves. What each one reports is covered in bootstrap.test.ts.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  isR2Configured: vi.fn(),
  report: vi.fn(),
  probeDatabase: vi.fn(),
  probeDatabaseIdentity: vi.fn(),
  probeRedis: vi.fn(),
  probeMeilisearch: vi.fn(),
  probeR2: vi.fn(),
}));

vi.mock("@/server/runtime/assert-server-only", () => ({ assertServerOnly: vi.fn() }));
vi.mock("@/config/env.server", () => ({ serverEnv: { appEnv: "preview" } }));
vi.mock("@/lib/logger", () => ({ logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() } }));
vi.mock("@/server/observability/worker-sentry", () => ({
  reportWorkerSelfCheckFailure: mocks.report,
}));
vi.mock("@/server/db/probe", () => ({
  isDatabaseConfigured: () => true,
  probeDatabase: mocks.probeDatabase,
}));
vi.mock("@/server/db/database-identity-probe", () => ({
  probeDatabaseIdentity: mocks.probeDatabaseIdentity,
}));
vi.mock("@/server/redis/probe", () => ({
  isRedisConfigured: () => true,
  probeRedis: mocks.probeRedis,
}));
vi.mock("@/server/search/probe", () => ({
  isMeilisearchConfigured: () => true,
  probeMeilisearch: mocks.probeMeilisearch,
}));
vi.mock("@/server/storage/probe", () => ({
  isR2Configured: mocks.isR2Configured,
  probeR2: mocks.probeR2,
}));

import { runWorkerSelfCheck } from "@/worker/worker-self-check";

beforeEach(() => {
  vi.resetAllMocks();
  mocks.isR2Configured.mockReturnValue(true);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("runWorkerSelfCheck", () => {
  it("reports a failing check while another one has not answered yet", async () => {
    mocks.probeMeilisearch.mockReturnValue(new Promise<void>(() => undefined));
    mocks.probeDatabaseIdentity.mockRejectedValue(new Error("down"));
    mocks.probeRedis.mockRejectedValue(new Error("down"));

    void runWorkerSelfCheck();

    await vi.waitFor(() => expect(mocks.report).toHaveBeenCalledTimes(2));
    expect(mocks.report).toHaveBeenCalledWith({ check: "redis", failure: "Error" });
    expect(mocks.report).toHaveBeenCalledWith({ check: "database_identity", failure: "Error" });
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

  it("does not report a database that answers on the second attempt", async () => {
    mocks.probeDatabase.mockRejectedValueOnce(new Error("asleep"));

    await runWorkerSelfCheck();

    expect(mocks.probeDatabase).toHaveBeenCalledTimes(2);
    expect(mocks.report).not.toHaveBeenCalled();
  });

  it("neither probes nor reports a service whose settings are absent", async () => {
    mocks.isR2Configured.mockReturnValue(false);

    await runWorkerSelfCheck();

    expect(mocks.probeR2).not.toHaveBeenCalled();
    expect(mocks.report).not.toHaveBeenCalled();
  });
});
