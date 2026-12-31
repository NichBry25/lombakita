// @vitest-environment node

// The price of today, the badge and the signed-out values of a repost, against stored rows and
// through the real reads. Each repost is written by the create and publish routes; the rows under
// test are then planted, so a price list or a date can stand on any day. The day the database calls
// today is fixed per read. Every test runs in a transaction that is rolled back.

import { randomUUID } from "node:crypto";
import { TransactionRollbackError, asc, count, eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/server/db/schema";
import type { Database } from "@/server/db/client";
import { assertSessionRole, type AuthenticatedSession } from "@/server/auth/access-core";
import type { AppRole } from "@/lib/access/roles";
import {
  deriveCompetitionPhase,
  deriveCompetitionPhaseByCabang,
  type CompetitionPhase,
} from "@/lib/competitions/competition-phase";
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

import { POST as createRoute } from "@/app/api/platform-ops/reposts/route";
import { POST as publishRoute } from "@/app/api/platform-ops/reposts/[competitionId]/publish/route";
import { loadCabangWavePriceAt } from "@/server/competitions/cabang-wave-price";
import {
  getPublicCompetitionDetail,
  listPublicCompetitions,
  type PublicListingFilters,
} from "@/server/competitions/competition-public-service";
import { createCompetitionDraft } from "@/server/competitions/competition-service";
import {
  getPublicRepostDetail,
  getPublicRepostTeaser,
  loadPublicCategoryViews,
} from "@/server/reposts/repost-public-read";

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

// ── Planted rows ─────────────────────────────────────────────────────────────────────────────

const freshPart = (): string => randomUUID().slice(0, 8);

// Planted directly: no sign-up path creates a platform_ops account here.
const seedUser = async (tx: Database, label: string, role: AppRole): Promise<string> => {
  const suffix = freshPart();
  const [row] = await tx
    .insert(schema.users)
    .values({
      email: `${label}_${suffix}@example.com`,
      username: `${label}_${suffix}`,
      role,
      candidateVerifiedAt: new Date(),
    })
    .returning({ id: schema.users.id });
  if (!row) throw new Error("No user row");
  return row.id;
};

const stageStaff = async (tx: Database): Promise<void> => {
  routeState.actorUserId = await seedUser(tx, "ops_price", "platform_ops");
};

const houseSlugOf = async (tx: Database): Promise<string> => {
  const [row] = await tx
    .select({ slug: schema.institutions.slug })
    .from(schema.institutions)
    .where(eq(schema.institutions.isHouseWorkspace, true));
  if (!row) throw new Error("No house workspace row");
  return row.slug;
};

const categoryIdsOf = async (tx: Database, competitionId: string): Promise<string[]> => {
  const rows = await tx
    .select({ id: schema.competitionCategories.id })
    .from(schema.competitionCategories)
    .where(eq(schema.competitionCategories.competitionId, competitionId))
    .orderBy(asc(schema.competitionCategories.position));
  return rows.map((row) => row.id);
};

type PriceRow = [amount: number, lastDay: number | null, name: string | null];

const plantPrices = async (tx: Database, categoryId: string, rows: PriceRow[]): Promise<void> => {
  await tx
    .delete(schema.competitionCategoryFeeWaves)
    .where(eq(schema.competitionCategoryFeeWaves.categoryId, categoryId));
  await tx.insert(schema.competitionCategoryFeeWaves).values(
    rows.map(([amount, lastDay, name], position) => ({
      categoryId,
      position,
      amount,
      endsOn: lastDay === null ? null : march(lastDay),
      name,
    })),
  );
};

type CabangDays = {
  close?: number;
  result?: number;
  submission?: number;
  eventStart?: number;
  location?: "online" | "offline";
  locationCity?: string | null;
};

const plantCabang = async (tx: Database, categoryId: string, days: CabangDays): Promise<void> => {
  await tx
    .update(schema.competitionCategories)
    .set({
      registrationStartAt: startOf(1),
      registrationEndAt: endOf(days.close ?? 31),
      registrationEndHasTime: false,
      resultAnnouncementAt: days.result === undefined ? null : startOf(days.result),
      submissionDeadlineAt: days.submission === undefined ? null : endOf(days.submission),
      submissionDeadlineHasTime: days.submission === undefined ? null : false,
      eventStartAt: days.eventStart === undefined ? null : startOf(days.eventStart),
      eventEndAt: null,
      location: days.location ?? "online",
      locationCity: days.locationCity ?? null,
    })
    .where(eq(schema.competitionCategories.id, categoryId));
};

const plantStage = async (
  tx: Database,
  competitionId: string,
  firstDay: number,
  lastDay: number | null,
): Promise<void> => {
  await tx.insert(schema.competitionRounds).values({
    competitionId,
    title: "Babak Penyisihan",
    startsAt: startOf(firstDay),
    endsAt: lastDay === null ? null : startOf(lastDay),
  });
};

// ── Calls through the real handlers ──────────────────────────────────────────────────────────

const jsonRequest = (body?: unknown): Request =>
  new Request("http://localhost/api/platform-ops/reposts", {
    method: "POST",
    headers: { "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(asSentByRepostForm(body)) }),
  });

const futureDate = (days: number): string =>
  new Date(Date.now() + days * DAY_MS).toISOString().slice(0, 10);

const cabangBody = (title: string, feeWaves: unknown[]) => ({
  title,
  registrationUrl: `https://lomba.example/daftar/${freshPart()}`,
  location: "online",
  registrationEnd: { date: futureDate(20), time: null },
  audience: ["mahasiswa"],
  mode: "individual",
  feeState: "stated",
  feeWaves,
  topics: ["business"],
});

const repostBody = (cabang: unknown[]) => ({
  guidebooks: [],
  title: "Lomba Uji Harga",
  organizerDisplayName: "Himpunan Uji",
  sourcePlatform: "instagram",
  sourceAccount: "@himpunanuji",
  originalPostUrl: `https://instagram.com/p/${freshPart()}`,
  categories: cabang,
});

const createRepost = (cabang: unknown[]) => createRoute(jsonRequest(repostBody(cabang)));

type PublishedRepost = { id: string; slug: string; categoryIds: string[] };

const publishRepost = async (tx: Database, cabangCount = 1): Promise<PublishedRepost> => {
  const cabang = Array.from({ length: cabangCount }, (_value, position) =>
    cabangBody(`Cabang ${position + 1}`, [{ amount: 50000, endsOn: null }]),
  );
  const created = await createRepost(cabang);
  expect(created.status).toBe(201);
  const { repost } = (await created.json()) as { repost: { id: string } };
  const params = { params: Promise.resolve({ competitionId: repost.id }) };
  const published = await publishRoute(jsonRequest(), params);
  expect(published.status).toBe(200);

  const [row] = await tx
    .select({ slug: schema.competitions.slug })
    .from(schema.competitions)
    .where(eq(schema.competitions.id, repost.id));
  if (!row) throw new Error("No competition row");
  return { id: repost.id, slug: row.slug, categoryIds: await categoryIdsOf(tx, repost.id) };
};

const listedIdsOf = async (tx: Database, filters: PublicListingFilters): Promise<string[]> => {
  const result = await listPublicCompetitions({ limit: 50, status: "all", ...filters }, tx);
  return result.data.map((item) => item.id);
};

const listedItemOf = async (tx: Database, competitionId: string, institutionSlug: string) => {
  const result = await listPublicCompetitions({ institutionSlug, limit: 50, status: "all" }, tx);
  const item = result.data.find((listed) => listed.id === competitionId);
  if (!item) throw new Error("The competition is not listed");
  return item;
};

const describeDb = describe.skipIf(skipWithoutDatabase);

// ── The price of today ───────────────────────────────────────────────────────────────────────

type PriceCase = {
  name: string;
  rows: PriceRow[];
  day: number;
  price: number;
  inForce: boolean[];
  differ: boolean;
};

const EARLY_AND_NORMAL: PriceRow[] = [
  [50000, 5, "Early Bird"],
  [100000, 20, "Normal"],
];

const PELAJAR_AND_UMUM: PriceRow[] = [
  [75000, 15, "Umum"],
  [25000, 31, "Pelajar"],
];

const UNNAMED_LIST: PriceRow[] = [
  [50000, 5, null],
  [75000, 20, null],
  [100000, null, null],
];

const DATED_BEFORE_UNDATED: PriceRow[] = [
  [50000, 20, "Early Bird"],
  [100000, null, "Normal"],
];

const ALL_DATED_OVER: PriceRow[] = [
  [25000, 5, "Early Bird"],
  [75000, 20, "Reguler"],
  [50000, 20, "Kolektif"],
];

const PRICE_CASES: PriceCase[] = [
  {
    name: "two named prices that both run",
    rows: EARLY_AND_NORMAL,
    day: 1,
    price: 50000,
    inForce: [true, true],
    differ: true,
  },
  {
    name: "a named price on its last day",
    rows: EARLY_AND_NORMAL,
    day: 5,
    price: 50000,
    inForce: [true, true],
    differ: true,
  },
  {
    name: "the day after a named price ended",
    rows: EARLY_AND_NORMAL,
    day: 6,
    price: 100000,
    inForce: [false, true],
    differ: false,
  },
  {
    name: "the last named price after its day, until the close",
    rows: EARLY_AND_NORMAL,
    day: 25,
    price: 100000,
    inForce: [false, true],
    differ: false,
  },
  {
    name: "Pelajar beside Umum while both run",
    rows: PELAJAR_AND_UMUM,
    day: 10,
    price: 25000,
    inForce: [true, true],
    differ: true,
  },
  {
    name: "Pelajar alone once Umum ended",
    rows: PELAJAR_AND_UMUM,
    day: 20,
    price: 25000,
    inForce: [false, true],
    differ: false,
  },
  {
    name: "two named prices with no last day",
    rows: [
      [50000, null, "Reguler"],
      [150000, null, "VIP"],
    ],
    day: 10,
    price: 50000,
    inForce: [true, true],
    differ: true,
  },
  {
    name: "a named free price beside a paid one",
    rows: [
      [0, null, "Pelajar"],
      [50000, null, "Umum"],
    ],
    day: 10,
    price: 0,
    inForce: [true, true],
    differ: true,
  },
  {
    name: "a price with no last day while a dated one runs",
    rows: DATED_BEFORE_UNDATED,
    day: 10,
    price: 50000,
    inForce: [true, false],
    differ: false,
  },
  {
    name: "a price with no last day once no dated one runs",
    rows: DATED_BEFORE_UNDATED,
    day: 25,
    price: 100000,
    inForce: [false, true],
    differ: false,
  },
  {
    name: "an unnamed list in its first period",
    rows: UNNAMED_LIST,
    day: 1,
    price: 50000,
    inForce: [true, false, false],
    differ: false,
  },
  {
    name: "an unnamed list in its second period",
    rows: UNNAMED_LIST,
    day: 10,
    price: 75000,
    inForce: [false, true, false],
    differ: false,
  },
  {
    name: "an unnamed list after its dated rows",
    rows: UNNAMED_LIST,
    day: 25,
    price: 100000,
    inForce: [false, false, true],
    differ: false,
  },
  {
    name: "dated rows that are all over, two of them on the latest day",
    rows: ALL_DATED_OVER,
    day: 25,
    price: 50000,
    inForce: [false, true, true],
    differ: true,
  },
];

describeDb("the price of today of a repost, from stored rows", () => {
  it.each(PRICE_CASES)("$name", async ({ rows, day, price, inForce, differ }) => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const repost = await publishRepost(tx);
      const [categoryId] = repost.categoryIds;
      await plantCabang(tx, categoryId!, {});
      await plantPrices(tx, categoryId!, rows);
      await fixToday(tx, day);

      const detail = await getPublicRepostDetail(repost.id, tx);
      const teaser = await getPublicRepostTeaser(repost.id, tx);
      const listed = await listedItemOf(tx, repost.id, await houseSlugOf(tx));

      const cabang = detail?.categories[0];
      expect(cabang?.todayPrice).toBe(price);
      expect(cabang?.feeWaves.map((wave) => wave.isCurrent)).toEqual(inForce);
      expect(cabang?.feeWaves.map((wave) => wave.name)).toEqual(rows.map(([, , name]) => name));
      expect(cabang?.hasOtherPricesToday).toBe(differ);
      expect(teaser?.categories[0]?.todayPrice).toBe(price);
      expect(teaser?.categories[0]?.hasOtherPricesToday).toBe(differ);
      for (const [, , name] of rows) {
        if (name !== null) expect(JSON.stringify(teaser)).not.toContain(name);
      }
      expect(listed.repostLowestPriceToday).toBe(price);
      expect(listed.repostEveryCabangStatesPrice).toBe(true);
      expect(listed.repostStatedPricesAllEqual).toBe(!differ);

      const atThePrice = { feeMin: String(price), feeMax: String(price) };
      expect(await listedIdsOf(tx, atThePrice)).toContain(repost.id);
      const amountsInForce = rows.filter((_row, index) => inForce[index]).map(([amount]) => amount);
      const aboveEveryPrice = { feeMin: String(Math.max(...amountsInForce) + 25000) };
      expect(await listedIdsOf(tx, aboveEveryPrice)).not.toContain(repost.id);
    });
  });
});

// ── The price filter ─────────────────────────────────────────────────────────────────────────

const TWO_PRICES_IN_FORCE: PriceRow[] = [
  [50000, null, "Pelajar"],
  [100000, null, "Umum"],
];

const A_PRICE_OF_ZERO_IN_FORCE: PriceRow[] = [
  [0, null, "Pelajar"],
  [100000, null, "Umum"],
];

const FILTER_CASES = [
  { rows: TWO_PRICES_IN_FORCE, feeMin: "75000", feeMax: "150000", found: true },
  { rows: TWO_PRICES_IN_FORCE, feeMin: "25000", feeMax: "50000", found: true },
  { rows: TWO_PRICES_IN_FORCE, feeMin: "75000", feeMax: "75000", found: false },
  { rows: TWO_PRICES_IN_FORCE, feeMin: "0", feeMax: "0", found: false },
  { rows: A_PRICE_OF_ZERO_IN_FORCE, feeMin: "0", feeMax: "0", found: true },
  { rows: A_PRICE_OF_ZERO_IN_FORCE, feeMin: "75000", feeMax: "150000", found: true },
];

describeDb("the price filter of the listing and the prices in force of a repost", () => {
  it.each(FILTER_CASES)(
    "from $feeMin to $feeMax finds it: $found",
    async ({ rows, feeMin, feeMax, found }) => {
      await inRollback(async (tx) => {
        await stageStaff(tx);
        const repost = await publishRepost(tx);
        await plantCabang(tx, repost.categoryIds[0]!, {});
        await plantPrices(tx, repost.categoryIds[0]!, rows);
        await fixToday(tx, 15);

        const listed = await listedIdsOf(tx, { feeMin, feeMax });

        expect(listed.includes(repost.id)).toBe(found);
      });
    },
  );
});

// ── The badge ────────────────────────────────────────────────────────────────────────────────

type BadgeCase = {
  name: string;
  cabang: CabangDays;
  stage?: [firstDay: number, lastDay: number | null];
  day: number;
  lastKnownDay: number | null;
  phase: CompetitionPhase;
};

const BADGE_CASES: BadgeCase[] = [
  {
    name: "a result date today",
    cabang: { close: 10, result: 20 },
    day: 20,
    lastKnownDay: 20,
    phase: "registration_closed",
  },
  {
    name: "the day after the result date",
    cabang: { close: 10, result: 20 },
    day: 21,
    lastKnownDay: 20,
    phase: "finished",
  },
  {
    name: "only a submission deadline",
    cabang: { close: 10, submission: 15 },
    day: 25,
    lastKnownDay: null,
    phase: "registration_closed",
  },
  {
    name: "a submission deadline later than the result date",
    cabang: { close: 10, result: 15, submission: 20 },
    day: 18,
    lastKnownDay: 20,
    phase: "registration_closed",
  },
  {
    name: "the day after that submission deadline",
    cabang: { close: 10, result: 15, submission: 20 },
    day: 21,
    lastKnownDay: 20,
    phase: "finished",
  },
  {
    name: "a stage before the close",
    cabang: { close: 10 },
    stage: [5, null],
    day: 25,
    lastKnownDay: 5,
    phase: "registration_closed",
  },
  {
    name: "the last day of a stage after the close",
    cabang: { close: 10 },
    stage: [12, 18],
    day: 18,
    lastKnownDay: 18,
    phase: "registration_closed",
  },
  {
    name: "the day after that stage",
    cabang: { close: 10 },
    stage: [12, 18],
    day: 19,
    lastKnownDay: 18,
    phase: "finished",
  },
  {
    name: "an event that states a first day and no last one",
    cabang: { close: 10, eventStart: 20 },
    day: 21,
    lastKnownDay: 20,
    phase: "finished",
  },
  {
    name: "no known date",
    cabang: { close: 10 },
    day: 25,
    lastKnownDay: null,
    phase: "registration_closed",
  },
];

// The read derives the badge from the clock of the process, so that clock is set for the read alone.
// The database says whether the last known day is over, by the same day.
const detailOn = async (tx: Database, repost: PublishedRepost, day: number) => {
  const institutionSlug = await houseSlugOf(tx);
  await fixToday(tx, day);
  vi.useFakeTimers({ toFake: ["Date"], now: noonOf(day) });
  try {
    const detail = await getPublicCompetitionDetail(institutionSlug, repost.slug, tx);
    if (!detail) throw new Error("No public competition");
    return detail;
  } finally {
    vi.useRealTimers();
  }
};

describeDb("the badge of a repost, from stored rows", () => {
  it.each(BADGE_CASES)("$name", async ({ cabang, stage, day, lastKnownDay, phase }) => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const repost = await publishRepost(tx);
      await plantCabang(tx, repost.categoryIds[0]!, cabang);
      if (stage) await plantStage(tx, repost.id, ...stage);

      const detail = await detailOn(tx, repost, day);

      const expectedDay = lastKnownDay === null ? null : endOf(lastKnownDay);
      expect(detail.lastKnownDayAt).toEqual(expectedDay);
      expect(detail.phase).toBe(phase);
    });
  });

  it("follows the open cabang of two", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const repost = await publishRepost(tx, 2);
      const [over, open] = repost.categoryIds;
      await plantCabang(tx, over!, { close: 5, result: 12 });
      await plantCabang(tx, open!, { close: 30 });

      const detail = await detailOn(tx, repost, 20);

      expect(detail.phase).toBe("registration_open");
    });
  });

  it("reads the dates of the row while the values stand on it", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const repost = await publishRepost(tx);
      await plantUnmovedRepost(tx, repost.id, {
        registrationStartDate: march(1),
        eventStartDate: march(15),
        resultAnnouncementDate: march(20),
        location: "online",
      });

      const detail = await detailOn(tx, repost, 21);

      expect(detail.lastKnownDayAt).toEqual(endOf(20));
    });
  });
});

// ── What a visitor who is not signed in is given ─────────────────────────────────────────────

const PLACE_WITH_NUMBER = "Aula Utama, hubungi 081234567890";
const PLACE_WITH_LINK = "Aula Utama, bit.ly/aulauji";
const PLACE_WITH_SHORT_LINK = "goo.gl/maps/AbCd12";

describeDb("the Tempat a visitor who is not signed in is given", () => {
  it.each([PLACE_WITH_NUMBER, PLACE_WITH_LINK, PLACE_WITH_SHORT_LINK])(
    "a Tempat with a link or a phone number is not in the teaser: %s",
    async (place) => {
      await inRollback(async (tx) => {
        await stageStaff(tx);
        const moved = await publishRepost(tx);
        await plantCabang(tx, moved.categoryIds[0]!, { location: "offline", locationCity: place });
        const unmoved = await publishRepost(tx);
        await plantUnmovedRepost(tx, unmoved.id, { location: "offline", locationCity: place });

        const movedTeaser = await getPublicRepostTeaser(moved.id, tx);
        const unmovedTeaser = await getPublicRepostTeaser(unmoved.id, tx);
        const signedInRead = await getPublicRepostDetail(moved.id, tx);

        expect(movedTeaser?.categories[0]?.locationCity).toBeNull();
        expect(unmovedTeaser?.categories[0]?.locationCity).toBeNull();
        expect(unmovedTeaser?.locationCity).toBeNull();
        expect(signedInRead?.categories[0]?.locationCity).toBe(place);
      });
    },
  );
});

// ── The Tempat on save ───────────────────────────────────────────────────────────────────────

const competitionCountOf = async (tx: Database): Promise<number> => {
  const [row] = await tx.select({ total: count() }).from(schema.competitions);
  return row?.total ?? 0;
};

const offlineCabangAt = (place: string) => ({
  ...cabangBody("Cabang Uji", [{ amount: 50000, endsOn: null }]),
  location: "offline",
  locationCity: place,
});

describeDb("the Tempat on save", () => {
  it.each([
    "goo.gl/maps/AbCd12",
    "rb.gy/abc12",
    "s.id/lomba",
    "msha.ke/panitia",
    "qrco.de/bf1",
    "instagr.am/panitia",
  ])("refuses a place with a short link and writes nothing: %s", async (place) => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const rowsBefore = await competitionCountOf(tx);

      const reply = await createRepost([offlineCabangAt(place)]);

      expect(reply.status).toBe(400);
      expect(await competitionCountOf(tx)).toBe(rowsBefore);
    });
  });

  it.each([
    "Lt.II/Ruang 3",
    "Gd.FT/UGM",
    "Fak.Tek/UGM",
    "Fak.Bio, UGM",
    "Gd.ME lantai 2",
    "Gd. AI Center, UGM",
    "Gd.AI Center",
  ])("stores a place: %s", async (place) => {
    await inRollback(async (tx) => {
      await stageStaff(tx);

      const reply = await createRepost([offlineCabangAt(place)]);

      expect(reply.status).toBe(201);
      const { repost } = (await reply.json()) as { repost: { id: string } };
      const [cabang] = await tx
        .select({ place: schema.competitionCategories.locationCity })
        .from(schema.competitionCategories)
        .where(eq(schema.competitionCategories.competitionId, repost.id));
      expect(cabang?.place).toBe(place);
    });
  });
});

// ── The name of a price on save ──────────────────────────────────────────────────────────────

const feeWaveCountOf = async (tx: Database): Promise<number> => {
  const [row] = await tx.select({ total: count() }).from(schema.competitionCategoryFeeWaves);
  return row?.total ?? 0;
};

describeDb("the name of a price on save", () => {
  it.each(["Kat.SD/MI", "Per tim @peserta"])("stores a price name: %s", async (name) => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const rowsBefore = await feeWaveCountOf(tx);

      const reply = await createRepost([
        cabangBody("Cabang Uji", [{ amount: 50000, endsOn: null, name }]),
      ]);

      expect(reply.status).toBe(201);
      expect(await feeWaveCountOf(tx)).toBe(rowsBefore + 1);
    });
  });

  it.each([
    "Hubungi 081234567890",
    "Daftar di bit.ly/lombauji",
    "bit.ly/lomba",
    "rb.gy/abc12",
    "@peserta_lomba",
  ])("refuses a price name that holds a link or a phone number: %s", async (name) => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const rowsBefore = await feeWaveCountOf(tx);

      const reply = await createRepost([
        cabangBody("Cabang Uji", [{ amount: 50000, endsOn: null, name }]),
      ]);

      expect(reply.status).toBe(400);
      expect(JSON.stringify(await reply.json())).toContain("price_name_holds_contact");
      expect(await feeWaveCountOf(tx)).toBe(rowsBefore);
    });
  });
});

// ── The hosted channel ───────────────────────────────────────────────────────────────────────

// The draft and its cabang are made by the service. Planted directly: a verified institution, its
// owner, the publication and the price list of the cabang.
const publishHostedWithPrices = async (tx: Database, rows: PriceRow[]) => {
  const suffix = freshPart();
  const ownerId = await seedUser(tx, "owner", "recruiter");
  const [institution] = await tx
    .insert(schema.institutions)
    .values({
      slug: `harga-inst-${suffix}`,
      institutionType: "company",
      displayName: `Penyelenggara ${suffix}`,
      verificationStatus: "verified",
    })
    .returning({ id: schema.institutions.id, slug: schema.institutions.slug });
  await tx.insert(schema.institutionMemberships).values({
    institutionId: institution!.id,
    userId: ownerId,
    membershipRole: "institution_owner",
    status: "active",
  });
  const draft = await createCompetitionDraft(
    ownerId,
    {
      institutionSlug: institution!.slug,
      title: `Olimpiade Harga ${suffix}`,
      description: "Deskripsi lomba untuk pengujian.",
      slug: null,
      topics: ["essay"],
      mode: "individual",
      minTeamSize: null,
      maxTeamSize: null,
      registrationStartAt: startOf(1),
      registrationEndAt: endOf(31),
      eventStartAt: null,
      eventEndAt: null,
      resultAnnouncementAt: null,
      allowCancellation: true,
      cancellationCutoffDays: 1,
    },
    tx,
  );
  await tx
    .update(schema.competitions)
    .set({ status: "published", publishedAt: new Date() })
    .where(eq(schema.competitions.id, draft.id));
  const [categoryId] = await categoryIdsOf(tx, draft.id);
  await tx
    .update(schema.competitionCategories)
    .set({ registrationEndAt: endOf(31), registrationEndHasTime: false, feeState: "stated" })
    .where(eq(schema.competitionCategories.id, categoryId!));
  await plantPrices(tx, categoryId!, rows);
  return { id: draft.id, institutionSlug: institution!.slug, categoryId: categoryId! };
};

const HOSTED_LIST: PriceRow[] = [
  [50000, 5, null],
  [75000, 20, null],
  [100000, null, null],
];

// An older save could give the last wave an end date that falls before an earlier wave's.
const HOSTED_OUT_OF_ORDER: PriceRow[] = [
  [50000, 5, null],
  [75000, 4, null],
];

const HOSTED_CASES = [
  { name: "the first period", rows: HOSTED_LIST, day: 1, price: 50000 },
  { name: "the last day of a period", rows: HOSTED_LIST, day: 5, price: 50000 },
  { name: "the second period", rows: HOSTED_LIST, day: 6, price: 75000 },
  { name: "after the dated rows", rows: HOSTED_LIST, day: 25, price: 100000 },
  { name: "a list whose dates do not rise", rows: HOSTED_OUT_OF_ORDER, day: 10, price: 75000 },
];

describeDb("a hosted lomba keeps its price of today and its badge", () => {
  it.each(HOSTED_CASES)("$name", async ({ rows, day, price }) => {
    await inRollback(async (tx) => {
      const hosted = await publishHostedWithPrices(tx, rows);
      await fixToday(tx, day);

      const [cabang] = await loadPublicCategoryViews(tx, hosted.id);
      const charged = await loadCabangWavePriceAt(tx, hosted.id, hosted.categoryId, noonOf(day));
      const listed = await listedItemOf(tx, hosted.id, hosted.institutionSlug);

      expect(cabang?.todayPrice).toBe(price);
      expect(cabang?.feeWaves.filter((wave) => wave.isCurrent)).toHaveLength(1);
      expect(charged).toBe(price);
      expect(listed.repostLowestPriceToday).toBe(price);
      expect(listed.cabangDates).toBeUndefined();
      expect(deriveCompetitionPhaseByCabang(listed, noonOf(day))).toBe(
        deriveCompetitionPhase(listed, noonOf(day)),
      );
    });
  });
});
