// @vitest-environment node
//
// A connected app from the permission to its tokens, through the token endpoint and the MCP address
// against real rows. The permission comes from allowConnectedApp and every token from the endpoint.
// A row is written by hand only to move a time into the past or to change what an account is. Every
// test runs in a transaction that is rolled back.

import { createHash } from "node:crypto";
import { asc, eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/server/db/schema";
import type { Database } from "@/server/db/client";
import { skipWithoutDatabase } from "@/server/testing/database-url";

const routeState = vi.hoisted(() => ({
  transaction: null as Database | null,
  actorUserId: null as string | null,
  actorRole: "candidate" as string,
  storedObjects: new Map<string, { sizeBytes: number; contentType: string | null }>(),
  scheduled: [] as Array<() => unknown>,
}));

const { redisCounts, searchOpenCompetitions } = vi.hoisted(() => ({
  redisCounts: new Map<string, number>(),
  searchOpenCompetitions: vi.fn(),
}));

vi.mock("@/server/db/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/db/client")>();
  return { ...actual, getDb: () => routeState.transaction ?? actual.getDb() };
});

// The limits count for real against this stand-in, and no answer of a tool is kept.
vi.mock("@/server/redis/client", () => ({
  getRedisClient: () => ({
    status: "ready",
    incr: async (key: string) => {
      const count = (redisCounts.get(key) ?? 0) + 1;
      redisCounts.set(key, count);
      return count;
    },
    expire: async () => 1,
    ttl: async () => 60,
    get: async () => null,
    set: async () => "OK",
  }),
}));

vi.mock("@/config/env.server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/config/env.server")>();
  return { ...actual, serverEnv: { ...actual.serverEnv, redisUrl: "redis://stand-in" } };
});

// Every limit is counted by this primitive, so a test can ask whether one was called.
vi.mock("@/server/redis/rate-limit", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/redis/rate-limit")>();
  return { ...actual, checkFixedWindowLimit: vi.fn(actual.checkFixedWindowLimit) };
});

// The list holds one client. A test that needs a second one hands it to the next lookup.
vi.mock("@/server/connected-apps/connected-app-clients", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/server/connected-apps/connected-app-clients")>();
  return { ...actual, findConnectedAppClient: vi.fn(actual.findConnectedAppClient) };
});

vi.mock("@/server/open-api/open-competitions", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/open-api/open-competitions")>()),
  searchOpenCompetitions,
}));

import { DELETE as mcpDELETE, GET as mcpGET, POST as mcpPOST } from "@/app/mcp/route";
import { POST as tokenPOST } from "@/app/oauth/token/route";
import { resolveSiteOrigin } from "@/config/site-url";
import { logger } from "@/lib/logger";
import { hashVerificationToken } from "@/server/auth/password";
import {
  CONNECTED_APP_CLIENTS,
  findConnectedAppClient,
} from "@/server/connected-apps/connected-app-clients";
import {
  allowConnectedApp,
  type AllowConnectedAppInput,
  exchangeConnectedAppCode,
  findConnectedAppCode,
  findConnectedAppToken,
  refreshConnectedAppTokens,
} from "@/server/connected-apps/connected-app-grant-service";
import { checkFixedWindowLimit } from "@/server/redis/rate-limit";
import {
  bindRouteState,
  closeFixtureDatabase,
  inRollback,
  seedUser,
} from "@/server/testing/open-competition-fixtures";

bindRouteState(routeState);
afterAll(closeFixtureDatabase);

beforeEach(() => {
  vi.clearAllMocks();
  redisCounts.clear();
  vi.spyOn(logger, "info").mockImplementation(() => {});
  vi.spyOn(logger, "warn").mockImplementation(() => {});
  vi.spyOn(logger, "error").mockImplementation(() => {});
  searchOpenCompetitions.mockResolvedValue({
    data: [],
    meta: { total: 0, page: 1, limit: 10, totalPages: 0 },
  });
});

const CLIENT = CONNECTED_APP_CLIENTS[0]!;
const VERIFIER = "v".repeat(43);
const OTHER_VERIFIER = "w".repeat(43);
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

const challengeOf = (verifier: string): string =>
  createHash("sha256").update(verifier).digest("base64url");

const ago = (milliseconds: number): Date => new Date(Date.now() - milliseconds);

const allowFor = async (
  userId: string,
  overrides: Partial<AllowConnectedAppInput> = {},
): Promise<string> => {
  const result = await allowConnectedApp({
    userId,
    client: CLIENT,
    scopes: ["repost_details"],
    codeChallenge: challengeOf(VERIFIER),
    sessionSignedInAt: new Date(),
    ...overrides,
  });
  if (result.status !== "allowed") throw new Error("The account was not allowed");
  return result.code;
};

type Reply = { status: number; headers: Headers; body: Record<string, unknown> };

const sendTokenRequest = async (
  body: string,
  contentType = "application/x-www-form-urlencoded",
): Promise<Reply> => {
  const request = new Request("http://localhost/oauth/token", {
    method: "POST",
    headers: { "content-type": contentType },
    body,
  });
  const response = await tokenPOST(request);
  return {
    status: response.status,
    headers: response.headers,
    body: (await response.json()) as Record<string, unknown>,
  };
};

const postToken = (params: Record<string, string>): Promise<Reply> =>
  sendTokenRequest(new URLSearchParams(params).toString());

const exchangeParams = (code: string): Record<string, string> => ({
  grant_type: "authorization_code",
  client_id: CLIENT.clientId,
  code,
  redirect_uri: CLIENT.redirectUri,
  code_verifier: VERIFIER,
});

const refreshParams = (refreshToken: string): Record<string, string> => ({
  grant_type: "refresh_token",
  client_id: CLIENT.clientId,
  refresh_token: refreshToken,
});

const exchange = (code: string, overrides: Record<string, string> = {}): Promise<Reply> =>
  postToken({ ...exchangeParams(code), ...overrides });

const refresh = (refreshToken: string): Promise<Reply> => postToken(refreshParams(refreshToken));

type Pair = { access: string; refresh: string };

const pairOf = (reply: Reply): Pair => {
  expect(reply.status).toBe(200);
  return {
    access: reply.body.access_token as string,
    refresh: reply.body.refresh_token as string,
  };
};

const connect = async (userId: string): Promise<Pair & { code: string }> => {
  const code = await allowFor(userId);
  return { code, ...pairOf(await exchange(code)) };
};

const searchCallRequest = (authorization: string, body?: string): Request => {
  const meta = {
    "io.modelcontextprotocol/protocolVersion": "2026-07-28",
    "io.modelcontextprotocol/clientInfo": { name: "test", version: "1" },
    "io.modelcontextprotocol/clientCapabilities": {},
  };
  const params = { name: "search_competitions", arguments: {}, _meta: meta };
  return new Request("http://localhost/mcp", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      "x-forwarded-for": "203.0.113.61",
      "MCP-Protocol-Version": "2026-07-28",
      "Mcp-Method": "tools/call",
      "Mcp-Name": "search_competitions",
      authorization,
    },
    body: body ?? JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params }),
  });
};

const callSearch = (accessToken: string): Promise<Response> =>
  mcpPOST(searchCallRequest(`Bearer ${accessToken}`));

const invalidTokenChallenge = (): string =>
  'Bearer error="invalid_token", ' +
  'scope="repost_details competitions_view competitions_draft candidate_view candidate_saves", ' +
  `resource_metadata="${resolveSiteOrigin()}/.well-known/oauth-protected-resource/mcp"`;

const expectInvalidToken = async (response: Response): Promise<void> => {
  expect(response.status).toBe(401);
  expect(response.headers.get("www-authenticate")).toBe(invalidTokenChallenge());
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(await response.text()).toBe("");
};

const grantOf = async (tx: Database, userId: string) => {
  const rows = await tx
    .select()
    .from(schema.connectedAppGrants)
    .where(eq(schema.connectedAppGrants.userId, userId));
  expect(rows).toHaveLength(1);
  return rows[0]!;
};

const changeGrant = async (
  tx: Database,
  userId: string,
  values: Partial<typeof schema.connectedAppGrants.$inferInsert>,
): Promise<void> => {
  await tx
    .update(schema.connectedAppGrants)
    .set(values)
    .where(eq(schema.connectedAppGrants.userId, userId));
};

const changeAccount = async (
  tx: Database,
  userId: string,
  values: Partial<typeof schema.users.$inferInsert>,
): Promise<void> => {
  await tx.update(schema.users).set(values).where(eq(schema.users.id, userId));
};

const tokensOf = async (tx: Database, userId: string) => {
  const grant = await grantOf(tx, userId);
  return tx
    .select()
    .from(schema.connectedAppTokens)
    .where(eq(schema.connectedAppTokens.grantId, grant.id))
    .orderBy(asc(schema.connectedAppTokens.id));
};

const codeRowOf = async (tx: Database, code: string) => {
  const [row] = await tx
    .select()
    .from(schema.connectedAppCodes)
    .where(eq(schema.connectedAppCodes.codeHash, hashVerificationToken(code)));
  return row!;
};

const tokenRowOf = async (tx: Database, token: string) => {
  const [row] = await tx
    .select()
    .from(schema.connectedAppTokens)
    .where(eq(schema.connectedAppTokens.tokenHash, hashVerificationToken(token)));
  return row!;
};

const changeToken = async (
  tx: Database,
  token: string,
  values: Partial<typeof schema.connectedAppTokens.$inferInsert>,
): Promise<void> => {
  await tx
    .update(schema.connectedAppTokens)
    .set(values)
    .where(eq(schema.connectedAppTokens.tokenHash, hashVerificationToken(token)));
};

const grantEndedLogs = () =>
  vi.mocked(logger.warn).mock.calls.filter(([event]) => event === "connected_apps.grant_ended");

const expectRefused = (reply: Reply): void => {
  expect(reply.status).toBe(400);
  expect(reply.body).toEqual({ error: "invalid_grant" });
  expect(reply.headers.get("cache-control")).toBe("no-store");
};

describe.skipIf(skipWithoutDatabase)("a connected app, from the code to the MCP address", () => {
  it("allows, exchanges, calls the MCP address, refreshes and calls again", async () => {
    await inRollback(async (tx) => {
      const userId = await seedUser(tx, "app", "candidate");
      const code = await allowFor(userId);

      const issued = await exchange(code, { resource: `${resolveSiteOrigin()}/mcp` });

      expect(issued.status).toBe(200);
      expect(issued.headers.get("cache-control")).toBe("no-store");
      expect(issued.body).toEqual({
        access_token: expect.any(String),
        token_type: "Bearer",
        expires_in: 3600,
        refresh_token: expect.any(String),
        scope: "repost_details",
      });
      const first = pairOf(issued);
      expect((await grantOf(tx, userId)).lastUsedAt).toBeNull();

      expect((await callSearch(first.access)).status).toBe(200);
      expect(searchOpenCompetitions).toHaveBeenCalledTimes(1);
      expect((await grantOf(tx, userId)).lastUsedAt).not.toBeNull();

      const halfAnHourAgo = ago(HOUR_MS / 2);
      await changeGrant(tx, userId, { lastUsedAt: halfAnHourAgo });
      expect((await callSearch(first.access)).status).toBe(200);
      expect((await grantOf(tx, userId)).lastUsedAt).toEqual(halfAnHourAgo);

      const second = pairOf(await refresh(first.refresh));
      expect((await grantOf(tx, userId)).lastUsedAt).toEqual(halfAnHourAgo);

      await changeGrant(tx, userId, { lastUsedAt: ago(2 * HOUR_MS) });
      expect((await callSearch(second.access)).status).toBe(200);
      const lastUsedAt = (await grantOf(tx, userId)).lastUsedAt!;
      expect(Date.now() - lastUsedAt.getTime()).toBeLessThan(HOUR_MS);
    });
  });

  it("counts only a request the handler gets as use of the grant", async () => {
    await inRollback(async (tx) => {
      const userId = await seedUser(tx, "app", "candidate");
      const first = await connect(userId);
      const authorization = `Bearer ${first.access}`;
      const headers = { authorization };
      const address = "http://localhost/mcp";
      const grantBefore = await grantOf(tx, userId);

      const got = await mcpGET(new Request(address, { headers }));
      expect(await grantOf(tx, userId)).toEqual(grantBefore);
      const deleted = await mcpDELETE(new Request(address, { method: "DELETE", headers }));
      expect(await grantOf(tx, userId)).toEqual(grantBefore);
      const tooLarge = await mcpPOST(searchCallRequest(authorization, "x".repeat(70_000)));
      expect(await grantOf(tx, userId)).toEqual(grantBefore);
      const notJson = await mcpPOST(searchCallRequest(authorization, "{"));
      expect(await grantOf(tx, userId)).toEqual(grantBefore);
      expect(grantBefore.lastUsedAt).toBeNull();
      expect([got.status, deleted.status, tooLarge.status, notJson.status]).toEqual([
        405, 405, 413, 400,
      ]);

      expect((await callSearch(first.access)).status).toBe(200);
      expect((await grantOf(tx, userId)).lastUsedAt).not.toBeNull();
    });
  });

  it("answers 405 to a GET and a DELETE with a live token", async () => {
    await inRollback(async (tx) => {
      const userId = await seedUser(tx, "app", "recruiter");
      const pair = await connect(userId);
      const headers = { authorization: `Bearer ${pair.access}` };

      const got = await mcpGET(new Request("http://localhost/mcp", { headers }));
      const deleted = await mcpDELETE(
        new Request("http://localhost/mcp", { method: "DELETE", headers }),
      );

      expect(got.status).toBe(405);
      expect(deleted.status).toBe(405);
    });
  });
});

describe.skipIf(skipWithoutDatabase)("the exchange of a code", () => {
  type Refusal = {
    cause: string;
    allow?: Partial<AllowConnectedAppInput>;
    spoil?: (tx: Database, userId: string, code: string) => Promise<void>;
    send?: Record<string, string>;
    repair?: (tx: Database, userId: string, code: string) => Promise<void>;
  };

  const setCodeExpiry = async (tx: Database, code: string, expiresAt: Date): Promise<void> => {
    await tx
      .update(schema.connectedAppCodes)
      .set({ expiresAt })
      .where(eq(schema.connectedAppCodes.codeHash, hashVerificationToken(code)));
  };

  const refusals: Refusal[] = [
    {
      cause: "an expired code",
      spoil: (tx, _userId, code) => setCodeExpiry(tx, code, ago(1000)),
      repair: (tx, _userId, code) => setCodeExpiry(tx, code, new Date(Date.now() + 60_000)),
    },
    {
      cause: "another client",
      allow: { client: { ...CLIENT, clientId: "https://other.example/client" } },
      repair: (tx, userId) => changeGrant(tx, userId, { clientId: CLIENT.clientId }),
    },
    {
      cause: "another redirect address",
      send: { redirect_uri: "https://claude.ai/api/mcp/other" },
    },
    { cause: "a wrong verifier", send: { code_verifier: OTHER_VERIFIER } },
  ];

  it.each(refusals)("refuses $cause and uses up nothing", async (refusal) => {
    await inRollback(async (tx) => {
      const userId = await seedUser(tx, "app", "candidate");
      const code = await allowFor(userId, refusal.allow);
      await refusal.spoil?.(tx, userId, code);

      const reply = await exchange(code, refusal.send);

      expect(await tokensOf(tx, userId)).toEqual([]);
      expectRefused(reply);
      expect((await codeRowOf(tx, code)).consumedAt).toBeNull();
      expect((await grantOf(tx, userId)).endedAt).toBeNull();

      await refusal.repair?.(tx, userId, code);
      expect((await exchange(code)).status).toBe(200);
    });
  });

  it("refuses the code of an ended grant and writes no token", async () => {
    await inRollback(async (tx) => {
      const userId = await seedUser(tx, "app", "candidate");
      const code = await allowFor(userId);
      await changeGrant(tx, userId, { endedAt: new Date(), endedReason: "disconnected" });

      expectRefused(await exchange(code));

      expect(await tokensOf(tx, userId)).toEqual([]);
      expect((await codeRowOf(tx, code)).consumedAt).toBeNull();
      expect((await grantOf(tx, userId)).endedReason).toBe("disconnected");
    });
  });

  it("ends the grant on a second use of a code, and leaves another person's grant alone", async () => {
    await inRollback(async (tx) => {
      const userId = await seedUser(tx, "app", "candidate");
      const otherUserId = await seedUser(tx, "other", "candidate");
      const connected = await connect(userId);
      const other = await connect(otherUserId);
      const otherGrant = await grantOf(tx, otherUserId);

      const second = await exchange(connected.code);

      const endedGrant = await grantOf(tx, userId);
      expect(endedGrant.endedReason).toBe("code_reused");
      expectRefused(second);
      const call = await callSearch(connected.access);
      expect(searchOpenCompetitions).not.toHaveBeenCalled();
      await expectInvalidToken(call);
      expect(await grantOf(tx, userId)).toEqual(endedGrant);
      expect(await grantOf(tx, otherUserId)).toEqual(otherGrant);
      expect((await callSearch(other.access)).status).toBe(200);
    });
  });

  it.each([
    {
      state: "has also expired",
      spoil: (tx: Database, _userId: string, code: string) => setCodeExpiry(tx, code, ago(1000)),
    },
    {
      state: "belongs to a suspended account",
      spoil: (tx: Database, userId: string) =>
        changeAccount(tx, userId, { suspendedAt: new Date() }),
    },
  ])("ends the grant for a used code that $state", async ({ spoil }) => {
    await inRollback(async (tx) => {
      const userId = await seedUser(tx, "app", "candidate");
      const otherUserId = await seedUser(tx, "other", "candidate");
      await connect(otherUserId);
      const otherGrant = await grantOf(tx, otherUserId);
      const connected = await connect(userId);
      await spoil(tx, userId, connected.code);

      const second = await exchange(connected.code);

      expect((await grantOf(tx, userId)).endedReason).toBe("code_reused");
      expectRefused(second);
      expect(await grantOf(tx, otherUserId)).toEqual(otherGrant);
    });
  });

  it.each([
    { shape: "of 42 characters", verifier: "v".repeat(42) },
    { shape: "of 129 characters", verifier: "v".repeat(129) },
    { shape: "with a character outside the set", verifier: `${"v".repeat(43)}+` },
  ])("calls a verifier $shape an invalid request", async ({ verifier }) => {
    await inRollback(async (tx) => {
      const userId = await seedUser(tx, "app", "candidate");
      const code = await allowFor(userId, { codeChallenge: challengeOf(verifier) });

      const reply = await exchange(code, { code_verifier: verifier });

      expect(reply.status).toBe(400);
      expect(reply.body).toEqual({ error: "invalid_request" });
      expect((await codeRowOf(tx, code)).consumedAt).toBeNull();
    });
  });

  it("takes a verifier of 128 characters", async () => {
    await inRollback(async (tx) => {
      const userId = await seedUser(tx, "app", "candidate");
      const verifier = "-._~".repeat(32);
      const code = await allowFor(userId, { codeChallenge: challengeOf(verifier) });

      expect((await exchange(code, { code_verifier: verifier })).status).toBe(200);
    });
  });

  it.each([
    { account: "a suspended account", values: { suspendedAt: new Date() } },
    { account: "a deactivated account", values: { status: "deactivated" as const } },
    { account: "an operator account", values: { role: "finance_ops" as const } },
  ])("allows no app for $account", async ({ values }) => {
    await inRollback(async (tx) => {
      const userId = await seedUser(tx, "app", "candidate");
      await changeAccount(tx, userId, values);

      await expect(allowFor(userId)).rejects.toThrow("The account was not allowed");

      const grants = await tx
        .select()
        .from(schema.connectedAppGrants)
        .where(eq(schema.connectedAppGrants.userId, userId));
      expect(grants).toEqual([]);
    });
  });

  it("allows no app for an account that does not exist", async () => {
    await inRollback(async () => {
      await expect(allowFor("no-such-account")).rejects.toThrow("The account was not allowed");
    });
  });
});

describe.skipIf(skipWithoutDatabase)("the rotation of a refresh token", () => {
  it("ends the grant when a used token comes back after 61 seconds", async () => {
    await inRollback(async (tx) => {
      const userId = await seedUser(tx, "app", "candidate");
      const otherUserId = await seedUser(tx, "other", "candidate");
      const first = await connect(userId);
      await connect(otherUserId);
      const otherGrant = await grantOf(tx, otherUserId);
      const second = pairOf(await refresh(first.refresh));
      await changeToken(tx, first.refresh, { consumedAt: ago(61_000) });

      expectRefused(await refresh(first.refresh));

      expect((await grantOf(tx, userId)).endedReason).toBe("token_reused");
      expectRefused(await refresh(second.refresh));
      expect(await grantOf(tx, otherUserId)).toEqual(otherGrant);
    });
  });

  it("gives one more pair after 59 seconds and ends the grant on a third use", async () => {
    await inRollback(async (tx) => {
      const userId = await seedUser(tx, "app", "candidate");
      const otherUserId = await seedUser(tx, "other", "candidate");
      await connect(otherUserId);
      const otherGrant = await grantOf(tx, otherUserId);
      const first = await connect(userId);
      pairOf(await refresh(first.refresh));
      await changeToken(tx, first.refresh, { consumedAt: ago(59_000) });

      pairOf(await refresh(first.refresh));
      expect((await grantOf(tx, userId)).endedAt).toBeNull();

      expectRefused(await refresh(first.refresh));
      expect((await grantOf(tx, userId)).endedReason).toBe("token_reused");
      expect(await grantOf(tx, otherUserId)).toEqual(otherGrant);
    });
  });

  it("spares the sibling of a second use and supersedes what came after it", async () => {
    await inRollback(async (tx) => {
      const userId = await seedUser(tx, "app", "candidate");
      const otherUserId = await seedUser(tx, "other", "candidate");
      await connect(otherUserId);
      const otherGrant = await grantOf(tx, otherUserId);
      const first = await connect(userId);
      const r1 = pairOf(await refresh(first.refresh));
      const r2 = pairOf(await refresh(r1.refresh));

      const r3 = pairOf(await refresh(first.refresh));

      expect((await tokenRowOf(tx, r2.refresh)).supersededAt).not.toBeNull();
      expect((await tokenRowOf(tx, r3.refresh)).supersededAt).toBeNull();
      expect((await tokenRowOf(tx, r3.refresh)).consumedAt).toBeNull();

      expectRefused(await refresh(r2.refresh));
      expect((await grantOf(tx, userId)).endedReason).toBe("token_reused");
      expect(await grantOf(tx, otherUserId)).toEqual(otherGrant);
    });
  });

  it("supersedes the sibling when the other one is used", async () => {
    await inRollback(async (tx) => {
      const userId = await seedUser(tx, "app", "candidate");
      const first = await connect(userId);
      const r1 = pairOf(await refresh(first.refresh));
      const r3 = pairOf(await refresh(first.refresh));
      expect((await tokenRowOf(tx, r1.refresh)).supersededAt).toBeNull();

      pairOf(await refresh(r1.refresh));

      expect((await tokenRowOf(tx, r3.refresh)).supersededAt).not.toBeNull();
      expect((await grantOf(tx, userId)).endedAt).toBeNull();
    });
  });

  it("refuses a token past its own expiry and uses up nothing", async () => {
    await inRollback(async (tx) => {
      const userId = await seedUser(tx, "app", "candidate");
      const first = await connect(userId);
      await changeToken(tx, first.refresh, { expiresAt: ago(1000) });

      expectRefused(await refresh(first.refresh));

      expect((await tokenRowOf(tx, first.refresh)).consumedAt).toBeNull();
      expect((await grantOf(tx, userId)).endedAt).toBeNull();
    });
  });

  it.each([
    {
      state: "has also expired",
      spoil: (tx: Database, _userId: string, token: string) =>
        changeToken(tx, token, { expiresAt: ago(1000) }),
    },
    {
      state: "belongs to a suspended account",
      spoil: (tx: Database, userId: string) =>
        changeAccount(tx, userId, { suspendedAt: new Date() }),
    },
  ])("ends the grant for a used token that $state", async ({ spoil }) => {
    await inRollback(async (tx) => {
      const userId = await seedUser(tx, "app", "candidate");
      const otherUserId = await seedUser(tx, "other", "candidate");
      await connect(otherUserId);
      const otherGrant = await grantOf(tx, otherUserId);
      const first = await connect(userId);
      pairOf(await refresh(first.refresh));
      await changeToken(tx, first.refresh, { consumedAt: ago(61_000) });
      await spoil(tx, userId, first.refresh);

      const second = await refresh(first.refresh);

      expect((await grantOf(tx, userId)).endedReason).toBe("token_reused");
      expectRefused(second);
      expect(await grantOf(tx, otherUserId)).toEqual(otherGrant);
    });
  });

  it("refuses the client that did not get the token and uses up nothing", async () => {
    await inRollback(async (tx) => {
      const userId = await seedUser(tx, "app", "candidate");
      const first = await connect(userId);
      const tokensBefore = await tokensOf(tx, userId);
      const secondClient = { ...CLIENT, clientId: "https://other.example/client" };
      vi.mocked(findConnectedAppClient).mockReturnValueOnce(secondClient);

      const reply = await postToken({
        ...refreshParams(first.refresh),
        client_id: secondClient.clientId,
      });

      expect(await tokensOf(tx, userId)).toEqual(tokensBefore);
      expectRefused(reply);
      expect((await grantOf(tx, userId)).endedAt).toBeNull();
      expect((await refresh(first.refresh)).status).toBe(200);
    });
  });

  it("takes a token of one kind at the other address as unknown", async () => {
    await inRollback(async (tx) => {
      const userId = await seedUser(tx, "app", "candidate");
      const first = await connect(userId);
      const tokensBefore = await tokensOf(tx, userId);
      const grantBefore = await grantOf(tx, userId);

      expectRefused(await refresh(first.access));
      await expectInvalidToken(await callSearch(first.refresh));

      expect(searchOpenCompetitions).not.toHaveBeenCalled();
      expect(await tokensOf(tx, userId)).toEqual(tokensBefore);
      expect(await grantOf(tx, userId)).toEqual(grantBefore);
    });
  });
});

describe.skipIf(skipWithoutDatabase)("a grant that ends between the lookup and the call", () => {
  const endedAt = new Date("2026-01-02T03:04:05.000Z");
  const end = (tx: Database, userId: string) =>
    changeGrant(tx, userId, { endedAt, endedReason: "disconnected" });

  const expectEndUnchanged = async (tx: Database, userId: string): Promise<void> => {
    const grant = await grantOf(tx, userId);
    expect(grant.endedAt).toEqual(endedAt);
    expect(grant.endedReason).toBe("disconnected");
  };

  it("refuses the exchange and writes no token", async () => {
    await inRollback(async (tx) => {
      const userId = await seedUser(tx, "app", "candidate");
      const code = await allowFor(userId);
      const found = (await findConnectedAppCode(code))!;
      await end(tx, userId);

      const result = await exchangeConnectedAppCode(found, {
        clientId: CLIENT.clientId,
        redirectUri: CLIENT.redirectUri,
        codeVerifier: VERIFIER,
      });

      expect(await tokensOf(tx, userId)).toEqual([]);
      expect(result).toEqual({ status: "refused" });
      await expectEndUnchanged(tx, userId);
    });
  });

  it("refuses the refresh and writes no token", async () => {
    await inRollback(async (tx) => {
      const userId = await seedUser(tx, "app", "candidate");
      const first = await connect(userId);
      const found = (await findConnectedAppToken(first.refresh, "refresh"))!;
      const tokensBefore = await tokensOf(tx, userId);
      await end(tx, userId);

      const result = await refreshConnectedAppTokens(found, { clientId: CLIENT.clientId });

      expect(await tokensOf(tx, userId)).toEqual(tokensBefore);
      expect(result).toEqual({ status: "refused" });
      await expectEndUnchanged(tx, userId);
    });
  });
});

describe.skipIf(skipWithoutDatabase)("the log line of a grant that ends by reuse", () => {
  it("is written once for a code that came back", async () => {
    await inRollback(async (tx) => {
      const userId = await seedUser(tx, "app", "candidate");
      const connected = await connect(userId);
      const grantId = (await grantOf(tx, userId)).id;
      expect(grantEndedLogs()).toEqual([]);

      expectRefused(await exchange(connected.code));
      expectRefused(await exchange(connected.code));

      expect(grantEndedLogs()).toEqual([
        ["connected_apps.grant_ended", { grantId, reason: "code_reused" }],
      ]);
    });
  });

  it("is written once for a refresh token that came back", async () => {
    await inRollback(async (tx) => {
      const userId = await seedUser(tx, "app", "candidate");
      const first = await connect(userId);
      const grantId = (await grantOf(tx, userId)).id;
      pairOf(await refresh(first.refresh));
      await changeToken(tx, first.refresh, { consumedAt: ago(61_000) });
      expect(grantEndedLogs()).toEqual([]);

      expectRefused(await refresh(first.refresh));
      expectRefused(await refresh(first.refresh));

      expect(grantEndedLogs()).toEqual([
        ["connected_apps.grant_ended", { grantId, reason: "token_reused" }],
      ]);
    });
  });
});

describe.skipIf(skipWithoutDatabase)("the live check of a grant", () => {
  const causes: { cause: string; spoil: (tx: Database, userId: string) => Promise<void> }[] = [
    {
      cause: "the grant ended",
      spoil: (tx, userId) =>
        changeGrant(tx, userId, { endedAt: new Date(), endedReason: "disconnected" }),
    },
    {
      cause: "30 days passed without use",
      spoil: (tx, userId) =>
        changeGrant(tx, userId, {
          createdAt: ago(40 * DAY_MS),
          lastUsedAt: ago(30 * DAY_MS + 1000),
        }),
    },
    {
      cause: "the grant was never used in 30 days",
      spoil: (tx, userId) => changeGrant(tx, userId, { createdAt: ago(30 * DAY_MS + 1000) }),
    },
    {
      cause: "the account is suspended",
      spoil: (tx, userId) => changeAccount(tx, userId, { suspendedAt: new Date() }),
    },
    {
      cause: "the account is deactivated",
      spoil: (tx, userId) => changeAccount(tx, userId, { status: "deactivated" }),
    },
    {
      cause: "the role became finance_ops",
      spoil: (tx, userId) => changeAccount(tx, userId, { role: "finance_ops" }),
    },
    {
      cause: "the sessions were revoked after the sign-in",
      spoil: (tx, userId) =>
        changeAccount(tx, userId, { sessionsInvalidBefore: new Date(Date.now() + 1000) }),
    },
  ];

  it.each(causes)("refuses the exchange when $cause", async ({ spoil }) => {
    await inRollback(async (tx) => {
      const userId = await seedUser(tx, "app", "candidate");
      const code = await allowFor(userId);
      await spoil(tx, userId);

      const reply = await exchange(code);

      expect(await tokensOf(tx, userId)).toEqual([]);
      expectRefused(reply);
    });
  });

  it.each(causes)("refuses the refresh when $cause", async ({ spoil }) => {
    await inRollback(async (tx) => {
      const userId = await seedUser(tx, "app", "candidate");
      const first = await connect(userId);
      const tokensBefore = await tokensOf(tx, userId);
      await spoil(tx, userId);

      const reply = await refresh(first.refresh);

      expect(await tokensOf(tx, userId)).toEqual(tokensBefore);
      expectRefused(reply);
    });
  });

  it.each(causes)("refuses the MCP address when $cause", async ({ spoil }) => {
    await inRollback(async (tx) => {
      const userId = await seedUser(tx, "app", "candidate");
      const first = await connect(userId);
      await spoil(tx, userId);
      const grantBefore = await grantOf(tx, userId);

      const response = await callSearch(first.access);

      expect(await grantOf(tx, userId)).toEqual(grantBefore);
      expect(searchOpenCompetitions).not.toHaveBeenCalled();
      await expectInvalidToken(response);
    });
  });

  it("keeps a grant live that was last used 29 days ago", async () => {
    await inRollback(async (tx) => {
      const userId = await seedUser(tx, "app", "candidate");
      const first = await connect(userId);
      await changeGrant(tx, userId, {
        createdAt: ago(60 * DAY_MS),
        lastUsedAt: ago(29 * DAY_MS),
      });

      expect((await callSearch(first.access)).status).toBe(200);
    });
  });
});

describe.skipIf(skipWithoutDatabase)("a grant that stops after the live check of a call", () => {
  // The body is read after the live check and before the write of the use, so a change made while
  // it arrives lands between the two.
  const searchCallChangedWhileArriving = (
    accessToken: string,
    change: () => Promise<void>,
  ): Request => {
    const ready = searchCallRequest(`Bearer ${accessToken}`);
    const body = new ReadableStream<Uint8Array>(
      {
        async pull(controller) {
          await change();
          controller.enqueue(new Uint8Array(await ready.arrayBuffer()));
          controller.close();
        },
      },
      { highWaterMark: 0 },
    );
    const init: RequestInit & { duplex: "half" } = {
      method: "POST",
      headers: ready.headers,
      body,
      duplex: "half",
    };
    return new Request(ready.url, init);
  };

  it.each([
    {
      stop: "it ended",
      values: () => ({ endedAt: new Date(), endedReason: "disconnected" as const }),
    },
    {
      stop: "30 days passed since its last use",
      values: () => ({ createdAt: ago(40 * DAY_MS), lastUsedAt: ago(30 * DAY_MS + 1000) }),
    },
    {
      stop: "30 days passed and it was never used",
      values: () => ({ createdAt: ago(30 * DAY_MS + 1000) }),
    },
  ])("writes no use when $stop", async ({ values }) => {
    await inRollback(async (tx) => {
      const userId = await seedUser(tx, "app", "candidate");
      const otherUserId = await seedUser(tx, "other", "candidate");
      const first = await connect(userId);
      await connect(otherUserId);
      const otherGrant = await grantOf(tx, otherUserId);
      let stoppedGrant: Awaited<ReturnType<typeof grantOf>> | null = null;
      const request = searchCallChangedWhileArriving(first.access, async () => {
        await changeGrant(tx, userId, values());
        stoppedGrant = await grantOf(tx, userId);
      });

      const response = await mcpPOST(request);

      expect(response.status).toBe(200);
      expect(searchOpenCompetitions).toHaveBeenCalledTimes(1);
      expect(await grantOf(tx, userId)).toEqual(stoppedGrant);
      expect(await grantOf(tx, otherUserId)).toEqual(otherGrant);
    });
  });
});

describe.skipIf(skipWithoutDatabase)("a token the MCP address refuses", () => {
  it.each(["Basic abc", "Bearer", "Bearer one two", "abc", ""])(
    "answers 401 to every method for the header %o",
    async (authorization) => {
      await inRollback(async (tx) => {
        const userId = await seedUser(tx, "app", "candidate");
        await connect(userId);
        const grantBefore = await grantOf(tx, userId);
        const headers = { authorization };
        const address = "http://localhost/mcp";

        await expectInvalidToken(await mcpPOST(searchCallRequest(authorization)));
        await expectInvalidToken(await mcpGET(new Request(address, { headers })));
        await expectInvalidToken(
          await mcpDELETE(new Request(address, { method: "DELETE", headers })),
        );
        expect(searchOpenCompetitions).not.toHaveBeenCalled();
        expect(await grantOf(tx, userId)).toEqual(grantBefore);
      });
    },
  );

  it("answers 401 to an unknown token and to an expired one", async () => {
    await inRollback(async (tx) => {
      const userId = await seedUser(tx, "app", "candidate");
      const first = await connect(userId);
      await changeToken(tx, first.access, { expiresAt: ago(1000) });
      const grantBefore = await grantOf(tx, userId);

      await expectInvalidToken(await callSearch("0".repeat(64)));
      await expectInvalidToken(await callSearch(first.access));

      expect(searchOpenCompetitions).not.toHaveBeenCalled();
      expect(await grantOf(tx, userId)).toEqual(grantBefore);
    });
  });

  it("judges the token before it reads the body", async () => {
    await inRollback(async (tx) => {
      const userId = await seedUser(tx, "app", "candidate");
      const first = await connect(userId);
      const tooLarge = "x".repeat(70_000);
      const grantBefore = await grantOf(tx, userId);

      await expectInvalidToken(
        await mcpPOST(searchCallRequest(`Bearer ${"0".repeat(64)}`, tooLarge)),
      );
      const live = await mcpPOST(searchCallRequest(`Bearer ${first.access}`, tooLarge));
      expect(live.status).toBe(413);
      expect(await grantOf(tx, userId)).toEqual(grantBefore);
    });
  });

  it("judges the origin before the token", async () => {
    await inRollback(async (tx) => {
      const userId = await seedUser(tx, "app", "candidate");
      const first = await connect(userId);
      const grantBefore = await grantOf(tx, userId);

      for (const authorization of ["Bearer abc", `Bearer ${first.access}`]) {
        const request = searchCallRequest(authorization);
        request.headers.set("origin", "https://other.example");

        const response = await mcpPOST(request);

        expect(response.status).toBe(403);
        expect(response.headers.get("www-authenticate")).toBeNull();
      }
      expect(await grantOf(tx, userId)).toEqual(grantBefore);
    });
  });
});

describe.skipIf(skipWithoutDatabase)("a token request the endpoint does not take", () => {
  const without = (params: Record<string, string>, name: string): string => {
    const search = new URLSearchParams(params);
    search.delete(name);
    return search.toString();
  };
  const withValue = (params: Record<string, string>, name: string, value: string): string =>
    new URLSearchParams({ ...params, [name]: value }).toString();
  const padded = (params: Record<string, string>, totalBytes: number): string => {
    const prefix = `${new URLSearchParams(params).toString()}&padding=`;
    return `${prefix}${"x".repeat(totalBytes - prefix.length)}`;
  };

  type BadRequest = {
    request: string;
    status: number;
    error: string;
    body: (params: Record<string, string>) => string;
    contentType?: string;
  };

  const invalid = { status: 400, error: "invalid_request" };
  const badRequests: BadRequest[] = [
    { request: "no client_id", ...invalid, body: (params) => without(params, "client_id") },
    {
      request: "a client that is not on the list",
      status: 401,
      error: "invalid_client",
      body: (params) => withValue(params, "client_id", "https://other.example/client"),
    },
    { request: "no grant_type", ...invalid, body: (params) => without(params, "grant_type") },
    {
      request: "another grant type",
      status: 400,
      error: "unsupported_grant_type",
      body: (params) => withValue(params, "grant_type", "password"),
    },
    {
      request: "another resource",
      status: 400,
      error: "invalid_target",
      body: (params) => withValue(params, "resource", "https://other.example/mcp"),
    },
    {
      request: "a parameter sent twice",
      ...invalid,
      body: (params) =>
        `${new URLSearchParams(params).toString()}&client_id=${encodeURIComponent(CLIENT.clientId)}`,
    },
    {
      request: "another content type",
      ...invalid,
      contentType: "application/json",
      body: (params) => JSON.stringify(params),
    },
    { request: "a body of 8193 bytes", ...invalid, body: (params) => padded(params, 8193) },
    { request: "no code", ...invalid, body: (params) => without(params, "code") },
    { request: "no redirect_uri", ...invalid, body: (params) => without(params, "redirect_uri") },
    { request: "no code_verifier", ...invalid, body: (params) => without(params, "code_verifier") },
  ];

  it.each(badRequests)("refuses $request", async (bad) => {
    await inRollback(async (tx) => {
      const userId = await seedUser(tx, "app", "candidate");
      const code = await allowFor(userId);

      const reply = await sendTokenRequest(bad.body(exchangeParams(code)), bad.contentType);

      expect(reply.status).toBe(bad.status);
      expect(reply.body).toEqual({ error: bad.error });
      expect(reply.headers.get("cache-control")).toBe("no-store");
      expect((await codeRowOf(tx, code)).consumedAt).toBeNull();
    });
  });

  it("refuses a refresh without its token", async () => {
    const reply = await sendTokenRequest(without(refreshParams("unused"), "refresh_token"));

    expect(reply.status).toBe(400);
    expect(reply.body).toEqual({ error: "invalid_request" });
  });

  it("takes a body of 8192 bytes", async () => {
    await inRollback(async (tx) => {
      const userId = await seedUser(tx, "app", "candidate");
      const code = await allowFor(userId);

      const reply = await sendTokenRequest(padded(exchangeParams(code), 8192));

      expect(reply.status).toBe(200);
    });
  });
});

describe.skipIf(skipWithoutDatabase)("the limits of the token endpoint", () => {
  const expectSlowDown = (reply: Reply): void => {
    expect(reply.status).toBe(429);
    expect(reply.body).toEqual({ error: "slow_down" });
    expect(reply.headers.get("retry-after")).toBe("60");
    expect(reply.headers.get("cache-control")).toBe("no-store");
  };

  it("answers 429 to the 61st request of one grant", async () => {
    await inRollback(async (tx) => {
      const userId = await seedUser(tx, "app", "candidate");
      const otherUserId = await seedUser(tx, "other", "candidate");
      const code = await allowFor(userId);
      const otherCode = await allowFor(otherUserId);
      for (let request = 1; request <= 60; request += 1) {
        expectRefused(await exchange(code, { code_verifier: OTHER_VERIFIER }));
      }

      expectSlowDown(await exchange(code));

      expect((await codeRowOf(tx, code)).consumedAt).toBeNull();
      expect((await exchange(otherCode)).status).toBe(200);
    });
  }, 60_000);

  it("counts no unknown code or token at either address", async () => {
    await inRollback(async (tx) => {
      const userId = await seedUser(tx, "app", "candidate");
      await connect(userId);
      const grantBefore = await grantOf(tx, userId);
      vi.mocked(checkFixedWindowLimit).mockClear();
      redisCounts.clear();

      expectRefused(await exchange("unknown-code"));
      expectRefused(await refresh("unknown-token"));
      await expectInvalidToken(await callSearch("unknown-token"));

      expect(checkFixedWindowLimit).not.toHaveBeenCalled();
      expect(redisCounts.size).toBe(0);
      expect(await grantOf(tx, userId)).toEqual(grantBefore);
    });
  });
});

describe.skipIf(skipWithoutDatabase)("older grants at the exchange of a new one", () => {
  const BOTH = ["repost_details", "competitions_view"] as const;
  const OTHER_APP = { ...CLIENT, clientId: "https://other.example/client" };

  // Every row of one rolled-back test is made at the same instant, so an age is written by hand.
  const grantMadeAt = async (
    tx: Database,
    userId: string,
    createdAt: Date,
    overrides: Partial<AllowConnectedAppInput> = {},
  ): Promise<string> => {
    const code = await allowFor(userId, overrides);
    const { grantId } = await codeRowOf(tx, code);
    await tx
      .update(schema.connectedAppGrants)
      .set({ createdAt })
      .where(eq(schema.connectedAppGrants.id, grantId));
    return grantId;
  };

  const endedReasonsOf = async (tx: Database, grantIds: string[]) => {
    const rows = await tx.select().from(schema.connectedAppGrants);
    return grantIds.map((grantId) => rows.find((row) => row.id === grantId)!.endedReason);
  };

  it("ends only the older grants of the same person and app that hold more", async () => {
    await inRollback(async (tx) => {
      const userId = await seedUser(tx, "older", "candidate");
      const otherUserId = await seedUser(tx, "older_other", "candidate");
      const before = ago(HOUR_MS);
      const wider = await grantMadeAt(tx, userId, before, { scopes: BOTH });
      const onlyOrganizer = await grantMadeAt(tx, userId, before, {
        scopes: ["competitions_view"],
      });
      const equal = await grantMadeAt(tx, userId, before);
      const otherApp = await grantMadeAt(tx, userId, before, { scopes: BOTH, client: OTHER_APP });
      const otherPerson = await grantMadeAt(tx, otherUserId, before, { scopes: BOTH });
      const newer = await grantMadeAt(tx, userId, new Date(Date.now() + HOUR_MS), {
        scopes: BOTH,
      });
      const grantIds = [wider, onlyOrganizer, equal, otherApp, otherPerson, newer];
      const code = await allowFor(userId);

      expect(await endedReasonsOf(tx, grantIds)).toEqual([null, null, null, null, null, null]);
      expect((await exchange(code)).status).toBe(200);

      expect(await endedReasonsOf(tx, grantIds)).toEqual([
        "disconnected",
        "disconnected",
        null,
        null,
        null,
        null,
      ]);
    });
  });

  it("ends no older grant when the new one lacks none of its permissions", async () => {
    await inRollback(async (tx) => {
      const userId = await seedUser(tx, "older_kept", "candidate");
      const narrower = await grantMadeAt(tx, userId, ago(HOUR_MS));
      const equal = await grantMadeAt(tx, userId, ago(HOUR_MS), { scopes: BOTH });
      const code = await allowFor(userId, { scopes: BOTH });

      expect((await exchange(code)).status).toBe(200);

      expect(await endedReasonsOf(tx, [narrower, equal])).toEqual([null, null]);
    });
  });

  it("ends no older grant for an exchange that is refused", async () => {
    await inRollback(async (tx) => {
      const userId = await seedUser(tx, "older_refused", "candidate");
      const wider = await grantMadeAt(tx, userId, ago(HOUR_MS), { scopes: BOTH });
      const code = await allowFor(userId);

      expectRefused(await exchange(code, { code_verifier: OTHER_VERIFIER }));

      expect(await endedReasonsOf(tx, [wider])).toEqual([null]);
    });
  });
});
