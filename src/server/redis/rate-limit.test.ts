// @vitest-environment node
//
// Redis-backed rate-limit primitive. These tests drive the primitive against
// a fake ioredis client (mocked getRedisClient) and assert the fail-open limiters (fixed-window,
// failed-attempt) and the fail-closed single-use consume, including the Redis-error branches.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/server/runtime/assert-server-only", () => ({ assertServerOnly: vi.fn() }));
vi.mock("@/lib/logger", () => ({ logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() } }));

const { captureExceptionMock } = vi.hoisted(() => ({ captureExceptionMock: vi.fn() }));
vi.mock("@sentry/nextjs", () => ({ captureException: captureExceptionMock }));

// Mutable (and hoisted, since the mock factory is hoisted above it) so individual tests can toggle
// "Redis not configured".
const { serverEnvMock } = vi.hoisted(() => ({
  serverEnvMock: { redisUrl: "redis://localhost:6379" as string | undefined },
}));
vi.mock("@/config/env.server", () => ({ serverEnv: serverEnvMock }));

const { getRedisClientMock } = vi.hoisted(() => ({ getRedisClientMock: vi.fn() }));
vi.mock("@/server/redis/client", () => ({ getRedisClient: getRedisClientMock }));

import {
  checkFailedAttemptLimitFailClosed,
  checkFixedWindowLimit,
  checkFixedWindowLimitFailClosed,
  clearFailedAttempts,
  consumeSingleUseToken,
  consumeStoredGrant,
  isFailedAttemptLimited,
  issueStoredGrant,
  recordFailedAttempt,
  recordFailedAttemptFailClosed,
} from "@/server/redis/rate-limit";

type FakeRedis = {
  status: string;
  connect: ReturnType<typeof vi.fn>;
  incr: ReturnType<typeof vi.fn>;
  expire: ReturnType<typeof vi.fn>;
  ttl: ReturnType<typeof vi.fn>;
  get: ReturnType<typeof vi.fn>;
  del: ReturnType<typeof vi.fn>;
  set: ReturnType<typeof vi.fn>;
  eval: ReturnType<typeof vi.fn>;
};

let redis: FakeRedis;

beforeEach(() => {
  serverEnvMock.redisUrl = "redis://localhost:6379";
  redis = {
    status: "ready",
    connect: vi.fn(async () => undefined),
    incr: vi.fn(),
    expire: vi.fn(async () => 1),
    ttl: vi.fn(),
    get: vi.fn(),
    del: vi.fn(async () => 1),
    set: vi.fn(),
    eval: vi.fn(),
  };
  getRedisClientMock.mockReturnValue(redis);
});

afterEach(() => {
  vi.clearAllMocks();
});

describe("checkFixedWindowLimit — fixed-window request limiter", () => {
  it("allows the first request and arms the TTL on the first increment", async () => {
    redis.incr.mockResolvedValue(1);

    const result = await checkFixedWindowLimit({ key: "rl:x", limit: 3, windowSeconds: 60 });

    expect(result).toEqual({ allowed: true, retryAfterSeconds: 0 });
    expect(redis.incr).toHaveBeenCalledWith("rl:x");
    expect(redis.expire).toHaveBeenCalledWith("rl:x", 60);
  });

  it("does not re-arm the TTL on subsequent increments within the window", async () => {
    redis.incr.mockResolvedValue(2);

    const result = await checkFixedWindowLimit({ key: "rl:x", limit: 3, windowSeconds: 60 });

    expect(result.allowed).toBe(true);
    expect(redis.expire).not.toHaveBeenCalled();
  });

  it("blocks once the count exceeds the limit and reports the live TTL as retryAfter", async () => {
    redis.incr.mockResolvedValue(4);
    redis.ttl.mockResolvedValue(42);

    const result = await checkFixedWindowLimit({ key: "rl:x", limit: 3, windowSeconds: 60 });

    expect(result).toEqual({ allowed: false, retryAfterSeconds: 42 });
  });

  it("re-arms a lost TTL (ttl < 0) so a blocked window can never become a permanent lockout", async () => {
    redis.incr.mockResolvedValue(4);
    redis.ttl.mockResolvedValue(-1);

    const result = await checkFixedWindowLimit({ key: "rl:x", limit: 3, windowSeconds: 60 });

    expect(result).toEqual({ allowed: false, retryAfterSeconds: 60 });
    expect(redis.expire).toHaveBeenCalledWith("rl:x", 60);
  });

  it("fails open (allowed) and records to Sentry on a Redis error", async () => {
    redis.incr.mockRejectedValue(new Error("redis down"));

    const result = await checkFixedWindowLimit({ key: "rl:x", limit: 3, windowSeconds: 60 });

    expect(result).toEqual({ allowed: true, retryAfterSeconds: 0 });
    expect(captureExceptionMock).toHaveBeenCalledTimes(1);
  });

  it.each(["reconnecting", "close", "end"])(
    "runs the command at once, without a wait, in the state %s",
    async (status) => {
      redis.status = status;
      redis.incr.mockResolvedValue(1);

      await checkFixedWindowLimit({ key: "rl:x", limit: 3, windowSeconds: 60 });

      // The fake client takes no listener, so a wait for it would fail before the command.
      expect(redis.incr).toHaveBeenCalledWith("rl:x");
      expect(redis.connect).not.toHaveBeenCalled();
    },
  );

  it("allows without touching Redis when REDIS_URL is not configured (no alert)", async () => {
    serverEnvMock.redisUrl = undefined;

    const result = await checkFixedWindowLimit({ key: "rl:x", limit: 3, windowSeconds: 60 });

    expect(result).toEqual({ allowed: true, retryAfterSeconds: 0 });
    expect(getRedisClientMock).not.toHaveBeenCalled();
    expect(captureExceptionMock).not.toHaveBeenCalled();
  });
});

describe("failed-attempt limiter", () => {
  it("isFailedAttemptLimited counts nothing and is true only at/over the limit", async () => {
    const check = { key: "rl:f", limit: 5, windowSeconds: 900 };
    redis.ttl.mockResolvedValue(300);
    redis.get.mockResolvedValueOnce("5");
    expect(await isFailedAttemptLimited(check)).toBe(true);

    redis.get.mockResolvedValueOnce("2");
    expect(await isFailedAttemptLimited(check)).toBe(false);

    redis.get.mockResolvedValueOnce(null);
    expect(await isFailedAttemptLimited(check)).toBe(false);

    expect(redis.incr).not.toHaveBeenCalled();
  });

  it("recordFailedAttempt increments and arms the TTL only when the counter has none", async () => {
    redis.ttl.mockResolvedValueOnce(-1).mockResolvedValueOnce(850);
    redis.incr.mockResolvedValueOnce(1);
    await recordFailedAttempt({ key: "rl:f", windowSeconds: 900 });
    expect(redis.expire).toHaveBeenCalledWith("rl:f", 900);

    redis.expire.mockClear();
    redis.incr.mockResolvedValueOnce(3);
    await recordFailedAttempt({ key: "rl:f", windowSeconds: 900 });
    expect(redis.expire).not.toHaveBeenCalled();
  });

  it("clearFailedAttempts deletes the counter key (success resets state)", async () => {
    await clearFailedAttempts("rl:f");
    expect(redis.del).toHaveBeenCalledWith("rl:f");
  });

  it("fails open (not limited) and records to Sentry on a Redis error", async () => {
    redis.get.mockRejectedValue(new Error("redis down"));

    const check = { key: "rl:f", limit: 5, windowSeconds: 900 };
    expect(await isFailedAttemptLimited(check)).toBe(false);
    expect(captureExceptionMock).toHaveBeenCalledTimes(1);
  });
});

describe("fail-closed failed-attempt limiter", () => {
  it("checkFailedAttemptLimitFailClosed is read-only and limited only at/over the limit", async () => {
    redis.get.mockResolvedValueOnce("2");
    expect(
      await checkFailedAttemptLimitFailClosed({ key: "rl:f", limit: 5, windowSeconds: 900 }),
    ).toEqual({ limited: false, retryAfterSeconds: 0 });

    redis.get.mockResolvedValueOnce(null);
    expect(
      await checkFailedAttemptLimitFailClosed({ key: "rl:f", limit: 5, windowSeconds: 900 }),
    ).toEqual({ limited: false, retryAfterSeconds: 0 });

    redis.get.mockResolvedValueOnce("5");
    redis.ttl.mockResolvedValueOnce(421);
    expect(
      await checkFailedAttemptLimitFailClosed({ key: "rl:f", limit: 5, windowSeconds: 900 }),
    ).toEqual({ limited: true, retryAfterSeconds: 421 });

    expect(redis.incr).not.toHaveBeenCalled();
  });

  it("reports at least 1 second, and the full window when the key has no live TTL", async () => {
    redis.get.mockResolvedValueOnce("5");
    redis.ttl.mockResolvedValueOnce(0);
    expect(
      await checkFailedAttemptLimitFailClosed({ key: "rl:f", limit: 5, windowSeconds: 900 }),
    ).toEqual({ limited: true, retryAfterSeconds: 1 });

    redis.get.mockResolvedValueOnce("7");
    redis.ttl.mockResolvedValueOnce(-1);
    expect(
      await checkFailedAttemptLimitFailClosed({ key: "rl:f", limit: 5, windowSeconds: 900 }),
    ).toEqual({ limited: true, retryAfterSeconds: 900 });
  });

  it("checkFailedAttemptLimitFailClosed throws and records to Sentry on a Redis error", async () => {
    redis.get.mockRejectedValue(new Error("redis down"));

    await expect(
      checkFailedAttemptLimitFailClosed({ key: "rl:f", limit: 5, windowSeconds: 900 }),
    ).rejects.toThrow("redis down");
    expect(captureExceptionMock).toHaveBeenCalledTimes(1);
  });

  it("checkFailedAttemptLimitFailClosed throws when REDIS_URL is not configured", async () => {
    serverEnvMock.redisUrl = undefined;

    await expect(
      checkFailedAttemptLimitFailClosed({ key: "rl:f", limit: 5, windowSeconds: 900 }),
    ).rejects.toThrow("failed-attempt limiter unavailable: REDIS_URL not configured");
    expect(getRedisClientMock).not.toHaveBeenCalled();
  });

  it("recordFailedAttemptFailClosed arms the TTL on a new key and leaves a live TTL alone", async () => {
    redis.incr.mockResolvedValueOnce(1);
    redis.ttl.mockResolvedValueOnce(-1);
    await recordFailedAttemptFailClosed({ key: "rl:f", windowSeconds: 900 });
    expect(redis.expire).toHaveBeenCalledWith("rl:f", 900);

    redis.expire.mockClear();
    redis.incr.mockResolvedValueOnce(3);
    redis.ttl.mockResolvedValueOnce(512);
    await recordFailedAttemptFailClosed({ key: "rl:f", windowSeconds: 900 });
    expect(redis.expire).not.toHaveBeenCalled();
  });

  it("recordFailedAttemptFailClosed arms the TTL of a key that has a count but no TTL", async () => {
    // A lost EXPIRE: the counter survived without an expiry. Without the re-arm it would never
    // reset and the account would stay locked for good.
    redis.incr.mockResolvedValueOnce(4);
    redis.ttl.mockResolvedValueOnce(-1);

    await recordFailedAttemptFailClosed({ key: "rl:f", windowSeconds: 900 });

    expect(redis.expire).toHaveBeenCalledWith("rl:f", 900);
  });

  it("recordFailedAttemptFailClosed throws and records to Sentry on a Redis error", async () => {
    redis.incr.mockRejectedValue(new Error("redis down"));

    await expect(
      recordFailedAttemptFailClosed({ key: "rl:f", windowSeconds: 900 }),
    ).rejects.toThrow("redis down");
    expect(captureExceptionMock).toHaveBeenCalledTimes(1);
  });

  it("recordFailedAttemptFailClosed throws when REDIS_URL is not configured", async () => {
    serverEnvMock.redisUrl = undefined;

    await expect(
      recordFailedAttemptFailClosed({ key: "rl:f", windowSeconds: 900 }),
    ).rejects.toThrow("failed-attempt limiter unavailable: REDIS_URL not configured");
    expect(getRedisClientMock).not.toHaveBeenCalled();
  });
});

describe("consumeSingleUseToken — fail-closed single-use", () => {
  it("returns true on first use (SET NX set the key)", async () => {
    redis.set.mockResolvedValue("OK");

    const result = await consumeSingleUseToken({ key: "nonce:1", ttlSeconds: 100 });

    expect(result).toBe(true);
    expect(redis.set).toHaveBeenCalledWith("nonce:1", "1", "EX", 100, "NX");
  });

  it("returns false on replay (key already existed)", async () => {
    redis.set.mockResolvedValue(null);

    const result = await consumeSingleUseToken({ key: "nonce:1", ttlSeconds: 100 });

    expect(result).toBe(false);
  });

  it("throws (fails closed) and records to Sentry on a Redis error", async () => {
    redis.set.mockRejectedValue(new Error("redis down"));

    await expect(consumeSingleUseToken({ key: "nonce:1", ttlSeconds: 100 })).rejects.toThrow();
    expect(captureExceptionMock).toHaveBeenCalledTimes(1);
  });

  it("throws (fails closed) when REDIS_URL is not configured", async () => {
    serverEnvMock.redisUrl = undefined;

    await expect(consumeSingleUseToken({ key: "nonce:1", ttlSeconds: 100 })).rejects.toThrow();
    expect(getRedisClientMock).not.toHaveBeenCalled();
  });

  it("clamps a non-positive TTL to at least 1 second", async () => {
    redis.set.mockResolvedValue("OK");

    await consumeSingleUseToken({ key: "nonce:1", ttlSeconds: 0 });

    expect(redis.set).toHaveBeenCalledWith("nonce:1", "1", "EX", 1, "NX");
  });
});

// The elevation grant primitive: an atomic "store a value, then read-and-delete it once"
// pair, fail-closed like consumeSingleUseToken (this backs an operational-role MFA gate, not a
// throttle).
describe("issueStoredGrant — fail-closed store", () => {
  it("writes the value with the requested TTL", async () => {
    redis.set.mockResolvedValue("OK");

    await issueStoredGrant({ key: "grant:1", value: "user_123", ttlSeconds: 120 });

    expect(redis.set).toHaveBeenCalledWith("grant:1", "user_123", "EX", 120);
  });

  it("clamps a non-positive TTL to at least 1 second", async () => {
    redis.set.mockResolvedValue("OK");

    await issueStoredGrant({ key: "grant:1", value: "user_123", ttlSeconds: 0 });

    expect(redis.set).toHaveBeenCalledWith("grant:1", "user_123", "EX", 1);
  });

  it("throws (fails closed) and records to Sentry on a Redis error", async () => {
    redis.set.mockRejectedValue(new Error("redis down"));

    await expect(
      issueStoredGrant({ key: "grant:1", value: "user_123", ttlSeconds: 120 }),
    ).rejects.toThrow();
    expect(captureExceptionMock).toHaveBeenCalledTimes(1);
  });

  it("throws (fails closed) when REDIS_URL is not configured", async () => {
    serverEnvMock.redisUrl = undefined;

    await expect(
      issueStoredGrant({ key: "grant:1", value: "user_123", ttlSeconds: 120 }),
    ).rejects.toThrow();
    expect(getRedisClientMock).not.toHaveBeenCalled();
  });
});

describe("consumeStoredGrant — fail-closed atomic get-and-delete", () => {
  it("returns the stored value via a single atomic EVAL, not a separate GET+DEL", async () => {
    redis.eval.mockResolvedValue("user_123");

    const result = await consumeStoredGrant("grant:1");

    expect(result).toBe("user_123");
    expect(redis.eval).toHaveBeenCalledTimes(1);
    expect(redis.eval).toHaveBeenCalledWith(expect.stringContaining("redis.call"), 1, "grant:1");
    // Neither client-side command ran — the read-then-delete is server-side and atomic, closing
    // the two-concurrent-consumers race a plain GET-then-DEL from the client would reopen.
    expect(redis.get).not.toHaveBeenCalled();
    expect(redis.del).not.toHaveBeenCalled();
  });

  it("returns null when the grant is missing, expired, or already consumed", async () => {
    redis.eval.mockResolvedValue(null);

    const result = await consumeStoredGrant("grant:1");

    expect(result).toBeNull();
  });

  it("throws (fails closed) and records to Sentry on a Redis error", async () => {
    redis.eval.mockRejectedValue(new Error("redis down"));

    await expect(consumeStoredGrant("grant:1")).rejects.toThrow();
    expect(captureExceptionMock).toHaveBeenCalledTimes(1);
  });

  it("throws (fails closed) when REDIS_URL is not configured", async () => {
    serverEnvMock.redisUrl = undefined;

    await expect(consumeStoredGrant("grant:1")).rejects.toThrow();
    expect(getRedisClientMock).not.toHaveBeenCalled();
  });
});

// The fail-CLOSED twin of checkFixedWindowLimit. The window arithmetic is shared, so what
// these tests are for is the direction it fails in — the property the operational surfaces depend
// on, and the one thing that differs from the limiter above.
describe("checkFixedWindowLimitFailClosed", () => {
  it("allows while the count is at or under the limit", async () => {
    redis.incr.mockResolvedValue(3);

    const result = await checkFixedWindowLimitFailClosed({
      key: "rl:mfa:ops_1",
      limit: 10,
      windowSeconds: 60,
    });

    expect(result).toEqual({ decision: "allowed" });
  });

  it("arms the TTL on the first request of a window", async () => {
    redis.incr.mockResolvedValue(1);

    await checkFixedWindowLimitFailClosed({ key: "rl:mfa:ops_1", limit: 10, windowSeconds: 60 });

    expect(redis.expire).toHaveBeenCalledWith("rl:mfa:ops_1", 60);
  });

  it("throttles once the count exceeds the limit, reporting the live TTL as the wait", async () => {
    redis.incr.mockResolvedValue(11);
    redis.ttl.mockResolvedValue(37);

    const result = await checkFixedWindowLimitFailClosed({
      key: "rl:mfa:ops_1",
      limit: 10,
      windowSeconds: 60,
    });

    expect(result).toEqual({ decision: "throttled", retryAfterSeconds: 37 });
  });

  it("re-arms a window whose TTL was lost, so a throttle can never become permanent", async () => {
    redis.incr.mockResolvedValue(11);
    redis.ttl.mockResolvedValue(-1);

    const result = await checkFixedWindowLimitFailClosed({
      key: "rl:mfa:ops_1",
      limit: 10,
      windowSeconds: 60,
    });

    expect(redis.expire).toHaveBeenLastCalledWith("rl:mfa:ops_1", 60);
    expect(result).toEqual({ decision: "throttled", retryAfterSeconds: 60 });
  });

  it("reports unavailable (not allowed) on a Redis error, and records the degradation", async () => {
    redis.incr.mockRejectedValue(new Error("redis down"));

    const result = await checkFixedWindowLimitFailClosed({
      key: "rl:mfa:ops_1",
      limit: 10,
      windowSeconds: 60,
    });

    // The whole reason this function exists. checkFixedWindowLimit returns allowed here.
    expect(result).toEqual({ decision: "unavailable" });
    expect(captureExceptionMock).toHaveBeenCalledTimes(1);
  });

  it("reports unavailable when REDIS_URL is not configured", async () => {
    serverEnvMock.redisUrl = undefined;

    const result = await checkFixedWindowLimitFailClosed({
      key: "rl:mfa:ops_1",
      limit: 10,
      windowSeconds: 60,
    });

    // A fail-closed limiter has no "feature off" reading available to it: it has not established
    // the request is under the limit, so it must not say that it has.
    expect(result).toEqual({ decision: "unavailable" });
    expect(getRedisClientMock).not.toHaveBeenCalled();
  });

  it("leaves the fail-OPEN limiter's behaviour untouched on the same Redis error", async () => {
    redis.incr.mockRejectedValue(new Error("redis down"));

    const openResult = await checkFixedWindowLimit({
      key: "rl:identify:1.2.3.4",
      limit: 60,
      windowSeconds: 60,
    });

    // Pins the asymmetry itself: extracting the shared window body must not have quietly changed
    // how the self-service surface answers, or a Redis blip starts locking users out of sign-in.
    expect(openResult).toEqual({ allowed: true, retryAfterSeconds: 0 });
  });
});
