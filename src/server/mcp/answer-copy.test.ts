// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const { set } = vi.hoisted(() => ({ set: vi.fn(async () => "OK") }));

vi.mock("@/server/redis/client", () => ({
  getRedisClient: () => ({ status: "ready", set }),
}));

vi.mock("@/config/env.server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/config/env.server")>();
  return { ...actual, serverEnv: { ...actual.serverEnv, redisUrl: "redis://stand-in" } };
});

import { storeAnswerCopy } from "@/server/mcp/answer-copy";

beforeEach(() => {
  set.mockClear();
});

describe("the stored copy of an answer", () => {
  it("32768 bytes are stored, one byte more is not, and the expiry is 60 seconds", async () => {
    // Two bytes per character, so a count of characters would let twice the size through.
    const largest = "é".repeat(16384);

    await storeAnswerCopy("mcp:answer:largest", largest);
    await storeAnswerCopy("mcp:answer:too-large", `${largest}a`);

    expect(set.mock.calls).toEqual([["mcp:answer:largest", largest, "EX", 60]]);
  });
});
