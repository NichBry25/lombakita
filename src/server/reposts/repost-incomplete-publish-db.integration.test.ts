// @vitest-environment node

// The publish of an incomplete repost draft through the real route handlers, against real rows.
// The session and the connection are staged per request (this process has neither a cookie nor a
// pooled client), and the role gate is the real assertSessionRole. The test runs in a transaction
// that is rolled back. The draft is built through the create and save routes. A row is written
// directly only for the account seed.

import { randomUUID } from "node:crypto";
import { TransactionRollbackError, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/server/db/schema";
import type { Database } from "@/server/db/client";
import { assertSessionRole, type AuthenticatedSession } from "@/server/auth/access-core";
import type { AppRole } from "@/lib/access/roles";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";
import { asSentByRepostForm } from "@/server/testing/repost-cabang-seed";

const routeState = vi.hoisted(() => ({
  transaction: null as Database | null,
  actorUserId: null as string | null,
  actorRole: "candidate" as string,
  // Undefined sends the acting user's id in X-Expected-User-Id, as the form does.
  expectedUserIdOverride: undefined as string | null | undefined,
  getDbCalls: 0,
  windowCounts: new Map<string, number>(),
}));

// after() needs the request scope of the framework, so its task runs at once here.
vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  after: (task: () => unknown) => void task(),
}));

vi.mock("@/server/async/enqueue", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/async/enqueue")>();
  const spiedEnqueues = Object.fromEntries(
    Object.keys(actual)
      .filter((name) => name.startsWith("enqueue"))
      .map((name) => [name, vi.fn(async () => ({}))]),
  );
  return { ...actual, ...spiedEnqueues };
});

vi.mock("@/server/db/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/db/client")>();
  return {
    ...actual,
    getDb: () => {
      routeState.getDbCalls += 1;
      return routeState.transaction ?? actual.getDb();
    },
  };
});

vi.mock("@/server/auth/session", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/auth/session")>()),
  requireSessionRole: async (allowedRoles: readonly AppRole[]) => {
    if (!routeState.actorUserId) throw new Error("a route ran with no session staged");
    const session = {
      user: {
        id: routeState.actorUserId,
        role: routeState.actorRole,
        verifiedRoles: [],
        mfaStatus: "satisfied",
      },
    } as unknown as AuthenticatedSession;
    return assertSessionRole(session, allowedRoles);
  },
}));

// A fixed window kept in memory: the first `limit` calls of a key are allowed and the rest refused.
vi.mock("@/server/redis/rate-limit", () => ({
  checkFixedWindowLimit: async (input: { key: string; limit: number; windowSeconds: number }) => {
    const count = (routeState.windowCounts.get(input.key) ?? 0) + 1;
    routeState.windowCounts.set(input.key, count);
    return count <= input.limit
      ? { allowed: true, retryAfterSeconds: 0 }
      : { allowed: false, retryAfterSeconds: input.windowSeconds };
  },
}));

import { POST as createRoute } from "@/app/api/v1/reposts/route";
import { PATCH as patchRoute } from "@/app/api/v1/reposts/[competitionId]/route";
import { POST as publishRoute } from "@/app/api/v1/reposts/[competitionId]/publish/route";

const DAY_MS = 24 * 60 * 60 * 1000;
const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;
const BASE_TITLE = "Lomba Uji Poster";

const client = TEST_DATABASE_URL ? postgres(TEST_DATABASE_URL, { max: 1 }) : null;
const db = client ? drizzle(client, { schema }) : null;
afterAll(async () => {
  await client?.end();
});

type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];

const inRollback = async (test: (tx: Database) => Promise<void>): Promise<void> => {
  if (!db) throw new Error("No test database");
  try {
    await db.transaction(async (tx) => {
      routeState.transaction = tx as unknown as Database;
      await test(tx as unknown as Database);
      (tx as Tx).rollback();
    });
  } catch (error) {
    if (!(error instanceof TransactionRollbackError)) throw error;
  } finally {
    routeState.transaction = null;
  }
};

beforeEach(() => {
  vi.clearAllMocks();
  routeState.transaction = null;
  routeState.actorUserId = null;
  routeState.actorRole = "candidate";
  routeState.expectedUserIdOverride = undefined;
  routeState.getDbCalls = 0;
  routeState.windowCounts.clear();
});

const freshPart = (): string => randomUUID().slice(0, 8);

// Planted directly: the account seed.
const seedUser = async (tx: Database, label: string): Promise<{ id: string }> => {
  const suffix = freshPart();
  const now = new Date();
  const [row] = await tx
    .insert(schema.users)
    .values({
      name: `Nama ${label} ${suffix}`,
      email: `${label}_${suffix}@example.test`,
      username: `${label}_${suffix}`,
      role: "candidate",
      emailVerified: now,
      candidateVerifiedAt: now,
    })
    .returning({ id: schema.users.id });
  if (!row) throw new Error("No user row");
  return { id: row.id };
};

const stagePoster = async (tx: Database, label = "pengunggah"): Promise<{ id: string }> => {
  const poster = await seedUser(tx, label);
  routeState.actorUserId = poster.id;
  routeState.actorRole = "candidate";
  return poster;
};

const rowOf = async (tx: Database, competitionId: string) => {
  const [row] = await tx
    .select()
    .from(schema.competitions)
    .where(eq(schema.competitions.id, competitionId));
  if (!row) throw new Error("No competition row");
  return row;
};

type ReplyBody = {
  repost: { id: string };
  error: {
    code: string;
    message: string;
    details: { fields: string[] };
  };
};

type Reply = { status: number; body: ReplyBody };

const reply = async (response: Response): Promise<Reply> => ({
  status: response.status,
  body: (await response.json()) as ReplyBody,
});

const expectedUserHeaderValue = (): string | null => {
  if (routeState.expectedUserIdOverride !== undefined) return routeState.expectedUserIdOverride;
  return routeState.actorUserId;
};

const jsonRequest = (method: string, body?: unknown): Request => {
  const expectedUserId = expectedUserHeaderValue();
  return new Request("http://localhost/api/v1/reposts", {
    method,
    headers: {
      "content-type": "application/json",
      ...(expectedUserId === null ? {} : { "x-expected-user-id": expectedUserId }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(asSentByRepostForm(body)) }),
  });
};

const paramsOf = (competitionId: string) => ({ params: Promise.resolve({ competitionId }) });

const postDraft = async (body: unknown = {}): Promise<Reply> =>
  reply(await createRoute(jsonRequest("POST", body)));

const patchRepost = async (competitionId: string, body: unknown): Promise<Reply> =>
  reply(await patchRoute(jsonRequest("PATCH", body), paramsOf(competitionId)));

const publishRepost = async (competitionId: string): Promise<Reply> =>
  reply(await publishRoute(jsonRequest("POST"), paramsOf(competitionId)));

const futureDate = (days: number): string =>
  new Date(Date.now() + days * DAY_MS).toISOString().slice(0, 10);

const yesterdayInWib = (): string =>
  new Date(Date.now() + WIB_OFFSET_MS - DAY_MS).toISOString().slice(0, 10);

type Body = Record<string, unknown>;

const signUpAndPlace = (): Body => ({
  registrationUrl: `https://lomba.example/daftar/${freshPart()}`,
  location: "online",
});

const cabangA = (): Body => ({
  title: "Cabang Olimpiade",
  registrationEnd: { date: futureDate(10), time: null },
  audience: ["sma_smk"],
  mode: "individual",
  feeState: "free",
  topics: ["olympiad"],
  ...signUpAndPlace(),
});

const cabangB = (): Body => ({
  title: "Cabang Rencana Bisnis",
  registrationEnd: { date: futureDate(20), time: null },
  audience: ["mahasiswa"],
  mode: "team",
  minTeamSize: 2,
  maxTeamSize: 4,
  feeState: "stated",
  feeBasis: "per_team",
  feeWaves: [
    { amount: 50000, endsOn: yesterdayInWib() },
    { amount: 75000, endsOn: null },
  ],
  topics: ["business"],
  ...signUpAndPlace(),
});

const lombaFields = (): Body => ({
  title: BASE_TITLE,
  organizerDisplayName: "Himpunan Uji",
  organizerWebsiteUrl: "https://himpunan.example",
  sourcePlatform: "instagram",
  sourceAccount: "@himpunanuji",
  originalPostUrl: `https://instagram.com/p/${freshPart()}`,
  contacts: [{ name: "Panitia Uji", phone: "081234567890", roleLabel: "Ketua" }],
  categories: [cabangA(), cabangB()],
});

describe.skipIf(skipWithoutDatabase)("the publish of an incomplete draft (real database)", () => {
  it("an incomplete publish through the poster's real routes names each missing field and keeps the draft", async () => {
    await inRollback(async (tx) => {
      await stagePoster(tx);
      const created = await postDraft(lombaFields());
      expect(created.status).toBe(201);
      const competitionId = created.body.repost.id;
      const blanked = await patchRepost(competitionId, {
        sourceAccount: null,
        categories: [{ ...cabangA(), title: "" }, cabangB()],
      });
      expect(blanked.status).toBe(200);

      const refused = await publishRepost(competitionId);

      expect(refused.status).toBe(400);
      expect(refused.body.error.code).toBe("repost_publish_incomplete");
      expect(refused.body.error.message).toBe("Lengkapi isian yang wajib diisi.");
      expect(refused.body.error.details.fields).toEqual(["categories.0.title"]);
      expect((await rowOf(tx, competitionId)).status).toBe("draft");
    });
  });
});
