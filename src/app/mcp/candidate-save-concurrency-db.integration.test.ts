// @vitest-environment node
//
// The tools that save and remove a lomba, many at once, against committed rows. The calls go through
// the POST of the MCP address on a pool of 5 connections, as in production. A holder has a
// connection of its own. The Redis client is a stand-in that keeps real counts. Every account and
// institution made here carries the marker, and the sweep removes them before and after.

import { createHash, randomUUID } from "node:crypto";
import { and, eq, inArray, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/server/db/schema";
import type { Database } from "@/server/db/client";
import { skipWithoutDatabase, TEST_DATABASE_URL } from "@/server/testing/database-url";

const routeDb = vi.hoisted(() => ({ current: null as Database | null }));

const redisState = vi.hoisted(() => ({
  counts: new Map<string, number>(),
  texts: new Map<string, string>(),
}));

// The account signed in to the disconnect route.
const signedIn = vi.hoisted(() => ({ userId: "" }));

vi.mock("@/server/auth/session", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/auth/session")>()),
  requireAuthenticatedSession: async () => ({ user: { id: signedIn.userId } }),
}));

vi.mock("@/server/db/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/db/client")>();
  return { ...actual, getDb: () => routeDb.current ?? actual.getDb() };
});

vi.mock("@/config/env.server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/config/env.server")>();
  return {
    ...actual,
    assertRuntimeEnv: vi.fn(),
    serverEnv: { ...actual.serverEnv, redisUrl: "redis://stand-in" },
  };
});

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
    get: async (key: string) => redisState.texts.get(key) ?? null,
    set: async (key: string, value: string) => {
      redisState.texts.set(key, value);
      return "OK";
    },
  }),
}));

vi.mock("@/server/auth/live-account-state", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/auth/live-account-state")>();
  return { ...actual, queryLiveAccountState: vi.fn(actual.queryLiveAccountState) };
});

vi.mock("@/server/connected-apps/connected-app-call-record", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/server/connected-apps/connected-app-call-record")>();
  return {
    ...actual,
    writeConnectedAppCall: vi.fn(actual.writeConnectedAppCall),
    countAnsweredCallsOfLastDay: vi.fn(actual.countAnsweredCallsOfLastDay),
  };
});

// after() needs the request scope of the framework.
vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  after: () => {},
}));

import { DELETE as disconnectDELETE } from "@/app/api/v1/me/connected-apps/[appKey]/route";
import { POST as mcpPOST } from "@/app/mcp/route";
import { POST as tokenPOST } from "@/app/oauth/token/route";
import { logger } from "@/lib/logger";
import { queryLiveAccountState } from "@/server/auth/live-account-state";
import {
  countAnsweredCallsOfLastDay,
  writeConnectedAppCall,
} from "@/server/connected-apps/connected-app-call-record";
import { CONNECTED_APP_CLIENTS } from "@/server/connected-apps/connected-app-clients";
import { allowConnectedApp } from "@/server/connected-apps/connected-app-grant-service";

const MARKER = "candsaverace";
const CLIENT = CONNECTED_APP_CLIENTS[0]!;
const VERIFIER = "v".repeat(43);
const ROUNDS = 20;
const WAIT_LIMIT_MS = 30_000;
const TEST_LIMIT_MS = 180_000;
const SAVE_TOOL = "save_competition";
const UNSAVE_TOOL = "unsave_competition";

const openDatabase = (maxConnections: number) => {
  const connection = postgres(TEST_DATABASE_URL!, { max: maxConnections, idle_timeout: 0 });
  return { sql: connection, db: drizzle(connection, { schema }) };
};

let pool: ReturnType<typeof openDatabase>;
let holder: ReturnType<typeof openDatabase>;
let poolDb: Database;

// A wait that has no end of its own fails the test after 30 seconds, or after the limit given.
const within = <Result>(
  work: Promise<Result>,
  what: string,
  limitMs = WAIT_LIMIT_MS,
): Promise<Result> =>
  new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`No end of: ${what}`)), limitMs);
    work.then(resolve, reject).finally(() => clearTimeout(timer));
  });

const sleep = (milliseconds: number) => new Promise((resolve) => setTimeout(resolve, milliseconds));

type Held = { release: () => Promise<void> };

type HolderTransaction = Parameters<Parameters<Database["transaction"]>[0]>[0];

// Takes a lock on the holder's connection and keeps it until it is released.
const holdLock = async (take: (tx: HolderTransaction) => Promise<unknown>): Promise<Held> => {
  let end = () => {};
  const released = new Promise<void>((resolve) => (end = resolve));
  let transaction: Promise<unknown> = Promise.resolve();
  await new Promise<void>((taken, failed) => {
    transaction = holder.db
      .transaction(async (tx) => {
        await take(tx as unknown as HolderTransaction);
        taken();
        await released;
      })
      .catch(failed);
  });
  return {
    release: async () => {
      end();
      await transaction;
    },
  };
};

// A point where a call stops until it is let go.
const pausePoint = () => {
  let release = () => {};
  const released = new Promise<void>((resolve) => (release = resolve));
  let arrive = () => {};
  const arrived = new Promise<void>((resolve) => (arrive = resolve));
  return { arrived, arrive, released, release };
};

// Holds back the answer of the next read of the account state, which a write of an app makes when it
// judges the connection.
const pauseNextAccountRead = async () => {
  const { queryLiveAccountState: asItIs } = await vi.importActual<
    typeof import("@/server/auth/live-account-state")
  >("@/server/auth/live-account-state");
  const point = pausePoint();
  vi.mocked(queryLiveAccountState).mockImplementationOnce(async (...args) => {
    const state = await asItIs(...args);
    point.arrive();
    await point.released;
    return state;
  });
  return point;
};

// Stops the next write of a call row, when its save or removal is made and not yet committed.
const pauseNextCallRecord = async () => {
  const { writeConnectedAppCall: asItIs } = await vi.importActual<
    typeof import("@/server/connected-apps/connected-app-call-record")
  >("@/server/connected-apps/connected-app-call-record");
  const point = pausePoint();
  vi.mocked(writeConnectedAppCall).mockImplementationOnce(async (...args) => {
    point.arrive();
    await point.released;
    await asItIs(...args);
  });
  return point;
};

const markedSuffix = () => randomUUID().replaceAll("-", "").slice(0, 10);

const sweep = async (): Promise<void> => {
  const marked = `${MARKER}%`;
  await pool.sql`
    delete from competitions where institution_id in
      (select id from institutions where slug like ${marked})`;
  await pool.sql`delete from institutions where slug like ${marked}`;
  await pool.sql`delete from users where username like ${marked}`;
};

const countSurvivors = async (): Promise<number> => {
  const marked = `${MARKER}%`;
  const [row] = await pool.sql<{ count: number }[]>`
    select ((select count(*) from institutions where slug like ${marked})
      + (select count(*) from competitions where slug like ${marked})
      + (select count(*) from users where username like ${marked}))::int as count`;
  return row!.count;
};

type Lomba = { id: string; institutionSlug: string; slug: string };

// Planted: that many published lomba of one institution of this file.
const seedCompetitions = async (count: number): Promise<Lomba[]> => {
  const institutionSlug = `${MARKER}-${markedSuffix()}`;
  const [institution] = await poolDb
    .insert(schema.institutions)
    .values({
      slug: institutionSlug,
      institutionType: "company",
      displayName: "Penyelenggara Balapan",
      verificationStatus: "verified",
    })
    .returning({ id: schema.institutions.id });
  const values = Array.from({ length: count }, () => ({
    institutionId: institution!.id,
    slug: `${MARKER}-${markedSuffix()}`,
    title: "Lomba Balapan Simpan",
    status: "published" as const,
    publishedAt: new Date(),
  }));
  const rows = await poolDb
    .insert(schema.competitions)
    .values(values)
    .returning({ id: schema.competitions.id, slug: schema.competitions.slug });
  return rows.map((row) => ({ ...row, institutionSlug }));
};

type Person = { userId: string; accessToken: string };

const connectedCandidate = async (): Promise<Person> => {
  const username = `${MARKER}_${markedSuffix()}`;
  const [user] = await poolDb
    .insert(schema.users)
    .values({
      email: `${username}@example.test`,
      username,
      role: "candidate",
      emailVerified: new Date(),
      candidateVerifiedAt: new Date(),
    })
    .returning({ id: schema.users.id });
  const allowed = await allowConnectedApp({
    userId: user!.id,
    client: CLIENT,
    scopes: ["candidate_saves"],
    codeChallenge: createHash("sha256").update(VERIFIER).digest("base64url"),
    sessionSignedInAt: new Date(),
  });
  if (allowed.status !== "allowed") throw new Error("The account was not allowed");
  const exchanged = await tokenPOST(
    new Request("http://localhost/oauth/token", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        client_id: CLIENT.clientId,
        code: allowed.code,
        redirect_uri: CLIENT.redirectUri,
        code_verifier: VERIFIER,
      }).toString(),
    }),
  );
  expect(exchanged.status).toBe(200);
  const tokens = (await exchanged.json()) as { access_token: string };
  return { userId: user!.id, accessToken: tokens.access_token };
};

type CallReply = {
  status: number;
  code: string | null;
  answer: Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
};

const call = async (name: string, lomba: Lomba, person: Person): Promise<CallReply> => {
  const meta = {
    "io.modelcontextprotocol/protocolVersion": "2026-07-28",
    "io.modelcontextprotocol/clientInfo": { name: "test", version: "1" },
    "io.modelcontextprotocol/clientCapabilities": {},
  };
  const input = { institutionSlug: lomba.institutionSlug, slug: lomba.slug };
  const params = { name, arguments: input, _meta: meta };
  const response = await mcpPOST(
    new Request("http://localhost/mcp", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        "x-forwarded-for": "160.79.104.1",
        "MCP-Protocol-Version": "2026-07-28",
        "Mcp-Method": "tools/call",
        "Mcp-Name": name,
        authorization: `Bearer ${person.accessToken}`,
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params }),
    }),
  );
  if (response.status !== 200) return { status: response.status, code: null, answer: {} };
  const { result } = (await response.json()) as {
    result: {
      isError: boolean;
      content: [{ text: string }];
      structuredContent: CallReply["answer"];
    };
  };
  if (!result.isError) return { status: 200, code: null, answer: result.structuredContent };
  const { error } = JSON.parse(result.content[0].text) as { error: { code: string } };
  return { status: 200, code: error.code, answer: {} };
};

const save = (person: Person, lomba: Lomba) => call(SAVE_TOOL, lomba, person);

const unsave = (person: Person, lomba: Lomba) => call(UNSAVE_TOOL, lomba, person);

const savesOf = (person: Person) =>
  poolDb
    .select()
    .from(schema.competitionSaves)
    .where(eq(schema.competitionSaves.userId, person.userId));

const callRowsOf = (person: Person) =>
  poolDb
    .select({ tool: schema.connectedAppCalls.tool, outcome: schema.connectedAppCalls.outcome })
    .from(schema.connectedAppCalls)
    .innerJoin(
      schema.connectedAppGrants,
      eq(schema.connectedAppGrants.id, schema.connectedAppCalls.grantId),
    )
    .where(eq(schema.connectedAppGrants.userId, person.userId));

// Planted directly: answered save calls of the one connection of the person, made just now.
const plantAnsweredSaves = async (person: Person, count: number): Promise<void> => {
  const [grant] = await poolDb
    .select({ id: schema.connectedAppGrants.id })
    .from(schema.connectedAppGrants)
    .where(eq(schema.connectedAppGrants.userId, person.userId));
  const row = { grantId: grant!.id, tool: SAVE_TOOL, outcome: "answered" as const };
  await poolDb.insert(schema.connectedAppCalls).values(Array.from({ length: count }, () => row));
};

// Hands each count of the day's calls on a moment late, so that saves which do not take turns all
// read the same number before any of them records its call.
const answerDailyCountsLate = async (): Promise<void> => {
  const { countAnsweredCallsOfLastDay: asItIs } = await vi.importActual<
    typeof import("@/server/connected-apps/connected-app-call-record")
  >("@/server/connected-apps/connected-app-call-record");
  vi.mocked(countAnsweredCallsOfLastDay).mockImplementation(async (...args) => {
    const calls = await asItIs(...args);
    await sleep(100);
    return calls;
  });
};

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

beforeAll(async () => {
  if (skipWithoutDatabase) return;
  pool = openDatabase(5);
  holder = openDatabase(2);
  poolDb = pool.db as unknown as Database;
  routeDb.current = poolDb;
  // The connections are opened before the first round, so that no round runs one after the other.
  await Promise.all(Array.from({ length: 5 }, () => pool.sql`select pg_sleep(0.05)`));
  await sweep();
}, TEST_LIMIT_MS);

afterAll(async () => {
  if (skipWithoutDatabase) return;
  try {
    await sweep();
    expect(await countSurvivors(), "rows of this file left in the database").toBe(0);
  } finally {
    await pool.sql.end({ timeout: 5 });
    await holder.sql.end({ timeout: 5 });
  }
}, TEST_LIMIT_MS);

beforeEach(() => {
  redisState.counts.clear();
  redisState.texts.clear();
  vi.spyOn(logger, "info").mockImplementation(() => {});
  vi.spyOn(logger, "warn").mockImplementation(() => {});
  vi.spyOn(logger, "error").mockImplementation(() => {});
});

const describeDb = describe.skipIf(skipWithoutDatabase);

describeDb("saves at the same moment", () => {
  it(
    "20 equal saves at once make one row",
    async () => {
      const [lomba] = await seedCompetitions(1);
      const person = await connectedCandidate();

      const replies = await within(
        Promise.all(Array.from({ length: 20 }, () => save(person, lomba!))),
        "20 equal saves",
      );

      for (const reply of replies) expect([null, "rate_limited"]).toContain(reply.code);
      expect(await savesOf(person)).toHaveLength(1);
      const answered = replies.filter((reply) => reply.code === null);
      const firstSaves = answered.filter((reply) => reply.answer.wasAlreadySaved === false);
      expect(firstSaves).toHaveLength(1);
    },
    TEST_LIMIT_MS,
  );

  it(
    "100 saves in one minute, of 100 lomba",
    async () => {
      const lombas = await seedCompetitions(100);
      const person = await connectedCandidate();

      const replies = await within(
        Promise.all(lombas.map((lomba) => save(person, lomba))),
        "100 saves",
      );

      const answered = replies.filter((reply) => reply.code === null);
      expect(answered).toHaveLength(20);
      const refused = replies.filter((reply) => reply.code === "rate_limited");
      expect(refused).toHaveLength(80);
      expect(await savesOf(person)).toHaveLength(20);
      expect(redisState.counts.get(`rl:connected-app-person:${person.userId}`)).toBe(100);
      expect(redisState.counts.get(`rl:connected-app-write:${person.userId}`)).toBe(60);
    },
    TEST_LIMIT_MS,
  );

  it(
    "with 99 saves of the day, 10 saves of 10 lomba at once give one save",
    async () => {
      const lombas = await seedCompetitions(10);
      const person = await connectedCandidate();
      await plantAnsweredSaves(person, 99);
      let replies: CallReply[];
      await answerDailyCountsLate();
      try {
        replies = await within(
          Promise.all(lombas.map((lomba) => save(person, lomba))),
          "10 saves at the limit",
        );
      } finally {
        vi.mocked(countAnsweredCallsOfLastDay).mockReset();
      }

      const codes = replies.map((reply) => reply.code ?? "saved").sort();
      expect(codes).toEqual([...Array.from({ length: 9 }, () => "save_limit_reached"), "saved"]);
      expect(await savesOf(person)).toHaveLength(1);
    },
    TEST_LIMIT_MS,
  );

  // Both are answered without an error, the saved list agrees with what the two answers say ran
  // last, and each call leaves its row.
  it(
    "a save and a removal at the same time",
    async () => {
      const [lomba] = await seedCompetitions(1);
      const person = await connectedCandidate();

      for (let round = 1; round <= ROUNDS; round += 1) {
        redisState.counts.clear();
        const stoodBefore = (await savesOf(person)).length === 1;

        const [saved, removed] = await within(
          Promise.all([save(person, lomba!), unsave(person, lomba!)]),
          `round ${round}`,
        );

        expect([saved.code, removed.code], `round ${round}`).toEqual([null, null]);
        const isSaveLast = stoodBefore ? !saved.answer.wasAlreadySaved : !removed.answer.wasSaved;
        expect(await savesOf(person), `round ${round}`).toHaveLength(isSaveLast ? 1 : 0);
        const rows = await callRowsOf(person);
        const rowsOf = (tool: string) => rows.filter((row) => row.tool === tool);
        expect(rowsOf(SAVE_TOOL), `round ${round}`).toHaveLength(round);
        expect(rowsOf(UNSAVE_TOOL), `round ${round}`).toHaveLength(round);
        expect(rows.every((row) => row.outcome === "answered")).toBe(true);
      }
    },
    TEST_LIMIT_MS,
  );

  it(
    "two persons save the same lomba at once",
    async () => {
      const [lomba] = await seedCompetitions(1);
      const first = await connectedCandidate();
      const second = await connectedCandidate();
      let firstSaving: Promise<CallReply>;
      const paused = await pauseNextCallRecord();
      try {
        firstSaving = save(first, lomba!);
        await within(paused.arrived, "the save of the first person");

        // The first save is made and not committed, and the second one does not wait for it.
        const secondReply = await within(save(second, lomba!), "the save of the second person");
        expect(secondReply.code).toBeNull();
      } finally {
        paused.release();
        vi.mocked(writeConnectedAppCall).mockReset();
      }

      expect((await within(firstSaving, "the first save")).code).toBeNull();
      const rows = await poolDb
        .select({ userId: schema.competitionSaves.userId })
        .from(schema.competitionSaves)
        .where(
          and(
            eq(schema.competitionSaves.competitionId, lomba!.id),
            inArray(schema.competitionSaves.userId, [first.userId, second.userId]),
          ),
        );
      expect(rows).toHaveLength(2);
    },
    TEST_LIMIT_MS,
  );
});

describeDb("a save beside another transaction", () => {
  // Two lomba, so that the second save cannot be waiting for the row of the first.
  it(
    "a second save of the same person waits until the first has committed",
    async () => {
      const [first, second] = await seedCompetitions(2);
      const person = await connectedCandidate();
      const order: string[] = [];
      let firstSaving: Promise<CallReply>;
      let secondSaving: Promise<CallReply>;
      const paused = await pauseNextCallRecord();
      try {
        firstSaving = save(person, first!);
        void firstSaving.then(() => order.push("first"));
        await within(paused.arrived, "the first save");
        secondSaving = save(person, second!);
        void secondSaving.then(() => order.push("second"));
        await sleep(500);
        expect(order).toEqual([]);
      } finally {
        paused.release();
        vi.mocked(writeConnectedAppCall).mockReset();
      }

      expect((await within(firstSaving, "the first save")).code).toBeNull();
      expect((await within(secondSaving, "the second save")).code).toBeNull();
      expect(await savesOf(person)).toHaveLength(2);
    },
    TEST_LIMIT_MS,
  );

  it(
    "a disconnect waits for a save that has judged the account",
    async () => {
      const [lomba, later] = await seedCompetitions(2);
      const person = await connectedCandidate();
      const order: string[] = [];
      let saving: Promise<CallReply>;
      let disconnecting: Promise<number>;
      const paused = await pauseNextAccountRead();
      try {
        saving = save(person, lomba!);
        void saving.then(() => order.push("save"));
        await within(paused.arrived, "the read of the account");
        disconnecting = disconnect(person.userId);
        void disconnecting.then(() => order.push("disconnect"));
        await sleep(500);
        expect(order).toEqual([]);
      } finally {
        paused.release();
        vi.mocked(queryLiveAccountState).mockReset();
      }

      expect((await within(saving, "the save")).code).toBeNull();
      expect(await within(disconnecting, "the disconnect")).toBe(204);
      expect(order).toEqual(["save", "disconnect"]);
      expect((await savesOf(person)).map((row) => row.competitionId)).toEqual([lomba!.id]);
      expect((await within(save(person, later!), "the next save")).status).toBe(401);
      expect(await savesOf(person)).toHaveLength(1);
    },
    TEST_LIMIT_MS,
  );

  const rowOfAccount = (userId: string) => sql`select 1 from users where id = ${userId} for update`;
  const lockOnSavedList = (userId: string) =>
    sql`select pg_advisory_xact_lock(hashtext(${`saved_competition_list:${userId}`}))`;

  it.each([
    ["the row of the account", rowOfAccount],
    ["the lock on the saved list", lockOnSavedList],
  ])(
    "a save that waits more than 5 seconds for a lock is given up: %s",
    async (_, lockOf) => {
      const [lomba] = await seedCompetitions(1);
      const person = await connectedCandidate();
      const held = await holdLock((tx) => tx.execute(lockOf(person.userId)));
      let saving: Promise<CallReply> | undefined;
      try {
        saving = save(person, lomba!);
        const reply = await within(saving, "the save behind the lock", 10_000);

        expect(reply.code).toBe("temporarily_unavailable");
        expect(await savesOf(person)).toEqual([]);
      } finally {
        await held.release();
        await saving;
      }

      expect((await within(save(person, lomba!), "the save after it")).code).toBeNull();
      expect(await savesOf(person)).toHaveLength(1);
    },
    TEST_LIMIT_MS,
  );
});
