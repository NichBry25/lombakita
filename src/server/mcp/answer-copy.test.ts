// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const { counts, set, expire, siteOrigin } = vi.hoisted(() => ({
  counts: new Map<string, number>(),
  set: vi.fn(async () => "OK"),
  expire: vi.fn(async () => 1),
  siteOrigin: { current: "https://satu.example" },
}));

vi.mock("@/server/redis/client", () => ({
  getRedisClient: () => ({
    status: "ready",
    set,
    expire,
    ttl: async () => 60,
    incr: async (key: string) => {
      const count = (counts.get(key) ?? 0) + 1;
      counts.set(key, count);
      return count;
    },
  }),
}));

vi.mock("@/config/env.server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/config/env.server")>();
  return { ...actual, serverEnv: { ...actual.serverEnv, redisUrl: "redis://stand-in" } };
});

vi.mock("@/config/site-url", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/config/site-url")>()),
  resolveSiteOrigin: () => siteOrigin.current,
}));

import { answerCopyKey, storeAnswerCopy } from "@/server/mcp/answer-copy";

beforeEach(() => {
  counts.clear();
  set.mockClear();
  expire.mockClear();
  siteOrigin.current = "https://satu.example";
});

describe("the stored copy of an answer", () => {
  it("32768 bytes are stored, one byte more is not, and the expiry is 60 seconds", async () => {
    // Two bytes per character, so a count of characters would let twice the size through.
    const largest = "é".repeat(16384);

    await storeAnswerCopy("mcp:answer:largest", largest);
    await storeAnswerCopy("mcp:answer:too-large", `${largest}a`);

    expect(set.mock.calls).toEqual([["mcp:answer:largest", largest, "EX", 60]]);
  });

  it("no copy is stored above the shared bound", async () => {
    counts.set("rl:mcp-answer-copy:shared", 1499);

    await storeAnswerCopy("mcp:answer:last", "ke1500");
    await storeAnswerCopy("mcp:answer:above", "ke1501");

    expect(set.mock.calls).toEqual([["mcp:answer:last", "ke1500", "EX", 60]]);

    counts.clear();
    await storeAnswerCopy("mcp:answer:first", "ke1");

    expect(expire.mock.calls).toEqual([["rl:mcp-answer-copy:shared", 60]]);
  });

  it("another site origin has another key", () => {
    const first = answerCopyKey("search_competitions", { q: "robot" });
    siteOrigin.current = "https://dua.example";
    const second = answerCopyKey("search_competitions", { q: "robot" });

    expect(first).not.toBe(second);
    siteOrigin.current = "https://satu.example";
    expect(answerCopyKey("search_competitions", { q: "robot" })).toBe(first);
  });
});
