// @vitest-environment node

// What the listing answers say about the later dates of a repost, against stored rows and through
// the real reads. Each repost is written by the create and publish routes and its days are then
// planted. The day the database calls today is fixed per read. Every test runs in a transaction
// that is rolled back.

import { randomUUID } from "node:crypto";
import { TransactionRollbackError, asc, eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/server/db/schema";
import type { Database } from "@/server/db/client";
import { assertSessionRole, type AuthenticatedSession } from "@/server/auth/access-core";
import type { AppRole } from "@/lib/access/roles";
import { deriveCompetitionPhaseByCabang } from "@/lib/competitions/competition-phase";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";
import { asSentByRepostForm, plantUnmovedRepost } from "@/server/testing/repost-cabang-seed";
import { wibInstant } from "@/server/reposts/repost-wib";

const routeState = vi.hoisted(() => ({
  transaction: null as Database | null,
  actorUserId: null as string | null,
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

vi.mock("@/server/storage/r2.client", () => ({
  isR2Available: () => true,
  generatePresignedPutUrl: async (fileKey: string) => `https://r2.test/${fileKey}?signed=1`,
  generatePresignedGetUrl: async (fileKey: string) => `https://r2.test/get/${fileKey}?signed=1`,
  headObject: async () => null,
  deleteObject: async () => undefined,
}));

vi.mock("@/server/db/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/db/client")>();
  return { ...actual, getDb: () => routeState.transaction ?? actual.getDb() };
});

// The bound per address counts in Redis, which this file does not test.
vi.mock("@/server/auth/rate-limit-response", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/auth/rate-limit-response")>()),
  checkClientIpBound: async () => ({ allowed: true }),
}));

vi.mock("@/server/auth/session", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/auth/session")>()),
  requireSessionRole: async (allowedRoles: readonly AppRole[]) => {
    if (!routeState.actorUserId) throw new Error("a route ran with no session staged");
    const session = {
      user: {
        id: routeState.actorUserId,
        role: "platform_ops",
        verifiedRoles: [],
        mfaStatus: "satisfied",
      },
    } as unknown as AuthenticatedSession;
    return assertSessionRole(session, allowedRoles);
  },
}));

import { GET as listRoute } from "@/app/api/v1/competitions/route";
import { POST as createRoute } from "@/app/api/platform-ops/reposts/route";
import { POST as publishRoute } from "@/app/api/platform-ops/reposts/[competitionId]/publish/route";
import { listPublicCompetitions } from "@/server/competitions/competition-public-service";
import { searchOpenCompetitions } from "@/server/open-api/open-competitions";

const DAY_MS = 24 * 60 * 60 * 1000;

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
});

// ── The fixed days ───────────────────────────────────────────────────────────────────────────

/** A day of March 2031, the month every planted date of this file stands in. */
const march = (day: number): string => `2031-03-${String(day).padStart(2, "0")}`;

const noonOf = (day: number): Date => wibInstant(march(day), "12:00");
const startOf = (day: number): Date => wibInstant(march(day), "00:00");
const endOf = (day: number): Date => wibInstant(march(day), "23:59");

// An unqualified now() in a read resolves to the first schema of the search path that holds one, so
// this fixes the day the database calls today until the transaction ends.
const fixToday = async (tx: Database, day: number): Promise<void> => {
  const instant = noonOf(day).toISOString();
  await tx.execute(sql`create schema if not exists test_clock`);
  await tx.execute(
    sql.raw(
      `create or replace function test_clock.now() returns timestamptz language sql stable as $$ select '${instant}'::timestamptz $$`,
    ),
  );
  await tx.execute(sql`set local search_path = test_clock, pg_catalog, public`);
};

// ── A published repost ───────────────────────────────────────────────────────────────────────

const freshPart = (): string => randomUUID().slice(0, 8);

// Planted directly: no sign-up path creates a platform_ops account here.
const stageStaff = async (tx: Database): Promise<void> => {
  const suffix = freshPart();
  const [row] = await tx
    .insert(schema.users)
    .values({
      email: `ops_listing_${suffix}@example.com`,
      username: `ops_listing_${suffix}`,
      role: "platform_ops",
      candidateVerifiedAt: new Date(),
    })
    .returning({ id: schema.users.id });
  if (!row) throw new Error("No user row");
  routeState.actorUserId = row.id;
};

const houseSlugOf = async (tx: Database): Promise<string> => {
  const [row] = await tx
    .select({ slug: schema.institutions.slug })
    .from(schema.institutions)
    .where(eq(schema.institutions.isHouseWorkspace, true));
  if (!row) throw new Error("No house workspace row");
  return row.slug;
};

const jsonRequest = (body?: unknown): Request =>
  new Request("http://localhost/api/platform-ops/reposts", {
    method: "POST",
    headers: { "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(asSentByRepostForm(body)) }),
  });

const futureDate = (days: number): string =>
  new Date(Date.now() + days * DAY_MS).toISOString().slice(0, 10);

const repostBody = () => ({
  guidebooks: [],
  title: "Lomba Uji Tanggal",
  organizerDisplayName: "Himpunan Uji",
  sourcePlatform: "instagram",
  sourceAccount: "@himpunanuji",
  originalPostUrl: `https://instagram.com/p/${freshPart()}`,
  categories: [
    {
      title: "Cabang Uji",
      registrationUrl: `https://lomba.example/daftar/${freshPart()}`,
      location: "online",
      registrationEnd: { date: futureDate(20), time: null },
      audience: ["mahasiswa"],
      mode: "individual",
      feeState: "stated",
      feeWaves: [{ amount: 50000, endsOn: null }],
      topics: ["business"],
    },
  ],
});

const publishRepost = async (): Promise<string> => {
  const created = await createRoute(jsonRequest(repostBody()));
  expect(created.status).toBe(201);
  const { repost } = (await created.json()) as { repost: { id: string } };
  const params = { params: Promise.resolve({ competitionId: repost.id }) };
  const published = await publishRoute(jsonRequest(), params);
  expect(published.status).toBe(200);
  return repost.id;
};

type CabangDays = { close: number; result?: number; submission?: number };

const plantCabangDays = async (
  tx: Database,
  competitionId: string,
  days: CabangDays,
): Promise<void> => {
  const [category] = await tx
    .select({ id: schema.competitionCategories.id })
    .from(schema.competitionCategories)
    .where(eq(schema.competitionCategories.competitionId, competitionId))
    .orderBy(asc(schema.competitionCategories.position));
  await tx
    .update(schema.competitionCategories)
    .set({
      registrationStartAt: startOf(1),
      registrationEndAt: endOf(days.close),
      registrationEndHasTime: false,
      resultAnnouncementAt: days.result === undefined ? null : startOf(days.result),
      submissionDeadlineAt: days.submission === undefined ? null : endOf(days.submission),
      submissionDeadlineHasTime: days.submission === undefined ? null : false,
    })
    .where(eq(schema.competitionCategories.id, category!.id));
};

// ── The answers ──────────────────────────────────────────────────────────────────────────────

// The list item is also the whole of what a card of the listing is given.
const listingAnswersOf = async (tx: Database, competitionId: string) => {
  const institutionSlug = await houseSlugOf(tx);
  const filters = { institutionSlug, limit: 50, status: "all" as const };
  const listing = await listPublicCompetitions(filters, tx);
  const item = listing.data.find((listed) => listed.id === competitionId);
  if (!item) throw new Error("The repost is not listed");

  const query = `institutionSlug=${institutionSlug}&status=all&limit=50`;
  const reply = await listRoute(new Request(`http://localhost/api/v1/competitions?${query}`));
  expect(reply.status).toBe(200);
  const open = await searchOpenCompetitions(filters);
  const texts = [JSON.stringify(item), await reply.text(), JSON.stringify(open)];
  return { item, texts };
};

const describeDb = describe.skipIf(skipWithoutDatabase);

const BEFORE_AND_AFTER = [
  { when: "before its last day", today: 15, over: false },
  { when: "after its last day", today: 28, over: true },
];

describeDb("the listing answers of a repost hold no day of its deadline or its result", () => {
  it.each(BEFORE_AND_AFTER)("values on the cabang, $when", async ({ today, over }) => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const competitionId = await publishRepost();
      await plantCabangDays(tx, competitionId, { close: 10, result: 20, submission: 25 });
      await fixToday(tx, today);

      const { item, texts } = await listingAnswersOf(tx, competitionId);

      for (const text of texts) {
        // The result is stored as the start of its day in WIB, the day before in UTC.
        for (const day of [march(19), march(20), march(25)]) {
          expect(text).not.toContain(day);
        }
      }
      expect(item.resultAnnouncementAt).toBeNull();
      expect(item.cabangDates?.map((dates) => dates.isAfterLastKnownDay)).toEqual([over]);
      const phase = deriveCompetitionPhaseByCabang(item, noonOf(today));
      expect(phase === "finished").toBe(over);
    });
  });

  it.each(BEFORE_AND_AFTER)("values on the repost row, $when", async ({ today, over }) => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const competitionId = await publishRepost();
      await plantUnmovedRepost(tx, competitionId, {
        registrationStartDate: march(1),
        resultAnnouncementDate: march(20),
        location: "online",
      });
      await fixToday(tx, today);

      const { item, texts } = await listingAnswersOf(tx, competitionId);

      for (const text of texts) {
        for (const day of [march(19), march(20)]) {
          expect(text).not.toContain(day);
        }
      }
      expect(item.resultAnnouncementAt).toBeNull();
      expect(item.cabangDates?.map((dates) => dates.isAfterLastKnownDay)).toEqual([over]);
    });
  });
});

describeDb("a cabang of a repost that is not after a last known day", () => {
  it.each([
    { name: "the last known day lies before its close", days: { close: 28, result: 20 } },
    { name: "no day is known", days: { close: 10 } },
  ])("$name", async ({ days }) => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const competitionId = await publishRepost();
      await plantCabangDays(tx, competitionId, days);
      await fixToday(tx, 29);

      const { item } = await listingAnswersOf(tx, competitionId);

      expect(item.cabangDates?.map((dates) => dates.isAfterLastKnownDay)).toEqual([false]);
    });
  });
});
