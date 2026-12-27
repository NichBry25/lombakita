// @vitest-environment node
//
// The Redis client is a stand-in that keeps a real count per key, so the limiter and the single-use
// key run as they do with a live Redis.

import { beforeEach, describe, expect, it, vi } from "vitest";

const { redisState, capture } = vi.hoisted(() => ({
  redisState: { counts: new Map<string, number>(), keys: new Set<string>() },
  capture: vi.fn(),
}));

vi.mock("@/server/redis/client", () => ({
  getRedisClient: () => ({
    status: "ready",
    incr: async (key: string) => {
      const count = (redisState.counts.get(key) ?? 0) + 1;
      redisState.counts.set(key, count);
      return count;
    },
    expire: async () => 1,
    ttl: async () => 60,
    set: async (key: string) => {
      if (redisState.keys.has(key)) return null;
      redisState.keys.add(key);
      return "OK";
    },
  }),
}));

vi.mock("@/config/env.server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/config/env.server")>();
  return { ...actual, serverEnv: { ...actual.serverEnv, redisUrl: "redis://stand-in" } };
});

vi.mock("@/server/observability/report-unexpected-error", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/observability/report-unexpected-error")>()),
  captureInSentryAfterResponse: capture,
}));

import { checkMcpCallLimit } from "@/server/mcp/mcp-call-limit";

const CLAUDE_ADDRESS = "160.79.104.10";

const callTimes = async (times: number) => {
  for (let sent = 0; sent < times; sent += 1) {
    const rate = await checkMcpCallLimit(CLAUDE_ADDRESS);
    expect(rate.allowed).toBe(true);
  }
};

beforeEach(() => {
  capture.mockReset();
  redisState.counts.clear();
  redisState.keys.clear();
});

describe("the alert of the shared Claude limit", () => {
  it("one warning at more than half", async () => {
    await callTimes(1500);
    expect(capture).toHaveBeenCalledTimes(0);

    await callTimes(1);
    expect(capture).toHaveBeenCalledTimes(1);

    // A new minute empties the counts, and the key of the hour stays.
    redisState.counts.clear();
    await callTimes(1501);
    expect(capture).toHaveBeenCalledTimes(1);

    redisState.counts.clear();
    redisState.keys.clear();
    capture.mockImplementation(() => {
      throw new Error("the alert does not go out");
    });
    await callTimes(1501);
    expect(capture).toHaveBeenCalledTimes(2);
  });

  it("the warning carries its message at the level warning", async () => {
    const captureMessage = vi.fn();

    await callTimes(1501);
    const [send] = capture.mock.calls[0]!;
    send.capture({ captureMessage });

    expect(captureMessage.mock.calls).toEqual([
      ["Claude callers used more than half of the shared MCP limit", { level: "warning" }],
    ]);
  });
});
