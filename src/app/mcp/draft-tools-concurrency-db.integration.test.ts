// @vitest-environment node
//
// The tools that write a draft, many at once, against committed rows. The calls go through the POST
// of the MCP address on a pool of 5 connections, as in production, and the saves and presses of the
// site go through its services on the same pool. A holder has a connection of its own. Every account
// made here carries the marker in its username, and the sweep removes them before and after.

import { createHash, randomUUID } from "node:crypto";
import { and, asc, eq, isNotNull, sql } from "drizzle-orm";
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
  getRedisClient: () => ({ status: "ready", get: async () => null, set: async () => "OK" }),
}));

// Every limit lets every call through, because one person makes more calls here than one may.
vi.mock("@/server/redis/rate-limit", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/redis/rate-limit")>()),
  checkFixedWindowLimit: async () => ({ allowed: true, retryAfterSeconds: 0 }),
  consumeSingleUseToken: async () => false,
}));

vi.mock("@/server/async/enqueue", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/async/enqueue")>();
  const replaced = Object.fromEntries(
    Object.keys(actual)
      .filter((name) => name.startsWith("enqueue"))
      .map((name) => [name, async () => ({})]),
  );
  return { ...actual, ...replaced };
});

vi.mock("@/server/auth/live-account-state", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/auth/live-account-state")>();
  return { ...actual, queryLiveAccountState: vi.fn(actual.queryLiveAccountState) };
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
import { readCompetitionLastEditedAt } from "@/server/competitions/competition-part-edits";
import { acquireCompetitionParticipationLock } from "@/server/competitions/competition-participation-lock";
import {
  createCompetitionDraft,
  updateCompetitionDraft,
} from "@/server/competitions/competition-service";
import { lockDraftCreationOf } from "@/server/competitions/repeated-draft";
import { replaceCompetitionContactsForEditor } from "@/server/competitions/competition-contacts-service";
import { setCompetitionEligibilityForEditor } from "@/server/competitions/competition-eligibility-service";
import { setHostedCategoriesForEditor } from "@/server/competitions/hosted-cabang-service";
import { CONNECTED_APP_CLIENTS } from "@/server/connected-apps/connected-app-clients";
import { allowConnectedApp } from "@/server/connected-apps/connected-app-grant-service";
import { publishOrOpenHostCheck } from "@/server/host-trust/host-check-service";
import { hostedCabang, wibInstantOf } from "@/server/testing/open-competition-fixtures";

const MARKER = "drafttoolrace";
const CLIENT = CONNECTED_APP_CLIENTS[0]!;
const VERIFIER = "v".repeat(43);
const ROUNDS = 20;
const WAIT_LIMIT_MS = 30_000;
const TEST_LIMIT_MS = 180_000;
const DAY_MS = 24 * 60 * 60 * 1000;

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

const waitForBlockedBy = async (blockerPid: number, count = 1): Promise<void> => {
  const deadline = Date.now() + WAIT_LIMIT_MS;
  while (Date.now() < deadline) {
    const blocked = await holder.sql`
      select pid from pg_stat_activity where ${blockerPid} = any(pg_blocking_pids(pid))`;
    if (blocked.length >= count) return;
    await sleep(10);
  }
  throw new Error("Nothing reached what is held");
};

type Held = { pid: number; release: () => Promise<void> };

type HolderTransaction = Parameters<Parameters<Database["transaction"]>[0]>[0];

// Takes a lock on the holder's connection and keeps it until it is released.
const holdLock = async (take: (tx: HolderTransaction) => Promise<unknown>): Promise<Held> => {
  let end = () => {};
  const released = new Promise<void>((resolve) => (end = resolve));
  let pid = 0;
  let transaction: Promise<unknown> = Promise.resolve();
  await new Promise<void>((taken, failed) => {
    transaction = holder.db
      .transaction(async (tx) => {
        const [backend] = await tx.execute<{ pid: number }>(sql`select pg_backend_pid() as pid`);
        pid = backend!.pid;
        await take(tx as unknown as HolderTransaction);
        taken();
        await released;
      })
      .catch(failed);
  });
  return {
    pid,
    release: async () => {
      end();
      await transaction;
    },
  };
};

// Holds back the answer of the next read of the account state, which a write of an app makes when it
// judges the connection.
const pauseNextAccountRead = async () => {
  const { queryLiveAccountState: asItIs } = await vi.importActual<
    typeof import("@/server/auth/live-account-state")
  >("@/server/auth/live-account-state");
  let release = () => {};
  const released = new Promise<void>((resolve) => (release = resolve));
  let arrive = () => {};
  const arrived = new Promise<void>((resolve) => (arrive = resolve));
  vi.mocked(queryLiveAccountState).mockImplementationOnce(async (...args) => {
    const state = await asItIs(...args);
    arrive();
    await released;
    return state;
  });
  return { arrived, release };
};

const holdParticipationLock = (competitionId: string) =>
  holdLock((tx) => acquireCompetitionParticipationLock(tx, competitionId));

// Holds the row of the last edit, which a write of the main fields changes after it has judged the
// account and holds the competition row.
const holdMainFieldsEdit = (competitionId: string) =>
  holdLock((tx) =>
    tx.execute(sql`
      select 1 from competition_part_edits
      where competition_id = ${competitionId} and part = 'main_fields' for update`),
  );

const sweep = async (): Promise<void> => {
  const marked = `${MARKER}%`;
  await pool.sql`
    delete from competitions where institution_id in
      (select id from institutions where slug like ${marked})`;
  await pool.sql`
    delete from institution_memberships where institution_id in
      (select id from institutions where slug like ${marked})`;
  await pool.sql`delete from institutions where slug like ${marked}`;
  await pool.sql`delete from users where username like ${marked}`;
};

const countSurvivors = async (): Promise<number> => {
  const marked = `${MARKER}%`;
  const [row] = await pool.sql<{ count: number }[]>`
    select ((select count(*) from institutions where slug like ${marked})
      + (select count(*) from users where username like ${marked}))::int as count`;
  return row!.count;
};

type Host = { ownerId: string; institutionId: string; institutionSlug: string };

const markedSuffix = () => randomUUID().replaceAll("-", "").slice(0, 10);

const seedMember = async (
  institutionId: string,
  membershipRole: "institution_owner" | "institution_staff",
): Promise<string> => {
  const username = `${MARKER}_${markedSuffix()}`;
  const [user] = await poolDb
    .insert(schema.users)
    .values({
      email: `${username}@example.test`,
      username,
      name: "Race Account",
      role: "recruiter",
      candidateVerifiedAt: new Date(),
      recruiterVerifiedAt: new Date(),
      recruiterVerificationTier: "elevated",
    })
    .returning({ id: schema.users.id });
  await poolDb
    .insert(schema.institutionMemberships)
    .values({ institutionId, userId: user!.id, membershipRole, status: "active" });
  return user!.id;
};

const seedHost = async (): Promise<Host> => {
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
  const ownerId = await seedMember(institution!.id, "institution_owner");
  return { ownerId, institutionId: institution!.id, institutionSlug };
};

const cabangOf = (competitionId: string) =>
  poolDb
    .select()
    .from(schema.competitionCategories)
    .where(eq(schema.competitionCategories.competitionId, competitionId))
    .orderBy(asc(schema.competitionCategories.position));

const competitionOf = async (competitionId: string) => {
  const [row] = await poolDb
    .select()
    .from(schema.competitions)
    .where(eq(schema.competitions.id, competitionId));
  return row!;
};

const editedAtOf = async (competitionId: string, part: "main_fields" | "cabang") => {
  const edits = schema.competitionPartEdits;
  const [edit] = await poolDb
    .select({ editedAt: edits.editedAt })
    .from(edits)
    .where(and(eq(edits.competitionId, competitionId), eq(edits.part, part)));
  return edit?.editedAt.toISOString() ?? null;
};

// A free draft that can be published, with each part saved once.
const seedDraft = async (host: Host): Promise<string> => {
  const draft = await createCompetitionDraft(
    host.ownerId,
    {
      institutionSlug: host.institutionSlug,
      title: `Lomba Balapan ${markedSuffix()}`,
      description: "Deskripsi lomba untuk pengujian.",
      slug: null,
      topics: ["essay"],
      registrationStartAt: new Date(Date.now() - DAY_MS),
      registrationEndAt: wibInstantOf(15, "10:00"),
      eventStartAt: wibInstantOf(20, "10:00"),
      eventEndAt: wibInstantOf(25, "10:00"),
      resultAnnouncementAt: wibInstantOf(27, "10:00"),
    },
    poolDb,
  );
  await updateCompetitionDraft(host.ownerId, draft.id, { location: "online" }, poolDb);
  const eligibility = { audience: ["umum"] };
  await setCompetitionEligibilityForEditor(host.ownerId, draft.id, eligibility, poolDb);
  const contacts = [{ name: "Panitia Uji", phone: "081234567890", roleLabel: "Panitia" }];
  await replaceCompetitionContactsForEditor(host.ownerId, draft.id, { contacts }, poolDb);
  const [first] = await cabangOf(draft.id);
  const categories = [{ id: first!.id, ...hostedCabang("Esai") }];
  await setHostedCategoriesForEditor(host.ownerId, draft.id, { categories }, poolDb);
  return draft.id;
};

type Tokens = { accessToken: string; refreshToken: string };

const postToken = async (params: Record<string, string>) => {
  const request = new Request("http://localhost/oauth/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: CLIENT.clientId, ...params }).toString(),
  });
  const response = await tokenPOST(request);
  const body = (await response.json()) as { access_token: string; refresh_token: string };
  const tokens: Tokens = { accessToken: body.access_token, refreshToken: body.refresh_token };
  return { status: response.status, tokens };
};

const refresh = (refreshToken: string) =>
  postToken({ grant_type: "refresh_token", refresh_token: refreshToken });

type Person = Tokens & { userId: string };

const connect = async (userId: string): Promise<Person> => {
  const allowed = await allowConnectedApp({
    userId,
    client: CLIENT,
    scopes: ["competitions_view", "competitions_draft"],
    codeChallenge: createHash("sha256").update(VERIFIER).digest("base64url"),
    sessionSignedInAt: new Date(),
  });
  if (allowed.status !== "allowed") throw new Error("The account was not allowed");
  const { tokens } = await postToken({
    grant_type: "authorization_code",
    code: allowed.code,
    redirect_uri: CLIENT.redirectUri,
    code_verifier: VERIFIER,
  });
  return { userId, ...tokens };
};

const grantOf = async (userId: string) => {
  const [grant] = await poolDb
    .select()
    .from(schema.connectedAppGrants)
    .where(eq(schema.connectedAppGrants.userId, userId));
  return grant!;
};

const endedReasonOf = async (userId: string) => (await grantOf(userId)).endedReason;

// A used refresh token works once more for 60 seconds. This puts the first use before that.
const dateUsedTokensPastLeeway = async (userId: string): Promise<void> => {
  const { id } = await grantOf(userId);
  await poolDb
    .update(schema.connectedAppTokens)
    .set({ consumedAt: new Date(Date.now() - 61_000) })
    .where(
      and(
        eq(schema.connectedAppTokens.grantId, id),
        isNotNull(schema.connectedAppTokens.consumedAt),
      ),
    );
};

const seedConnectedDraft = async () => {
  const host = await seedHost();
  const competitionId = await seedDraft(host);
  const person = await connect(host.ownerId);
  return { host, competitionId, person };
};

type CallReply = {
  status: number;
  code: string | null;
  answer: Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
};

const call = async (
  name: string,
  input: Record<string, unknown>,
  person: Person,
): Promise<CallReply> => {
  const meta = {
    "io.modelcontextprotocol/protocolVersion": "2026-07-28",
    "io.modelcontextprotocol/clientInfo": { name: "test", version: "1" },
    "io.modelcontextprotocol/clientCapabilities": {},
  };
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

const retitle = (person: Person, competitionId: string, editedAt: string | null, title: string) =>
  call("update_competition_draft", { competitionId, editedAt, title }, person);

const callRowsOf = (userId: string) =>
  poolDb
    .select({ tool: schema.connectedAppCalls.tool, outcome: schema.connectedAppCalls.outcome })
    .from(schema.connectedAppCalls)
    .innerJoin(
      schema.connectedAppGrants,
      eq(schema.connectedAppGrants.id, schema.connectedAppCalls.grantId),
    )
    .where(eq(schema.connectedAppGrants.userId, userId));

// "published", or the code the press was refused with.
const press = async (
  ownerId: string,
  competitionId: string,
  seenLastEditedAt?: string | null,
): Promise<string> => {
  const options = { feeDisclosureAcknowledged: true, seenLastEditedAt };
  try {
    const result = await publishOrOpenHostCheck(ownerId, competitionId, poolDb, options);
    return result.outcome;
  } catch (error) {
    return (error as { code?: string }).code ?? String(error);
  }
};

// "saved", or the code the save was refused with.
const savedOrCode = async (save: Promise<unknown>): Promise<string> => {
  try {
    await save;
    return "saved";
  } catch (error) {
    return (error as { code?: string }).code ?? String(error);
  }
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
  vi.spyOn(logger, "info").mockImplementation(() => {});
  vi.spyOn(logger, "warn").mockImplementation(() => {});
  vi.spyOn(logger, "error").mockImplementation(() => {});
});

const describeDb = describe.skipIf(skipWithoutDatabase);

describeDb("a write beside another transaction", () => {
  it(
    "answers a stranger while another person holds the lock",
    async () => {
      const { competitionId } = await seedConnectedDraft();
      const stranger = await seedConnectedDraft();
      const held = await holdParticipationLock(competitionId);
      try {
        const reply = await within(
          retitle(stranger.person, competitionId, null, "Judul Orang Lain"),
          "the call of a stranger",
        );

        expect(reply.code).toBe("competition_not_found");
      } finally {
        await held.release();
      }
    },
    TEST_LIMIT_MS,
  );

  it(
    "a disconnect that has finished lets no write through",
    async () => {
      const { competitionId, person } = await seedConnectedDraft();
      const before = await competitionOf(competitionId);
      const editedAt = await editedAtOf(competitionId, "main_fields");
      const held = await holdParticipationLock(competitionId);
      let writing: Promise<CallReply>;
      try {
        writing = retitle(person, competitionId, editedAt, "Judul Sesudah Putus");
        await waitForBlockedBy(held.pid);
        expect(await within(disconnect(person.userId), "the disconnect")).toBe(204);
      } finally {
        await held.release();
      }

      expect((await within(writing, "the write")).code).toBe("connection_ended");
      expect(await competitionOf(competitionId)).toEqual(before);
    },
    TEST_LIMIT_MS,
  );

  it(
    "a disconnect waits for a write that has judged the account",
    async () => {
      const { competitionId, person } = await seedConnectedDraft();
      const editedAt = await editedAtOf(competitionId, "main_fields");
      const order: string[] = [];
      let writing: Promise<CallReply>;
      let disconnecting: Promise<number>;
      const paused = await pauseNextAccountRead();
      try {
        writing = retitle(person, competitionId, editedAt, "Judul Sebelum Putus");
        void writing.then(() => order.push("write"));
        await within(paused.arrived, "the read of the account");
        disconnecting = disconnect(person.userId);
        void disconnecting.then(() => order.push("disconnect"));
        await sleep(500);
        expect(order).toEqual([]);
      } finally {
        paused.release();
        vi.mocked(queryLiveAccountState).mockReset();
      }

      expect((await within(writing, "the write")).code).toBeNull();
      expect(await within(disconnecting, "the disconnect")).toBe(204);
      expect(order).toEqual(["write", "disconnect"]);
      expect((await competitionOf(competitionId)).title).toBe("Judul Sebelum Putus");
      const next = retitle(person, competitionId, editedAt, "Judul Sesudah Putus");
      expect((await within(next, "the next write")).status).toBe(401);
      expect((await competitionOf(competitionId)).title).toBe("Judul Sebelum Putus");
    },
    TEST_LIMIT_MS,
  );

  it(
    "a disconnect waits for a new draft that has judged the account",
    async () => {
      const host = await seedHost();
      const person = await connect(host.ownerId);
      const draftOf = (title: string) =>
        call(
          "create_competition_draft",
          { title, description: "Deskripsi.", topics: ["essay"] },
          person,
        );
      const storedTitles = async () => {
        const rows = await poolDb
          .select({ title: schema.competitions.title })
          .from(schema.competitions)
          .where(eq(schema.competitions.institutionId, host.institutionId));
        return rows.map((row) => row.title);
      };
      const order: string[] = [];
      let writing: Promise<CallReply>;
      let disconnecting: Promise<number>;
      const paused = await pauseNextAccountRead();
      try {
        writing = draftOf("Lomba Sebelum Putus");
        void writing.then(() => order.push("write"));
        await within(paused.arrived, "the read of the account");
        disconnecting = disconnect(person.userId);
        void disconnecting.then(() => order.push("disconnect"));
        await sleep(500);
        expect(order).toEqual([]);
      } finally {
        paused.release();
        vi.mocked(queryLiveAccountState).mockReset();
      }

      expect((await within(writing, "the write")).code).toBeNull();
      expect(await within(disconnecting, "the disconnect")).toBe(204);
      expect(order).toEqual(["write", "disconnect"]);
      expect(await storedTitles()).toEqual(["Lomba Sebelum Putus"]);
      const next = draftOf("Lomba Sesudah Putus");
      expect((await within(next, "the next write")).status).toBe(401);
      expect(await storedTitles()).toEqual(["Lomba Sebelum Putus"]);
    },
    TEST_LIMIT_MS,
  );

  it(
    "a suspension that has finished lets no write through",
    async () => {
      const { competitionId, person } = await seedConnectedDraft();
      const before = await competitionOf(competitionId);
      const editedAt = await editedAtOf(competitionId, "main_fields");
      const held = await holdParticipationLock(competitionId);
      let writing: Promise<CallReply>;
      try {
        writing = retitle(person, competitionId, editedAt, "Judul Sesudah Tangguh");
        await waitForBlockedBy(held.pid);
        await within(
          poolDb
            .update(schema.users)
            .set({ suspendedAt: new Date() })
            .where(eq(schema.users.id, person.userId))
            .then(),
          "the suspension",
        );
      } finally {
        await held.release();
      }

      expect((await within(writing, "the write")).code).toBe("connection_ended");
      expect(await competitionOf(competitionId)).toEqual(before);
    },
    TEST_LIMIT_MS,
  );

  it(
    "a refresh token used twice ends the connection for a waiting write",
    async () => {
      const { competitionId, person } = await seedConnectedDraft();
      await refresh(person.refreshToken);
      await dateUsedTokensPastLeeway(person.userId);
      const before = await competitionOf(competitionId);
      const editedAt = await editedAtOf(competitionId, "main_fields");
      const held = await holdParticipationLock(competitionId);
      let writing: Promise<CallReply>;
      try {
        writing = retitle(person, competitionId, editedAt, "Judul Token Lama");
        await waitForBlockedBy(held.pid);
        const reused = await within(refresh(person.refreshToken), "the second use");
        expect(reused.status).toBe(400);
      } finally {
        await held.release();
      }

      expect((await within(writing, "the write")).code).toBe("connection_ended");
      expect(await competitionOf(competitionId)).toEqual(before);
      expect(await endedReasonOf(person.userId)).toBe("token_reused");
    },
    TEST_LIMIT_MS,
  );
});

describeDb("writes at the same moment", () => {
  it(
    "12 writes at once on one lomba on one instance",
    async () => {
      const { competitionId, person } = await seedConnectedDraft();
      const editedAt = await editedAtOf(competitionId, "main_fields");
      const numbers = Array.from({ length: 12 }, (_, place) => place + 1);

      const replies = await within(
        Promise.all(
          numbers.map((number) => retitle(person, competitionId, editedAt, `Judul ${number}`)),
        ),
        "12 writes with one time",
      );

      expect(replies.map((reply) => reply.code).sort()).toEqual([
        ...Array<string>(11).fill("changed_since_read"),
        null,
      ]);

      // Each writer adds its own mark to the description it reads, and reads again when refused.
      const addMark = async (number: number): Promise<void> => {
        for (;;) {
          const read = await call("read_my_competition", { competitionId }, person);
          const description = `${read.answer.description.listingText} [${number}]`;
          const written = await call(
            "update_competition_draft",
            { competitionId, editedAt: read.answer.editedAt.mainFields, description },
            person,
          );
          if (written.code === null) return;
          expect(written.code).toBe("changed_since_read");
        }
      };
      await within(Promise.all(numbers.map(addMark)), "12 writers that read again");

      const { description } = await competitionOf(competitionId);
      for (const number of numbers) expect(description).toContain(`[${number}]`);
      const answered = (await callRowsOf(person.userId)).filter(
        (row) => row.tool === "update_competition_draft" && row.outcome === "answered",
      );
      expect(answered).toHaveLength(13);
    },
    TEST_LIMIT_MS,
  );

  it(
    "a publish and a write at once",
    async () => {
      const host = await seedHost();
      const person = await connect(host.ownerId);
      const outcomes = new Set<string>();

      for (let round = 1; round <= ROUNDS; round += 1) {
        const competitionId = await seedDraft(host);
        const oldTitle = (await competitionOf(competitionId)).title;
        const editedAt = await editedAtOf(competitionId, "main_fields");
        // Every other pair of rounds is a press that sends the time its page shows.
        const sendsSeenTime = round % 4 >= 2;
        const seen = sendsSeenTime
          ? await readCompetitionLastEditedAt(poolDb, competitionId)
          : undefined;
        const newTitle = `Judul Alat ${round}`;
        const write = () => retitle(person, competitionId, editedAt, newTitle);
        const publish = () => press(host.ownerId, competitionId, seen);

        const startBoth = async () => {
          const [reply, pressed] = await Promise.all([write(), publish()]);
          return { pressed, reply };
        };
        // A press reads more than a write does before it locks, so it needs a head start to come
        // first. The head start grows each time, and the last round writes after the press ended.
        const startPressFirst = async () => {
          const pressing = publish();
          if (round === ROUNDS) await pressing;
          else await sleep(round * 10);
          const reply = await write();
          return { pressed: await pressing, reply };
        };

        const both = round % 2 === 0 ? startPressFirst() : startBoth();
        const { pressed, reply } = await within(both, `round ${round}`);

        const row = await competitionOf(competitionId);
        const outcome = JSON.stringify([pressed, reply.code, row.status, row.title === newTitle]);
        const publishedOld = JSON.stringify(["published", "not_a_draft", "published", false]);
        const writeFirst = sendsSeenTime
          ? JSON.stringify(["competition_changed_since_seen", null, "draft", true])
          : JSON.stringify(["published", null, "published", true]);
        expect([publishedOld, writeFirst], `round ${round}`).toContain(outcome);
        if (row.title !== newTitle) expect(row.title).toBe(oldTitle);
        outcomes.add(outcome === publishedOld ? "publish first" : "write first");
      }
      expect([...outcomes].sort()).toEqual(["publish first", "write first"]);
    },
    TEST_LIMIT_MS,
  );

  it(
    "a press with an older time fails after a write that came first",
    async () => {
      const { host, competitionId, person } = await seedConnectedDraft();
      const editedAt = await editedAtOf(competitionId, "main_fields");
      const seen = await readCompetitionLastEditedAt(poolDb, competitionId);
      const held = await holdMainFieldsEdit(competitionId);
      let writing: Promise<CallReply>;
      let pressing: Promise<string>;
      try {
        writing = retitle(person, competitionId, editedAt, "Judul Lebih Dulu");
        await waitForBlockedBy(held.pid);
        pressing = press(host.ownerId, competitionId, seen);
        await sleep(500);
      } finally {
        await held.release();
      }

      expect((await within(writing, "the write")).code).toBeNull();
      expect(await within(pressing, "the press")).toBe("competition_changed_since_seen");
      expect((await competitionOf(competitionId)).status).toBe("draft");
    },
    TEST_LIMIT_MS,
  );

  it(
    "two apps and one page on one draft",
    async () => {
      const { host, competitionId, person } = await seedConnectedDraft();
      const colleague = await connect(await seedMember(host.institutionId, "institution_staff"));

      for (let round = 1; round <= ROUNDS; round += 1) {
        const editedAt = await editedAtOf(competitionId, "main_fields");
        const titles = [`Judul A ${round}`, `Judul B ${round}`, `Judul Halaman ${round}`];
        const pageSave = updateCompetitionDraft(
          host.ownerId,
          competitionId,
          { title: titles[2]!, seenEditedAt: editedAt },
          poolDb,
        );

        const [first, second, page] = await within(
          Promise.all([
            retitle(person, competitionId, editedAt, titles[0]!),
            retitle(colleague, competitionId, editedAt, titles[1]!),
            savedOrCode(pageSave),
          ]),
          `round ${round}`,
        );

        const won = [first.code === null, second.code === null, page === "saved"];
        // The page of the owner does not ask about the owner's own earlier save.
        const winners = titles.filter((_, place) => won[place]);
        expect(winners, `round ${round}`).toHaveLength(1);
        expect((await competitionOf(competitionId)).title, `round ${round}`).toBe(winners[0]);
        for (const code of [first.code, second.code]) {
          expect([null, "changed_since_read"], `round ${round}`).toContain(code);
        }
        expect(["saved", "competition_changed_by_other"], `round ${round}`).toContain(page);
      }
    },
    TEST_LIMIT_MS,
  );

  it(
    "a cabang save of the site and set_draft_cabang at once",
    async () => {
      const { host, person } = await seedConnectedDraft();
      const colleagueId = await seedMember(host.institutionId, "institution_staff");

      for (let round = 1; round <= ROUNDS; round += 1) {
        const competitionId = await seedDraft(host);
        const editedAt = await editedAtOf(competitionId, "cabang");
        const [first] = await cabangOf(competitionId);
        const categories = [{ id: first!.id, ...hostedCabang("Esai") }, hostedCabang("Situs")];
        const siteSave = setHostedCategoriesForEditor(
          colleagueId,
          competitionId,
          { categories, seenEditedAt: editedAt },
          poolDb,
        );
        const changes = [{ title: "Claude" }];

        const [tool, site] = await within(
          Promise.all([
            call("set_draft_cabang", { competitionId, editedAt, changes }, person),
            savedOrCode(siteSave),
          ]),
          `round ${round}`,
        );

        const titles = (await cabangOf(competitionId)).map((cabang) => cabang.title);
        const toolWon = JSON.stringify([null, "competition_changed_by_other", ["Esai", "Claude"]]);
        const siteWon = JSON.stringify(["changed_since_read", "saved", ["Esai", "Situs"]]);
        expect([toolWon, siteWon], `round ${round}`).toContain(
          JSON.stringify([tool.code, site, titles]),
        );
      }
    },
    TEST_LIMIT_MS,
  );

  it(
    "the same draft twice at once",
    async () => {
      const host = await seedHost();
      const person = await connect(host.ownerId);

      for (let round = 1; round <= ROUNDS; round += 1) {
        const title = `Lomba Kembar ${round}`;
        const input = { title, description: "Deskripsi.", topics: ["essay"] };

        const replies = await within(
          Promise.all([
            call("create_competition_draft", input, person),
            call("create_competition_draft", input, person),
          ]),
          `round ${round}`,
        );

        expect(
          replies.map((reply) => reply.answer.alreadyExisted).sort(),
          `round ${round}`,
        ).toEqual([false, true]);
        const rows = await poolDb
          .select({ id: schema.competitions.id })
          .from(schema.competitions)
          .where(
            and(
              eq(schema.competitions.institutionId, host.institutionId),
              eq(schema.competitions.title, title),
            ),
          );
        expect(rows, `round ${round}`).toHaveLength(1);
      }
    },
    TEST_LIMIT_MS,
  );

  it(
    "two new drafts at once at the ceiling make one",
    async () => {
      const host = await seedHost();
      const person = await connect(host.ownerId);
      const { id: grantId } = await grantOf(person.userId);
      const answeredCall = {
        grantId,
        tool: "create_competition_draft",
        outcome: "answered" as const,
      };
      await poolDb
        .insert(schema.connectedAppCalls)
        .values(Array.from({ length: 49 }, () => answeredCall));
      const draftOf = (title: string) =>
        call(
          "create_competition_draft",
          { title, description: "Deskripsi.", topics: ["essay"] },
          person,
        );
      const held = await holdLock((tx) => lockDraftCreationOf(tx, person.userId));
      let calls: Promise<CallReply[]>;
      try {
        calls = Promise.all([draftOf("Lomba Batas Satu"), draftOf("Lomba Batas Dua")]);
        await waitForBlockedBy(held.pid, 2);
      } finally {
        await held.release();
      }

      const replies = await within(calls, "two new drafts");

      expect(replies.map((reply) => reply.code).sort()).toEqual(["draft_limit_reached", null]);
      const rows = await poolDb
        .select({ id: schema.competitions.id })
        .from(schema.competitions)
        .where(eq(schema.competitions.institutionId, host.institutionId));
      expect(rows).toHaveLength(1);
    },
    TEST_LIMIT_MS,
  );

  it(
    "a write that waits more than 10 seconds for a lock is given up",
    async () => {
      const { host, competitionId, person } = await seedConnectedDraft();
      const editedAt = await editedAtOf(competitionId, "main_fields");
      const newDraft = { title: "Lomba Menunggu", description: "Deskripsi.", topics: ["essay"] };
      const storedRows = () =>
        poolDb
          .select({ title: schema.competitions.title })
          .from(schema.competitions)
          .where(eq(schema.competitions.institutionId, host.institutionId))
          .orderBy(asc(schema.competitions.title));
      const waits = [
        {
          hold: () => holdParticipationLock(competitionId),
          send: () => retitle(person, competitionId, editedAt, "Judul Menunggu"),
        },
        {
          hold: () => holdLock((tx) => lockDraftCreationOf(tx, person.userId)),
          send: () => call("create_competition_draft", newDraft, person),
        },
      ];

      for (const { hold, send } of waits) {
        const before = await storedRows();
        const held = await hold();
        try {
          const given = await within(send(), "the write that waits", 20_000);

          expect(given.code).toBe("temporarily_unavailable");
          expect(await storedRows()).toEqual(before);
        } finally {
          await held.release();
        }

        expect((await within(send(), "the same write")).code).toBeNull();
      }
    },
    TEST_LIMIT_MS,
  );

  it(
    "100 calls at once",
    async () => {
      const people: { competitionId: string; person: Person }[] = [];
      for (let place = 0; place < 10; place += 1) people.push(await seedConnectedDraft());

      const callsOf = async ({ competitionId, person }: (typeof people)[number]) => {
        const editedAt = await editedAtOf(competitionId, "main_fields");
        const cabangEditedAt = await editedAtOf(competitionId, "cabang");
        const changes = [{ title: "Tambahan" }];
        const input = { title: "Lomba Seratus", description: "Deskripsi.", topics: ["essay"] };
        return [
          call("read_my_competition", { competitionId }, person),
          call("list_my_competitions", {}, person),
          retitle(person, competitionId, editedAt, "Judul Satu"),
          retitle(person, competitionId, editedAt, "Judul Dua"),
          call("set_draft_cabang", { competitionId, editedAt: cabangEditedAt, changes }, person),
          call("set_draft_cabang", { competitionId, editedAt: cabangEditedAt, changes }, person),
          call("create_competition_draft", input, person),
          call("create_competition_draft", input, person),
          call("read_my_competition", { competitionId }, person),
          call("read_my_competition", { competitionId }, person),
        ];
      };
      const calls = (await Promise.all(people.map(callsOf))).flat();
      const replies = await within(Promise.all(calls), "100 calls");

      expect(replies).toHaveLength(100);
      const allowed = [null, "changed_since_read"];
      expect(replies.filter((reply) => reply.status !== 200)).toEqual([]);
      expect(replies.filter((reply) => !allowed.includes(reply.code))).toEqual([]);
      const logged = vi.mocked(logger.error).mock.calls;
      expect(JSON.stringify(logged)).not.toContain("40P01");
      let rows = 0;
      for (const { person } of people) rows += (await callRowsOf(person.userId)).length;
      expect(rows).toBe(100);
    },
    TEST_LIMIT_MS,
  );
});
