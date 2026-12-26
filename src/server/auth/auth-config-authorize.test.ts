// @vitest-environment node

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Step 6.5c — the credentials authorize() maps the service's account_suspended status to a thrown
// ACCOUNT_SUSPENDED signal. next-auth v4 (core/routes/callback.js) redirects credentials authorize
// throws to `?error=<message>`, which the react signIn client reads back as result.error; the
// sign-in form routes ACCOUNT_SUSPENDED to /suspended. The invariant verified here: a suspended
// login throws (so authorize returns no user → no JWT/session) and the signal is distinct.

const authenticateMock =
  vi.fn<
    () => Promise<
      | { status: "authenticated"; user: { id: string; email: string; role: string } }
      | { status: "email_not_verified" }
      | { status: "account_suspended" }
      | { status: "invalid_credentials" }
    >
  >();

vi.mock("@auth/drizzle-adapter", () => ({ DrizzleAdapter: vi.fn(() => ({ adapter: "mock" })) }));
// The credentials provider mock returns the config verbatim so we can reach authorize().
vi.mock("next-auth/providers/credentials", () => ({ default: vi.fn((config: unknown) => config) }));
vi.mock("@/config/env", () => ({ publicEnv: { appUrl: "http://localhost:3000" } }));
vi.mock("@/config/env.server", () => ({
  assertRuntimeEnv: vi.fn(),
  serverEnv: {
    resendApiKey: "k",
    authEmailFrom: "noreply@example.com",
    databaseUrl: "postgresql://local",
    authSecret: "secret",
    authUrl: "http://localhost:3000",
    redisUrl: "redis://localhost:6379",
  },
}));
vi.mock("@/lib/logger", () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock("@/server/auth/credentials-auth", () => ({
  authenticateWithEmailPassword: () => authenticateMock(),
  normalizeEmail: (email: string) => email.trim().toLowerCase(),
}));

// Step 6.5-HARDENING.1 — the failed-attempt limiter gates authorize before any password work.
// Mocked so tests can drive the over-limit branch and assert record-on-fail / clear-on-success.
const { isFailedAttemptLimitedMock, recordFailedAttemptMock, clearFailedAttemptsMock } = vi.hoisted(
  () => ({
    isFailedAttemptLimitedMock: vi.fn<
      (params: { key: string; limit: number; windowSeconds: number }) => Promise<boolean>
    >(async () => false),
    recordFailedAttemptMock: vi.fn<
      (params: { key: string; windowSeconds: number }) => Promise<void>
    >(async () => undefined),
    clearFailedAttemptsMock: vi.fn<(key: string) => Promise<void>>(async () => undefined),
  }),
);
const { getRedisClientMock } = vi.hoisted(() => ({ getRedisClientMock: vi.fn() }));
vi.mock("@/server/redis/client", () => ({ getRedisClient: getRedisClientMock }));
vi.mock("@sentry/nextjs", () => ({ captureException: vi.fn() }));
vi.mock("@/server/redis/rate-limit", () => ({
  isFailedAttemptLimited: isFailedAttemptLimitedMock,
  recordFailedAttempt: recordFailedAttemptMock,
  clearFailedAttempts: clearFailedAttemptsMock,
}));
vi.mock("@/server/db/client", () => ({ getDb: vi.fn(() => ({ db: "mock" })) }));
vi.mock("@/server/db/schema", () => ({
  users: {},
  accounts: {},
  sessions: {},
  verificationTokens: {},
  // Step 7.1-MFA: auth.config.ts's loadLiveAccountState builds a correlated EXISTS subquery
  // referencing mfaFactors.userId/verifiedAt. A full-replacement schema mock without this key
  // throws "Cannot read properties of undefined" the moment the session callback runs.
  mfaFactors: { userId: "user_id", verifiedAt: "verified_at" },
  // Reached transitively via oauth-account → candidate-profile-core, which reads .enumValues
  // at module load.
  candidateOccupationEnum: {
    enumValues: ["school_student", "college_student", "new_graduate", "professional", "other"],
  },
  candidateProfiles: {
    userId: "user_id",
    fullName: "full_name",
    phoneNumber: "phone_number",
    occupation: "occupation",
    dateOfBirth: "date_of_birth",
    createdAt: "created_at",
    updatedAt: "updated_at",
  },
}));
vi.mock("@/server/runtime/assert-server-only", () => ({ assertServerOnly: vi.fn() }));

const { authorizeOAuthFinalizeMock, reportUnexpectedErrorMock } = vi.hoisted(() => ({
  authorizeOAuthFinalizeMock: vi.fn(),
  reportUnexpectedErrorMock: vi.fn(),
}));
vi.mock("@/server/auth/oauth-account", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/auth/oauth-account")>();
  return { ...actual, authorizeOAuthFinalize: authorizeOAuthFinalizeMock };
});
vi.mock("@/server/observability/report-unexpected-error", () => ({
  reportUnexpectedError: reportUnexpectedErrorMock,
}));

type AuthorizeReq = { headers?: Record<string, string> };
type AuthorizeFn = (
  credentials: { email: string; password: string },
  req?: AuthorizeReq,
) => Promise<unknown>;

// A req carrying a resolvable client IP so the failed-attempt limiter is actually enforced (the
// limiter is skipped when the IP resolves to the "unknown" sentinel — see auth.config.ts).
const reqWithIp: AuthorizeReq = { headers: { "x-forwarded-for": "203.0.113.9" } };

const loadAuthorize = async (): Promise<AuthorizeFn> => {
  const { authOptions } = await import("@/server/auth/auth.config");
  const provider = authOptions.providers[0] as unknown as { authorize: AuthorizeFn };
  return provider.authorize;
};

afterEach(() => {
  vi.clearAllMocks();
  vi.resetModules();
});

describe("credentials authorize — suspension signal (Step 6.5c)", () => {
  it("throws ACCOUNT_SUSPENDED (no user returned) when the service reports a suspended account", async () => {
    authenticateMock.mockResolvedValue({ status: "account_suspended" });
    const authorize = await loadAuthorize();

    await expect(
      authorize({ email: "user@example.com", password: "correct-password" }),
    ).rejects.toThrow("ACCOUNT_SUSPENDED");
  });

  it("keeps the generic INVALID_CREDENTIALS distinct from the suspended signal", async () => {
    authenticateMock.mockResolvedValue({ status: "invalid_credentials" });
    const authorize = await loadAuthorize();

    await expect(
      authorize({ email: "user@example.com", password: "wrong-password" }),
    ).rejects.toThrow("INVALID_CREDENTIALS");
  });

  it("returns the user object for a normal authenticated login", async () => {
    authenticateMock.mockResolvedValue({
      status: "authenticated",
      user: { id: "user_1", email: "user@example.com", role: "candidate" },
    });
    const authorize = await loadAuthorize();

    const user = await authorize({ email: "user@example.com", password: "correct-password" });

    expect(user).toEqual({ id: "user_1", email: "user@example.com", role: "candidate" });
  });
});

describe("credentials authorize — failed-attempt rate limit (Step 6.5-HARDENING.1)", () => {
  it("throws RATE_LIMITED and never runs the password check when over the limit", async () => {
    isFailedAttemptLimitedMock.mockResolvedValueOnce(true);
    const authorize = await loadAuthorize();

    await expect(
      authorize({ email: "user@example.com", password: "correct-password" }, reqWithIp),
    ).rejects.toThrow("RATE_LIMITED");
    expect(authenticateMock).not.toHaveBeenCalled();
  });

  it("keys the lock on the client IP and the normalized email, at the literal key format", async () => {
    authenticateMock.mockResolvedValue({ status: "invalid_credentials" });
    const authorize = await loadAuthorize();

    await expect(
      authorize({ email: "  User@Example.com ", password: "wrong-password" }, reqWithIp),
    ).rejects.toThrow("INVALID_CREDENTIALS");

    expect(isFailedAttemptLimitedMock).toHaveBeenCalledWith({
      key: "rl:login-fail:203.0.113.9:user@example.com",
      limit: 5,
      windowSeconds: 900,
    });
    expect(recordFailedAttemptMock).toHaveBeenCalledWith({
      key: "rl:login-fail:203.0.113.9:user@example.com",
      windowSeconds: 900,
    });
  });

  it("records a failed attempt on invalid credentials", async () => {
    authenticateMock.mockResolvedValue({ status: "invalid_credentials" });
    const authorize = await loadAuthorize();

    await expect(
      authorize({ email: "user@example.com", password: "wrong-password" }, reqWithIp),
    ).rejects.toThrow("INVALID_CREDENTIALS");
    expect(recordFailedAttemptMock).toHaveBeenCalledTimes(1);
    expect(clearFailedAttemptsMock).not.toHaveBeenCalled();
  });

  it("clears the counter on a successful login and records nothing", async () => {
    authenticateMock.mockResolvedValue({
      status: "authenticated",
      user: { id: "user_1", email: "user@example.com", role: "candidate" },
    });
    const authorize = await loadAuthorize();

    await authorize({ email: "user@example.com", password: "correct-password" }, reqWithIp);

    expect(clearFailedAttemptsMock).toHaveBeenCalledTimes(1);
    expect(recordFailedAttemptMock).not.toHaveBeenCalled();
  });

  it("skips the lockout entirely when the client IP is unresolvable (no global-email bucket)", async () => {
    isFailedAttemptLimitedMock.mockResolvedValue(true);
    authenticateMock.mockResolvedValue({
      status: "authenticated",
      user: { id: "user_1", email: "user@example.com", role: "candidate" },
    });
    const authorize = await loadAuthorize();

    // No req → IP resolves to the "unknown" sentinel → limiter is not consulted, correct password
    // still authenticates even though the mock would report over-limit.
    const user = await authorize({ email: "user@example.com", password: "correct-password" });

    expect(user).toEqual({ id: "user_1", email: "user@example.com", role: "candidate" });
    expect(isFailedAttemptLimitedMock).not.toHaveBeenCalled();
    expect(recordFailedAttemptMock).not.toHaveBeenCalled();
    expect(clearFailedAttemptsMock).not.toHaveBeenCalled();
  });
});

type Counter = { count: number; expirySeconds: number | null };

// A Redis that keeps each counter and its expiry. `endWindowBeforeNextIncrement` lets a window end
// between two commands of one request.
const buildCounterRedis = () => {
  const counters = new Map<string, Counter>();
  const redis = {
    status: "ready",
    endWindowBeforeNextIncrement: false,
    get: async (key: string) => {
      const counter = counters.get(key);
      return counter ? String(counter.count) : null;
    },
    incr: async (key: string) => {
      if (redis.endWindowBeforeNextIncrement) counters.delete(key);
      redis.endWindowBeforeNextIncrement = false;
      const counter = counters.get(key) ?? { count: 0, expirySeconds: null };
      counter.count += 1;
      counters.set(key, counter);
      return counter.count;
    },
    ttl: async (key: string) => {
      const counter = counters.get(key);
      if (!counter) return -2;
      return counter.expirySeconds ?? -1;
    },
    expire: async (key: string, seconds: number) => {
      const counter = counters.get(key);
      if (counter) counter.expirySeconds = seconds;
      return counter ? 1 : 0;
    },
    del: async (key: string) => (counters.delete(key) ? 1 : 0),
  };
  return { redis, counters };
};

describe("credentials authorize with the login counter in Redis", () => {
  const KEY = "rl:login-fail:203.0.113.9:user@example.com";
  const authenticatedUser = { id: "user_1", email: "user@example.com", role: "candidate" };
  let store: ReturnType<typeof buildCounterRedis>;

  beforeEach(async () => {
    const limiter = await vi.importActual<typeof import("@/server/redis/rate-limit")>(
      "@/server/redis/rate-limit",
    );
    isFailedAttemptLimitedMock.mockImplementation(limiter.isFailedAttemptLimited);
    recordFailedAttemptMock.mockImplementation(limiter.recordFailedAttempt);
    clearFailedAttemptsMock.mockImplementation(limiter.clearFailedAttempts);
    store = buildCounterRedis();
    getRedisClientMock.mockReturnValue(store.redis);
  });

  afterEach(() => {
    isFailedAttemptLimitedMock.mockImplementation(async () => false);
    recordFailedAttemptMock.mockImplementation(async () => undefined);
    clearFailedAttemptsMock.mockImplementation(async () => undefined);
  });

  const logIn = async (): Promise<unknown> => {
    const authorize = await loadAuthorize();
    return authorize({ email: "user@example.com", password: "a-password" }, reqWithIp);
  };

  const failToLogIn = async (): Promise<void> => {
    authenticateMock.mockResolvedValue({ status: "invalid_credentials" });
    await expect(logIn()).rejects.toThrow("INVALID_CREDENTIALS");
  };

  it("gives an expiry to a counter that stands at the limit without one", async () => {
    store.counters.set(KEY, { count: 5, expirySeconds: null });

    await expect(logIn()).rejects.toThrow("RATE_LIMITED");

    expect(store.counters.get(KEY)).toEqual({ count: 5, expirySeconds: 900 });
  });

  it("gives an expiry to a counter that lost it, when a password is wrong", async () => {
    store.counters.set(KEY, { count: 2, expirySeconds: null });

    await failToLogIn();

    expect(store.counters.get(KEY)).toEqual({ count: 3, expirySeconds: 900 });
  });

  it("leaves no counter without an expiry when the window ends during a request", async () => {
    store.counters.set(KEY, { count: 2, expirySeconds: 1 });
    store.redis.endWindowBeforeNextIncrement = true;

    await failToLogIn();

    expect(store.counters.get(KEY)).toEqual({ count: 1, expirySeconds: 900 });
  });

  it("never changes an expiry that is there", async () => {
    store.counters.set(KEY, { count: 4, expirySeconds: 60 });

    await failToLogIn();
    await expect(logIn()).rejects.toThrow("RATE_LIMITED");

    expect(store.counters.get(KEY)).toEqual({ count: 5, expirySeconds: 60 });
  });

  it("refuses a login at the limit when the counter cannot be given an expiry", async () => {
    store.counters.set(KEY, { count: 5, expirySeconds: null });
    store.redis.expire = async () => {
      throw new Error("expire refused");
    };

    await expect(logIn()).rejects.toThrow("RATE_LIMITED");

    expect(authenticateMock).not.toHaveBeenCalled();
  });

  it("lets a login pass when Redis is down", async () => {
    const down = async (): Promise<never> => {
      throw new Error("redis down");
    };
    getRedisClientMock.mockReturnValue({ status: "ready", get: down, incr: down, del: down });
    authenticateMock.mockResolvedValue({ status: "authenticated", user: authenticatedUser });

    await expect(logIn()).resolves.toEqual(authenticatedUser);
  });
});

type OAuthFinalizeAuthorizeFn = (credentials: Record<string, string>) => Promise<unknown>;

const loadOAuthFinalizeAuthorize = async (): Promise<OAuthFinalizeAuthorizeFn> => {
  const { authOptions } = await import("@/server/auth/auth.config");
  const providers = authOptions.providers as unknown as Array<{
    id?: string;
    authorize: OAuthFinalizeAuthorizeFn;
  }>;
  const provider = providers.find((candidate) => candidate.id === "oauth-finalize");
  return provider!.authorize;
};

describe("oauth-finalize authorize — sign-in error signal", () => {
  it("passes an OAuthFinalizeError's code, never its message", async () => {
    const authorize = await loadOAuthFinalizeAuthorize();
    const { OAuthFinalizeError } = await import("@/server/auth/oauth-account");
    authorizeOAuthFinalizeMock.mockRejectedValue(
      new OAuthFinalizeError("invalid_carrier", "Role is not selectable for this carrier"),
    );

    await expect(authorize({ carrier: "c", role: "x" })).rejects.toThrow(/^invalid_carrier$/);
    expect(reportUnexpectedErrorMock).not.toHaveBeenCalled();
  });

  it("answers an account_conflict with the generic signal", async () => {
    const authorize = await loadOAuthFinalizeAuthorize();
    const { OAuthFinalizeError } = await import("@/server/auth/oauth-account");
    authorizeOAuthFinalizeMock.mockRejectedValue(
      new OAuthFinalizeError("account_conflict", "Linked owner was not found"),
    );

    await expect(authorize({ carrier: "c", role: "candidate" })).rejects.toThrow(
      /^OAUTH_FINALIZE_FAILED$/,
    );
    expect(reportUnexpectedErrorMock).not.toHaveBeenCalled();
  });

  it("reports any other error and answers the generic signal", async () => {
    const authorize = await loadOAuthFinalizeAuthorize();
    const error = new Error("Failed query: x\nparams: secret-value");
    authorizeOAuthFinalizeMock.mockRejectedValue(error);

    await expect(authorize({ carrier: "c", role: "candidate" })).rejects.toThrow(
      /^OAUTH_FINALIZE_FAILED$/,
    );
    expect(reportUnexpectedErrorMock).toHaveBeenCalledWith("oauth finalize", error);
  });

  it("hands the language of the request to the finish", async () => {
    const authorize = await loadOAuthFinalizeAuthorize();
    // Imported after the providers, so that it is the instance auth.config holds.
    const { readRequestLanguage } = await import("@/server/language/request-language");
    vi.mocked(readRequestLanguage).mockResolvedValueOnce("en");
    authorizeOAuthFinalizeMock.mockResolvedValue({
      id: "user_1",
      email: "user@example.com",
      role: "candidate",
    });

    await authorize({ carrier: "c", role: "candidate" });

    expect(authorizeOAuthFinalizeMock).toHaveBeenCalledWith(
      { carrier: "c", role: "candidate" },
      undefined,
      "en",
    );
  });
});
