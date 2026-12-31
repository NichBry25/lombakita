// @vitest-environment node
//
// The text a request limit counts a client address under, alone and through the real routes and the
// real sign-in, over an in-memory fake of Redis.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const counters = new Map<string, number>();
  const redis = {
    status: "ready",
    connect: vi.fn(),
    incr: vi.fn(async (key: string) => {
      const next = (counters.get(key) ?? 0) + 1;
      counters.set(key, next);
      return next;
    }),
    expire: vi.fn(async () => 1),
    ttl: vi.fn(async () => 1800),
    get: vi.fn(async (key: string) => counters.get(key)?.toString() ?? null),
    del: vi.fn(async (key: string) => (counters.delete(key) ? 1 : 0)),
  };
  return { counters, redis };
});

vi.mock("next/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next/server")>();
  return { ...actual, after: vi.fn() };
});
vi.mock("@/server/runtime/assert-server-only", () => ({ assertServerOnly: vi.fn() }));
vi.mock("@/config/env", () => ({ publicEnv: { appUrl: "http://localhost:3000" } }));
vi.mock("@/config/env.server", () => ({
  assertRuntimeEnv: vi.fn(),
  serverEnv: {
    authSecret: "secret",
    authUrl: "http://localhost:3000",
    redisUrl: "redis://localhost:6379",
  },
}));
vi.mock("@/lib/logger", () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock("@sentry/nextjs", () => ({ captureException: vi.fn() }));
vi.mock("@/server/redis/client", () => ({ getRedisClient: () => mocks.redis }));
vi.mock("@/server/db/client", () => ({ getDb: vi.fn(() => ({})) }));
vi.mock("@auth/drizzle-adapter", () => ({ DrizzleAdapter: vi.fn(() => ({})) }));
// The provider mock hands back its config, so that the sign-in's authorize() can be called.
vi.mock("next-auth/providers/credentials", () => ({ default: vi.fn((config: unknown) => config) }));
vi.mock("@/server/auth/credentials-auth", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/auth/credentials-auth")>();
  return {
    ...actual,
    authenticateWithEmailPassword: vi.fn(async () => ({ status: "invalid_credentials" })),
    classifyEmailForLogin: vi.fn(async () => ({ state: "none" })),
  };
});
vi.mock("@/server/auth/password-reset", () => ({
  confirmPasswordReset: vi.fn(async () => ({
    userId: "user_1",
    email: "ada@seed.lombakita.local",
    name: "Ada",
    language: "id",
  })),
}));
vi.mock("@/server/competitions/competition-public-service", () => ({
  listPublicCompetitions: vi.fn(async () => ({ data: [], meta: {} })),
}));
vi.mock("@/server/reposts/repost-takedown-request-service", () => ({
  readTakedownRequestOnLiveRepost: vi.fn(async () => ({})),
  storeTakedownRequest: vi.fn(async () => ({ kind: "stored", id: "request_1" })),
}));

import { POST as identifyPost } from "@/app/api/v1/auth/identify/route";
import { POST as confirmResetPost } from "@/app/api/v1/auth/password-reset/confirm/route";
import { GET as searchGet } from "@/app/api/v1/competitions/route";
import { POST as takedownPost } from "@/app/api/v1/reposts/[competitionId]/takedown-requests/route";
import { authOptions } from "@/server/auth/auth.config";
import { rateLimitAddressOf } from "@/server/auth/rate-limit-address";
import {
  IDENTIFY_RATE_LIMIT,
  LOGIN_FAILED_ATTEMPT_LIMIT,
  PUBLIC_COMPETITION_READ_IP_LIMIT,
  REPOST_TAKEDOWN_REQUEST_COMPETITION_LIMIT,
  REPOST_TAKEDOWN_REQUEST_IP_LIMIT,
} from "@/server/auth/rate-limit-constants";

const ONE_ADDRESS = "2001:db8:0:1::1";
const OTHER_ADDRESS_OF_THE_NETWORK = "2001:db8:0:1:ffff:ffff:ffff:fffe";
const NETWORK = "2001:db8:0:1::/64";
// isIPv6 takes it for an address and SocketAddress refuses to read it.
const UNREADABLE_ADDRESS = "1111:2222:3333:4444:5555:6666:123.123.123.123%aaaaaaaaaa";
const EMAIL = "ada@seed.lombakita.local";
const COMPETITION_ID = "3f8f1c2e-9a4b-4f0e-8d55-6a1f0f7b2c11";

const requestFrom = (address: string, path: string, body?: unknown): Request =>
  new Request(`http://localhost${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { "content-type": "application/json", "x-forwarded-for": address },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

type Authorize = (
  credentials: { email: string; password: string },
  req: { headers: Record<string, string> },
) => Promise<unknown>;

const signInFrom = (address: string): Promise<unknown> => {
  const provider = authOptions.providers[0] as unknown as { authorize: Authorize };
  return provider.authorize(
    { email: EMAIL, password: "wrong" },
    { headers: { "x-forwarded-for": address } },
  );
};

beforeEach(() => {
  mocks.counters.clear();
});

afterEach(() => {
  vi.clearAllMocks();
});

describe("rateLimitAddressOf", () => {
  it("gives one text for two addresses of one /64", () => {
    expect(rateLimitAddressOf(ONE_ADDRESS)).toBe(NETWORK);
    expect(rateLimitAddressOf(OTHER_ADDRESS_OF_THE_NETWORK)).toBe(NETWORK);
    expect(rateLimitAddressOf("2001:0DB8:0000:0001:0000:0000:0000:0001")).toBe(NETWORK);
  });

  it("gives two texts for addresses of two /64", () => {
    expect(rateLimitAddressOf("2001:db8:0:2::1")).not.toBe(rateLimitAddressOf(ONE_ADDRESS));
  });

  it.each([
    ["2001:db8::1", "2001:db8:0:0::/64"],
    ["::1", "0:0:0:0::/64"],
    ["1::2:3:4:5:6", "1:0:0:2::/64"],
    ["fe80::1%en0", "fe80:0:0:0::/64"],
    ["64:ff9b::192.0.2.1", "64:ff9b:0:0::/64"],
  ])("gives the first 64 bits of %s", (address, text) => {
    expect(rateLimitAddressOf(address)).toBe(text);
  });

  it.each([
    "::ffff:203.0.113.9",
    "::FFFF:CB00:7109",
    "0:0:0:0:0:ffff:203.0.113.9",
    "0000:0000:0000:0000:0000:ffff:cb00:7109",
  ])("gives the IPv4 address for %s", (address) => {
    expect(rateLimitAddressOf(address)).toBe("203.0.113.9");
  });

  it.each(["203.0.113.9", "unknown", "[2001:db8::1]", "203.0.113.9:443", "", UNREADABLE_ADDRESS])(
    "leaves %j as it is",
    (text) => {
      expect(rateLimitAddressOf(text)).toBe(text);
    },
  );
});

describe("the keys that hold a client address, through their routes", () => {
  it("counts the public search of two addresses of one /64 as one caller", async () => {
    await searchGet(requestFrom(ONE_ADDRESS, "/api/v1/competitions"));
    await searchGet(requestFrom(OTHER_ADDRESS_OF_THE_NETWORK, "/api/v1/competitions"));

    expect([...mocks.counters]).toEqual([
      [`${PUBLIC_COMPETITION_READ_IP_LIMIT.keyPrefix}${NETWORK}`, 2],
    ]);
  });

  it("counts the identify step of two addresses of one /64 as one caller", async () => {
    const path = "/api/v1/auth/identify";
    await identifyPost(requestFrom(ONE_ADDRESS, path, { email: EMAIL }));
    await identifyPost(requestFrom(OTHER_ADDRESS_OF_THE_NETWORK, path, { email: EMAIL }));

    expect([...mocks.counters]).toEqual([[`${IDENTIFY_RATE_LIMIT.keyPrefix}${NETWORK}`, 2]]);
  });

  it("answers the identify step of an address no limit can read and counts it as written", async () => {
    const path = "/api/v1/auth/identify";

    const response = await identifyPost(requestFrom(UNREADABLE_ADDRESS, path, { email: EMAIL }));

    expect(response.status).toBe(200);
    expect([...mocks.counters]).toEqual([
      [`${IDENTIFY_RATE_LIMIT.keyPrefix}${UNREADABLE_ADDRESS}`, 1],
    ]);
  });

  it("counts both takedown bounds of two addresses of one /64 as one caller", async () => {
    const path = `/api/v1/reposts/${COMPETITION_ID}/takedown-requests`;
    const context = { params: Promise.resolve({ competitionId: COMPETITION_ID }) };
    await takedownPost(requestFrom(ONE_ADDRESS, path, {}), context);
    await takedownPost(requestFrom(OTHER_ADDRESS_OF_THE_NETWORK, path, {}), context);

    const { keyPrefix } = REPOST_TAKEDOWN_REQUEST_COMPETITION_LIMIT;
    expect([...mocks.counters]).toEqual([
      [`${REPOST_TAKEDOWN_REQUEST_IP_LIMIT.keyPrefix}${NETWORK}`, 2],
      [`${keyPrefix}${COMPETITION_ID}:${NETWORK}`, 2],
    ]);
  });

  it("clears on reset the lock that a sign-in from another address of the /64 wrote", async () => {
    const lockKey = `${LOGIN_FAILED_ATTEMPT_LIMIT.keyPrefix}${NETWORK}:${EMAIL}`;
    for (let attempt = 0; attempt < LOGIN_FAILED_ATTEMPT_LIMIT.limit; attempt += 1) {
      await expect(signInFrom(ONE_ADDRESS)).rejects.toThrow("INVALID_CREDENTIALS");
    }
    await expect(signInFrom(ONE_ADDRESS)).rejects.toThrow("RATE_LIMITED");
    expect(mocks.counters.get(lockKey)).toBe(LOGIN_FAILED_ATTEMPT_LIMIT.limit);

    const response = await confirmResetPost(
      requestFrom(OTHER_ADDRESS_OF_THE_NETWORK, "/api/v1/auth/password-reset/confirm", {}),
    );

    expect(response.status).toBe(200);
    expect(mocks.counters.has(lockKey)).toBe(false);
    await expect(signInFrom(ONE_ADDRESS)).rejects.toThrow("INVALID_CREDENTIALS");
  });
});
