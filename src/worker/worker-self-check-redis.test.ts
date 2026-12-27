// @vitest-environment node
//
// The Redis check over a real ioredis client that nothing answers. ioredis prints the host and port
// of a connection error itself when the client has no error listener.

import { createServer, type AddressInfo } from "node:net";
import { inspect } from "node:util";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  serverEnv: {
    appEnv: "preview" as string,
    redisUrl: undefined as string | undefined,
    sentryDsn: undefined as string | undefined,
  },
}));

vi.mock("@/server/runtime/assert-server-only", () => ({ assertServerOnly: vi.fn() }));
vi.mock("@/config/env.server", () => ({ serverEnv: mocks.serverEnv }));
vi.mock("@/server/db/probe", () => ({
  isDatabaseConfigured: () => true,
  probeDatabase: async () => undefined,
}));
vi.mock("@/server/db/database-identity-probe", () => ({
  probeDatabaseIdentity: async () => undefined,
}));
vi.mock("@/server/search/probe", () => ({
  isMeilisearchConfigured: () => true,
  probeMeilisearch: async () => undefined,
}));
vi.mock("@/server/storage/probe", () => ({
  isR2Configured: () => true,
  probeR2Bucket: async () => undefined,
}));

import { getRedisClient } from "@/server/redis/client";
import { runWorkerSelfCheck } from "@/worker/worker-self-check";

const findClosedPort = async (): Promise<number> => {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  await new Promise((resolve) => server.close(resolve));
  return port;
};

let printed: string[] = [];

beforeEach(async () => {
  const port = await findClosedPort();
  mocks.serverEnv.redisUrl = `redis://127.0.0.1:${port}`;
  vi.stubEnv("REDIS_URL", mocks.serverEnv.redisUrl);

  printed = [];
  for (const method of ["log", "warn", "error"] as const) {
    vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
      printed.push(inspect(args, { depth: 6 }));
    });
  }
});

afterEach(() => {
  getRedisClient().disconnect();
  globalThis.__lombakitaRedis = undefined;
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("runWorkerSelfCheck against a Redis that is down", () => {
  it("reports it and prints no address, on the first attempt or on a later retry", async () => {
    let retries = 0;
    getRedisClient().on("reconnecting", () => {
      retries += 1;
    });

    await runWorkerSelfCheck();
    await vi.waitFor(() => expect(retries).toBeGreaterThanOrEqual(4), { timeout: 5_000 });

    const output = printed.join("\n");
    expect(output).toContain("worker.self_check.failed");
    expect(output).toContain("redis");
    expect(output).not.toMatch(/127\.0\.0\.1|ECONNREFUSED \d/);
  });
});
