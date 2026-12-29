// @vitest-environment node
//
// Two requests at the same moment on two connections, against committed rows. Every account made
// here carries the marker in its username, and the sweep removes them before and after.

import { createHash } from "node:crypto";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/server/db/schema";
import type { Database } from "@/server/db/client";
import { skipWithoutDatabase, TEST_DATABASE_URL } from "@/server/testing/database-url";

const routeDb = vi.hoisted(() => ({ current: null as Database | null }));

// The account signed in to the disconnect route.
const signedIn = vi.hoisted(() => ({ userId: "" }));

vi.mock("@/server/auth/session", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/auth/session")>()),
  requireAuthenticatedSession: async () => ({ user: { id: signedIn.userId } }),
}));

// Set while a de-identification is between its rehearsal and its commit.
const storage = vi.hoisted(() => ({
  objects: [] as string[],
  onDelete: null as null | (() => Promise<void>),
}));

vi.mock("@/server/db/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/db/client")>();
  return { ...actual, getDb: () => routeDb.current ?? actual.getDb() };
});

vi.mock("@/server/redis/rate-limit", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/redis/rate-limit")>()),
  checkFixedWindowLimit: async () => ({ allowed: true, retryAfterSeconds: 0 }),
}));

vi.mock("@/server/storage/r2.client", () => ({
  isR2Available: () => true,
  listObjects: async (prefix: string) =>
    storage.objects
      .filter((key) => key.startsWith(prefix))
      .map((key) => ({ key, lastModified: null })),
  deleteObject: async () => {
    const pause = storage.onDelete;
    storage.onDelete = null;
    await pause?.();
  },
}));

vi.mock("@/server/async/enqueue", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/async/enqueue")>()),
  enqueueCompetitionSearchSync: vi.fn().mockResolvedValue({}),
}));

import { DELETE as disconnectDELETE } from "@/app/api/v1/me/connected-apps/[appKey]/route";
import { POST as tokenPOST } from "@/app/oauth/token/route";
import { logger } from "@/lib/logger";
import { deidentifyAccount } from "@/server/accounts/account-deidentification-service";
import { judgeBearer } from "@/server/connected-apps/connected-app-bearer";
import { CONNECTED_APP_CLIENTS } from "@/server/connected-apps/connected-app-clients";
import { allowConnectedApp } from "@/server/connected-apps/connected-app-grant-service";
import { checkConnectedAppGrantLive } from "@/server/connected-apps/connected-app-live-check";

const MARKER = "appgrantrace";
const ROUNDS = 20;
const CLIENT = CONNECTED_APP_CLIENTS[0]!;
const VERIFIER = "v".repeat(43);

const openDatabase = (maxConnections: number) => {
  const sql = postgres(TEST_DATABASE_URL!, { max: maxConnections, idle_timeout: 0 });
  return { sql, db: drizzle(sql, { schema }) };
};

let pool: ReturnType<typeof openDatabase>;
// Holds a row lock of its own while the requests under test run on the pool.
let holder: ReturnType<typeof openDatabase>;

// Audit rows name both accounts and have to go first. The username of a de-identified account no
// longer holds the marker, so its tombstone is found through the operator that made it.
const sweep = async (): Promise<void> => {
  const marked = `${MARKER}%`;
  const targets = await pool.sql<{ id: string }[]>`
    select target_user_id as id from platform_ops_audit_logs
    where actor_user_id in (select id from users where username like ${marked})
      and target_user_id is not null`;
  const targetIds = targets.map((row) => row.id);
  await pool.sql`
    delete from platform_ops_audit_logs
    where actor_user_id in (select id from users where username like ${marked})`;
  await pool.sql`delete from users where id = any(${targetIds})`;
  await pool.sql`delete from users where username like ${marked}`;
};

const createAccount = async (role: "candidate" | "platform_ops") => {
  const suffix = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4).toString(36)}`;
  const username = `${MARKER}_${suffix}`;
  const [row] = await pool.db
    .insert(schema.users)
    .values({
      email: `${username}@example.test`,
      username,
      name: "Race Account",
      role,
      candidateVerifiedAt: new Date(),
    })
    .returning({ id: schema.users.id });
  return { id: row!.id, username };
};

type Scopes = Parameters<typeof allowConnectedApp>[0]["scopes"];

const NARROW: Scopes = ["repost_details"];
const WIDE: Scopes = ["repost_details", "competitions_view"];

const allowFor = (userId: string, scopes: Scopes = NARROW) =>
  allowConnectedApp({
    userId,
    client: CLIENT,
    scopes,
    codeChallenge: createHash("sha256").update(VERIFIER).digest("base64url"),
    sessionSignedInAt: new Date(),
  });

const codeFor = async (userId: string, scopes: Scopes = NARROW): Promise<string> => {
  const result = await allowFor(userId, scopes);
  if (result.status !== "allowed") throw new Error("The account was not allowed");
  return result.code;
};

type Reply = { status: number; body: Record<string, unknown> };

const postToken = async (params: Record<string, string>): Promise<Reply> => {
  const request = new Request("http://localhost/oauth/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: CLIENT.clientId, ...params }).toString(),
  });
  const response = await tokenPOST(request);
  return { status: response.status, body: (await response.json()) as Record<string, unknown> };
};

const exchange = (code: string): Promise<Reply> =>
  postToken({
    grant_type: "authorization_code",
    code,
    redirect_uri: CLIENT.redirectUri,
    code_verifier: VERIFIER,
  });

const refresh = (refreshToken: unknown): Promise<Reply> =>
  postToken({ grant_type: "refresh_token", refresh_token: refreshToken as string });

const grantOf = async (userId: string) => {
  const rows = await pool.db
    .select()
    .from(schema.connectedAppGrants)
    .where(eq(schema.connectedAppGrants.userId, userId));
  return rows[0]!;
};

const tokensOf = async (userId: string) => {
  const grant = await grantOf(userId);
  return pool.db
    .select()
    .from(schema.connectedAppTokens)
    .where(eq(schema.connectedAppTokens.grantId, grant.id));
};

const unusedRefreshTokensOf = async (userId: string) => {
  const tokens = await tokensOf(userId);
  return tokens.filter(
    (token) => token.kind === "refresh" && !token.consumedAt && !token.supersededAt,
  );
};

const statusesOf = (replies: Reply[]): number[] => replies.map((reply) => reply.status).sort();

const disconnect = async (userId: string): Promise<number> => {
  signedIn.userId = userId;
  const response = await disconnectDELETE(
    new Request(`http://localhost/api/v1/me/connected-apps/${CLIENT.key}`, {
      method: "DELETE",
      headers: { "x-expected-user-id": userId },
    }),
    { params: Promise.resolve({ appKey: CLIENT.key }) },
  );
  return response.status;
};

// The status that the MCP address gives a request with this access token. Null when it lets it in.
const mcpRefusalOf = async (accessToken: unknown): Promise<number | null> => {
  const headers = { authorization: `Bearer ${String(accessToken)}` };
  const judged = await judgeBearer(new Request("http://localhost/mcp", { headers }));
  return "refusal" in judged ? judged.refusal.status : null;
};

// Every grant of the account in the order they were made, with why it ended.
const grantEndsOf = async (userId: string) => {
  const rows = await pool.db
    .select()
    .from(schema.connectedAppGrants)
    .where(eq(schema.connectedAppGrants.userId, userId))
    .orderBy(schema.connectedAppGrants.createdAt);
  return rows.map(({ scopes, endedReason }) => ({ scopes, endedReason }));
};

const sleep = (milliseconds: number) => new Promise((resolve) => setTimeout(resolve, milliseconds));

const waitForBlockedBy = async (blockerPid: number): Promise<void> => {
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    const blocked = await pool.sql`
      select pid from pg_stat_activity where ${blockerPid} = any(pg_blocking_pids(pid))`;
    if (blocked.length > 0) return;
    await sleep(10);
  }
  throw new Error("Nothing reached the held row");
};

beforeAll(async () => {
  if (skipWithoutDatabase) return;
  pool = openDatabase(4);
  holder = openDatabase(1);
  routeDb.current = pool.db;
  // Two connections are opened before the first round, so that no round runs one after the other.
  await Promise.all([pool.sql`select pg_sleep(0.05)`, pool.sql`select pg_sleep(0.05)`]);
  await sweep();
});

afterAll(async () => {
  if (skipWithoutDatabase) return;
  try {
    await sweep();
  } finally {
    await pool.sql.end({ timeout: 5 });
    await holder.sql.end({ timeout: 5 });
  }
});

beforeEach(() => {
  storage.objects = [];
  storage.onDelete = null;
  vi.spyOn(logger, "info").mockImplementation(() => {});
  vi.spyOn(logger, "warn").mockImplementation(() => {});
  vi.spyOn(logger, "error").mockImplementation(() => {});
});

describe.skipIf(skipWithoutDatabase)("two token requests at the same moment", () => {
  it("gives one pair for one code and ends the grant", async () => {
    const bystander = await createAccount("candidate");
    await codeFor(bystander.id);
    const bystanderGrant = await grantOf(bystander.id);
    for (let round = 1; round <= ROUNDS; round += 1) {
      const user = await createAccount("candidate");
      const code = await codeFor(user.id);

      const replies = await Promise.all([exchange(code), exchange(code)]);

      expect(statusesOf(replies), `round ${round}`).toEqual([200, 400]);
      expect(await tokensOf(user.id), `round ${round}`).toHaveLength(2);
      expect((await grantOf(user.id)).endedReason, `round ${round}`).toBe("code_reused");
    }
    expect(await grantOf(bystander.id)).toEqual(bystanderGrant);
  }, 120_000);

  it("gives two pairs for one refresh token, and only siblings", async () => {
    for (let round = 1; round <= ROUNDS; round += 1) {
      const user = await createAccount("candidate");
      const first = await exchange(await codeFor(user.id));

      const replies = await Promise.all([
        refresh(first.body.refresh_token),
        refresh(first.body.refresh_token),
      ]);

      expect(statusesOf(replies), `round ${round}`).toEqual([200, 200]);
      expect((await grantOf(user.id)).endedAt, `round ${round}`).toBeNull();
      const unused = await unusedRefreshTokensOf(user.id);
      const parents = new Set(unused.map((token) => token.rotatedFromId));
      expect(parents.size, `round ${round}`).toBe(1);
    }
  }, 120_000);

  it("leaves one unused refresh token when T comes back while R1 is used", async () => {
    for (let round = 1; round <= ROUNDS; round += 1) {
      const user = await createAccount("candidate");
      const t = await exchange(await codeFor(user.id));
      const r1 = await refresh(t.body.refresh_token);

      const replies = await Promise.all([
        refresh(t.body.refresh_token),
        refresh(r1.body.refresh_token),
      ]);

      expect(statusesOf(replies), `round ${round}`).toEqual([200, 200]);
      expect(await unusedRefreshTokensOf(user.id), `round ${round}`).toHaveLength(1);
    }
  }, 120_000);

  // The request that comes second uses a superseded token, which ends the grant. What stays is one
  // unused refresh token, never two.
  it("leaves one of two siblings' chains when both are used", async () => {
    const bystander = await createAccount("candidate");
    await codeFor(bystander.id);
    const bystanderGrant = await grantOf(bystander.id);
    for (let round = 1; round <= ROUNDS; round += 1) {
      const user = await createAccount("candidate");
      const first = await exchange(await codeFor(user.id));
      const r1 = await refresh(first.body.refresh_token);
      const r3 = await refresh(first.body.refresh_token);

      const replies = await Promise.all([
        refresh(r1.body.refresh_token),
        refresh(r3.body.refresh_token),
      ]);

      expect(statusesOf(replies), `round ${round}`).toEqual([200, 400]);
      expect(await unusedRefreshTokensOf(user.id), `round ${round}`).toHaveLength(1);
      expect((await grantOf(user.id)).endedReason, `round ${round}`).toBe("token_reused");
    }
    expect(await grantOf(bystander.id)).toEqual(bystanderGrant);
  }, 120_000);
});

describe.skipIf(skipWithoutDatabase)("a disconnect while a refresh runs", () => {
  it("leaves no token of the account that passes the live check", async () => {
    for (let round = 1; round <= ROUNDS; round += 1) {
      const user = await createAccount("candidate");
      const first = await exchange(await codeFor(user.id));
      expect(await mcpRefusalOf(first.body.access_token), `round ${round}`).toBeNull();

      const [refreshed, disconnected] = await Promise.all([
        refresh(first.body.refresh_token),
        disconnect(user.id),
      ]);

      expect(disconnected, `round ${round}`).toBe(204);
      expect([200, 400], `round ${round}`).toContain(refreshed.status);
      const issued = [first, refreshed].filter((reply) => reply.status === 200);
      for (const { body } of issued) {
        expect(await mcpRefusalOf(body.access_token), `round ${round}`).toBe(401);
        expect((await refresh(body.refresh_token)).status, `round ${round}`).toBe(400);
      }
      const grants = await pool.db
        .select()
        .from(schema.connectedAppGrants)
        .where(eq(schema.connectedAppGrants.userId, user.id));
      for (const grant of grants) {
        expect(await checkConnectedAppGrantLive(grant), `round ${round}`).toBe("not_live");
      }
    }
  }, 120_000);
});

describe.skipIf(skipWithoutDatabase)("connecting and disconnecting at the same moment", () => {
  // Two connections of one account: the older one holds more than the newer one asks for.
  const connectedWideThenAskingNarrow = async () => {
    const user = await createAccount("candidate");
    const wide = await exchange(await codeFor(user.id, WIDE));
    const narrowCode = await codeFor(user.id, NARROW);
    return { user, wide, narrowCode };
  };

  it("leaves nothing open when the exchange that ends a grant meets a disconnect", async () => {
    for (let round = 1; round <= ROUNDS; round += 1) {
      const { user, wide, narrowCode } = await connectedWideThenAskingNarrow();

      const [narrow, disconnected] = await Promise.all([exchange(narrowCode), disconnect(user.id)]);

      expect(disconnected, `round ${round}`).toBe(204);
      expect([200, 400], `round ${round}`).toContain(narrow.status);
      const issued = [wide, narrow].filter((reply) => reply.status === 200);
      for (const { body } of issued) {
        expect(await mcpRefusalOf(body.access_token), `round ${round}`).toBe(401);
      }
      expect(await grantEndsOf(user.id), `round ${round}`).toEqual([
        { scopes: WIDE, endedReason: "disconnected" },
        { scopes: NARROW, endedReason: "disconnected" },
      ]);
    }
  }, 120_000);

  it("leaves only the newer grant when two codes are exchanged at once", async () => {
    for (let round = 1; round <= ROUNDS; round += 1) {
      const user = await createAccount("candidate");
      const wideCode = await codeFor(user.id, WIDE);
      const narrowCode = await codeFor(user.id, NARROW);

      const [wide, narrow] = await Promise.all([exchange(wideCode), exchange(narrowCode)]);

      expect(narrow.status, `round ${round}`).toBe(200);
      expect([200, 400], `round ${round}`).toContain(wide.status);
      expect(await mcpRefusalOf(narrow.body.access_token), `round ${round}`).toBeNull();
      expect(await grantEndsOf(user.id), `round ${round}`).toEqual([
        { scopes: WIDE, endedReason: "disconnected" },
        { scopes: NARROW, endedReason: null },
      ]);
    }
  }, 120_000);

  // Starts the request while a third connection holds the row of the account. Gives whether the
  // request waited, the open grants it had not locked by then, and its result once the row is free.
  const startAgainstHeldAccount = async <Result>(userId: string, start: () => Promise<Result>) => {
    const [holderBackend] = await holder.sql<{ pid: number }[]>`
      select pg_backend_pid() as pid`;
    let releaseHeldRow = () => {};
    const heldRowReleased = new Promise<void>((resolve) => {
      releaseHeldRow = resolve;
    });
    let heldRowTransaction: Promise<unknown> = Promise.resolve();
    await new Promise<void>((locked) => {
      heldRowTransaction = holder.sql.begin(async (tx) => {
        await tx.unsafe(`select id from users where id = $1 for update`, [userId]);
        locked();
        await heldRowReleased;
      });
    });

    let running: Promise<Result>;
    let outcome: string;
    let untouched: number;
    try {
      running = start();
      outcome = await Promise.race([
        waitForBlockedBy(holderBackend!.pid).then(
          () => "waited",
          () => "never waited",
        ),
        running.then(() => "finished"),
      ]);
      const free = await pool.sql`
        select id from connected_app_grants
        where user_id = ${userId} and ended_at is null
        for update skip locked`;
      untouched = free.length;
    } finally {
      releaseHeldRow();
    }
    await heldRowTransaction;
    return { outcome, untouched, result: await running };
  };

  it("makes an exchange wait for the account before it touches a grant", async () => {
    const { user, narrowCode } = await connectedWideThenAskingNarrow();

    const held = await startAgainstHeldAccount(user.id, () => exchange(narrowCode));

    expect(held.outcome).toBe("waited");
    expect(held.untouched).toBe(2);
    expect(held.result.status).toBe(200);
    expect(await grantEndsOf(user.id)).toEqual([
      { scopes: WIDE, endedReason: "disconnected" },
      { scopes: NARROW, endedReason: null },
    ]);
  }, 30_000);

  it("makes a disconnect wait for the account before it touches a grant", async () => {
    const user = await createAccount("candidate");
    await exchange(await codeFor(user.id));

    const held = await startAgainstHeldAccount(user.id, () => disconnect(user.id));

    expect(held.outcome).toBe("waited");
    expect(held.untouched).toBe(1);
    expect(held.result).toBe(204);
    expect(await grantEndsOf(user.id)).toEqual([{ scopes: NARROW, endedReason: "disconnected" }]);
  }, 30_000);
});

describe.skipIf(skipWithoutDatabase)("an app allowed while its account is de-identified", () => {
  // The de-identification is stopped in its writing transaction, after it deleted the grants and
  // before it committed, by a lock on a notification it deletes later.
  it("leaves no grant on the account", async () => {
    const operator = await createAccount("platform_ops");
    const target = await createAccount("candidate");
    await codeFor(target.id);
    storage.objects = [`avatars/${target.id}/a.jpg`];
    await pool.db.insert(schema.notifications).values({
      userId: target.id,
      type: "team_invitation",
      title: "Race",
      body: "Race",
    });
    const [holderBackend] = await holder.sql<{ pid: number }[]>`
      select pg_backend_pid() as pid`;

    let releaseHeldRow = () => {};
    const heldRowReleased = new Promise<void>((resolve) => {
      releaseHeldRow = resolve;
    });
    let heldRowTransaction: Promise<unknown> = Promise.resolve();
    // Taken between the rehearsal and the commit, so that only the commit waits on it.
    storage.onDelete = async () => {
      await new Promise<void>((locked) => {
        heldRowTransaction = holder.sql.begin(async (tx) => {
          await tx.unsafe(`select id from notifications where user_id = $1 for update`, [
            target.id,
          ]);
          locked();
          await heldRowReleased;
        });
      });
    };

    const deidentification = deidentifyAccount(
      operator.id,
      target.id,
      { confirmUsername: target.username, reason: "permintaan pemilik" },
      pool.db,
    );
    let allowing: ReturnType<typeof allowFor>;
    try {
      await waitForBlockedBy(holderBackend!.pid);
      allowing = allowFor(target.id);
      // Time for the permission to reach the account row the de-identification holds.
      await sleep(300);
    } finally {
      releaseHeldRow();
    }
    await heldRowTransaction;
    await deidentification;

    expect(await allowing).toEqual({ status: "refused" });
    const grants = await pool.db
      .select()
      .from(schema.connectedAppGrants)
      .where(eq(schema.connectedAppGrants.userId, target.id));
    expect(grants).toEqual([]);
  }, 60_000);

  it("leaves no grant on the account when both start together", async () => {
    const operator = await createAccount("platform_ops");
    for (let round = 1; round <= ROUNDS; round += 1) {
      const target = await createAccount("candidate");

      await Promise.all([
        deidentifyAccount(
          operator.id,
          target.id,
          { confirmUsername: target.username, reason: "permintaan pemilik" },
          pool.db,
        ),
        allowFor(target.id),
      ]);

      const grants = await pool.db
        .select()
        .from(schema.connectedAppGrants)
        .where(eq(schema.connectedAppGrants.userId, target.id));
      expect(grants, `round ${round}`).toEqual([]);
    }
  }, 120_000);
});
