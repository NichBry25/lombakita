// @vitest-environment node

// The SQL fragments the public reads of a repost answer from, against real rows. Every repost is
// written through the staff routes, so the rows under test are the rows production writes. The
// hosted lomba is a draft, because a fragment asks for no status. Every test runs in a transaction
// that is rolled back.

import { randomUUID } from "node:crypto";
import { TransactionRollbackError, eq, sql, type DriverValueDecoder, type SQL } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/server/db/schema";
import type { Database } from "@/server/db/client";
import { assertSessionRole, type AuthenticatedSession } from "@/server/auth/access-core";
import type { AppRole } from "@/lib/access/roles";
import type { CabangPhaseDates } from "@/lib/competitions/competition-phase";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";
import {
  asSentByRepostForm,
  plantUnmovedRepost,
  type UnmovedCabangAmounts,
  type UnmovedRepostValues,
} from "@/server/testing/repost-cabang-seed";

const routeState = vi.hoisted(() => ({
  transaction: null as Database | null,
  actorUserId: null as string | null,
  actorRole: "platform_ops" as string,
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
        role: routeState.actorRole,
        verifiedRoles: [],
        mfaStatus: "satisfied",
      },
    } as unknown as AuthenticatedSession;
    return assertSessionRole(session, allowedRoles);
  },
}));

import { POST as createRoute } from "@/app/api/platform-ops/reposts/route";
import { PATCH as patchRoute } from "@/app/api/platform-ops/reposts/[competitionId]/route";
import { POST as publishRoute } from "@/app/api/platform-ops/reposts/[competitionId]/publish/route";
import {
  createCompetitionDraft,
  updateCompetitionDraft,
} from "@/server/competitions/competition-service";
import {
  cabangPhaseDatesSql,
  cardPrizeAmountsSql,
  cardPrizeRowsSql,
  publicEventEndSql,
  publicEventStartSql,
  publicLocationCitySql,
  publicLocationSql,
  publicRegistrationStartSql,
  publicResultAnnouncementSql,
  publicSearchDescriptionSql,
  repostLastKnownDayColumnSql,
} from "@/server/reposts/repost-public-sql";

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
  routeState.actorRole = "platform_ops";
});

const freshPart = (): string => randomUUID().slice(0, 8);

// ── Planted rows ─────────────────────────────────────────────────────────────────────────────

// Planted directly: no sign-up path creates these accounts here.
const seedUser = async (tx: Database, label: string, role: AppRole): Promise<string> => {
  const suffix = freshPart();
  const [row] = await tx
    .insert(schema.users)
    .values({
      email: `${label}_${suffix}@example.test`,
      username: `${label}_${suffix}`,
      role,
      emailVerified: new Date(),
      candidateVerifiedAt: new Date(),
      ...(role === "recruiter"
        ? { recruiterVerifiedAt: new Date(), recruiterVerificationTier: "elevated" as const }
        : {}),
    })
    .returning({ id: schema.users.id });
  if (!row) throw new Error("No user row");
  return row.id;
};

const stageStaff = async (tx: Database): Promise<void> => {
  routeState.actorUserId = await seedUser(tx, "ops_fragments", "platform_ops");
  routeState.actorRole = "platform_ops";
};

// ── Calls through the real handlers ──────────────────────────────────────────────────────────

const jsonRequest = (method: string, body?: unknown): Request =>
  new Request("http://localhost/api/platform-ops/reposts", {
    method,
    headers: { "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(asSentByRepostForm(body)) }),
  });

const paramsOf = (competitionId: string) => ({ params: Promise.resolve({ competitionId }) });

type ReplyBody = { repost: { id: string } };

const replyOf = async (response: Response): Promise<{ status: number; body: ReplyBody }> => ({
  status: response.status,
  body: (await response.json()) as ReplyBody,
});

const postDraft = async (body: unknown) => replyOf(await createRoute(jsonRequest("POST", body)));

const patchRepost = async (competitionId: string, body: unknown) =>
  replyOf(await patchRoute(jsonRequest("PATCH", body), paramsOf(competitionId)));

const publishRepost = async (competitionId: string) =>
  replyOf(await publishRoute(jsonRequest("POST"), paramsOf(competitionId)));

// ── The Lomba under test ─────────────────────────────────────────────────────────────────────

const futureDate = (days: number): string =>
  new Date(Date.now() + days * DAY_MS).toISOString().slice(0, 10);

const wibMidnight = (date: string): Date => new Date(`${date}T00:00:00+07:00`);
const wibLastMinute = (date: string): Date => new Date(`${date}T23:59:00+07:00`);

type Body = Record<string, unknown>;

const cabang = (title: string, closeDays: number, overrides: Body = {}): Body => ({
  title,
  registrationEnd: { date: futureDate(closeDays), time: null },
  audience: ["umum"],
  mode: "individual",
  feeState: "free",
  topics: ["design"],
  ...overrides,
});

const unmovedCabang = (): Body[] => [
  cabang("Cabang Pertama", 10),
  cabang("Cabang Kedua", 20, { description: "Uraian cabang kedua." }),
  cabang("Cabang Ketiga", 3),
];

// By position, the amounts the cabang above hold while their repost is unmoved.
const UNMOVED_AMOUNTS: UnmovedCabangAmounts[] = [
  { prizeFirstAmount: null, prizeTotalAmount: null },
  { prizeFirstAmount: 1_000_000, prizeTotalAmount: 3_000_000 },
];

const lombaFields = (overrides: Body = {}): Body => ({
  title: "Lomba Uji Potongan",
  organizerDisplayName: "Himpunan Uji",
  sourcePlatform: "instagram",
  sourceAccount: "@himpunanuji",
  originalPostUrl: `https://instagram.com/p/${freshPart()}`,
  ...overrides,
});

const unmovedValues = (): UnmovedRepostValues => ({
  description: "Keterangan umum lomba uji.",
  registrationUrl: `https://lomba.example/daftar/${freshPart()}`,
  guidebookUrl: `https://panduan.example/${freshPart()}`,
  registrationStartDate: futureDate(-2),
  eventStartDate: futureDate(30),
  eventEndDate: futureDate(32),
  awardingDate: futureDate(41),
  location: "offline",
  locationCity: "Bandung",
});

const ownValues = (overrides: Body): Body => ({
  registrationUrl: `https://lomba.example/daftar/${freshPart()}`,
  location: "offline",
  ...overrides,
});

const posterCabang = (overrides: Body = {}): Body =>
  cabang(
    "Cabang Poster",
    20,
    ownValues({
      registrationStartDate: futureDate(-1),
      eventStartDate: futureDate(30),
      eventEndDate: futureDate(31),
      resultAnnouncementDate: futureDate(40),
      locationCity: "Bandung",
      description: "Uraian cabang poster.",
      ...overrides,
    }),
  );

const FOUR_PRIZE_ROWS = [
  { title: "Juara 1", description: "Rp 2.000.000" },
  { title: "Juara 2", description: "Rp 1.000.000" },
  { title: "Juara 3", description: "Piala" },
  { title: "Favorit", description: "Kaus" },
];

const debateCabang = (overrides: Body = {}): Body =>
  cabang(
    "Cabang Debat",
    25,
    ownValues({
      registrationStartDate: futureDate(-3),
      eventStartDate: futureDate(28),
      eventEndDate: futureDate(33),
      resultAnnouncementDate: futureDate(39),
      locationCity: "Surabaya",
      prizes: FOUR_PRIZE_ROWS,
      ...overrides,
    }),
  );

// Each of these cabang holds its own link, dates, place and prize rows.
const movedRepostBody = (categories: Body[] = [posterCabang(), debateCabang()]): Body =>
  lombaFields({ categories });

// The staff session is staged by the caller.
const publishLomba = async (body: Body): Promise<string> => {
  const created = await postDraft(body);
  expect(created.status).toBe(201);
  const competitionId = created.body.repost.id;
  const published = await publishRepost(competitionId);
  expect(published.status).toBe(200);
  return competitionId;
};

// A published repost whose link, dates, place and general description stand on its row.
const publishUnmovedLomba = async (
  tx: Database,
  values: UnmovedRepostValues = {},
  categories: Body[] = unmovedCabang(),
  amounts: UnmovedCabangAmounts[] = UNMOVED_AMOUNTS,
): Promise<string> => {
  const linked = categories.map((entry) => ({
    ...entry,
    registrationUrl: `https://lomba.example/daftar/${freshPart()}`,
  }));
  const competitionId = await publishLomba(lombaFields({ categories: linked }));
  await plantUnmovedRepost(tx, competitionId, { ...unmovedValues(), ...values }, amounts);
  return competitionId;
};

const HOSTED_DATES = {
  registrationStartAt: new Date(Date.now() - DAY_MS),
  registrationEndAt: wibMidnight(futureDate(90)),
  eventStartAt: wibMidnight(futureDate(95)),
  eventEndAt: wibMidnight(futureDate(100)),
  resultAnnouncementAt: wibMidnight(futureDate(102)),
};

const HOSTED_DESCRIPTION = "Deskripsi lomba untuk pengujian.";

// Planted directly: a verified institution and its owner. The draft is made by the services.
const createHostedDraft = async (tx: Database): Promise<string> => {
  const suffix = freshPart();
  const ownerId = await seedUser(tx, "owner", "recruiter");
  const [institution] = await tx
    .insert(schema.institutions)
    .values({
      slug: `potongan-inst-${suffix}`,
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
      title: `Olimpiade Uji ${suffix}`,
      description: HOSTED_DESCRIPTION,
      slug: null,
      topics: ["essay"],
      mode: "team",
      minTeamSize: 2,
      maxTeamSize: 3,
      ...HOSTED_DATES,
      allowCancellation: true,
      cancellationCutoffDays: 1,
    },
    tx,
  );
  await updateCompetitionDraft(
    ownerId,
    draft.id,
    { location: "offline", locationCity: "Yogyakarta" },
    tx,
  );
  return draft.id;
};

// ── Reading a fragment ───────────────────────────────────────────────────────────────────────

const decoderOf = <Value>(fragment: SQL<Value>): DriverValueDecoder<Value, unknown> =>
  (fragment as unknown as { decoder: DriverValueDecoder<Value, unknown> }).decoder;

// Reads one fragment in a select that names only competitions, nested in another template, and in a
// select joined to institutions as it is. Both must give one value.
const readBothWays = async <Value>(
  tx: Database,
  fragment: SQL<Value>,
  competitionId: string,
): Promise<Value> => {
  const [alone] = await tx
    .select({ value: sql<Value>`${fragment}`.mapWith(decoderOf(fragment)) })
    .from(schema.competitions)
    .where(eq(schema.competitions.id, competitionId));
  const [joined] = await tx
    .select({ value: fragment })
    .from(schema.competitions)
    .innerJoin(schema.institutions, eq(schema.institutions.id, schema.competitions.institutionId))
    .where(eq(schema.competitions.id, competitionId));
  if (!alone || !joined) throw new Error("No competition row");
  expect(alone.value).toEqual(joined.value);
  return joined.value as Value;
};

const datesOf = async (tx: Database, competitionId: string) => ({
  registrationStart: await readBothWays(tx, publicRegistrationStartSql, competitionId),
  eventStart: await readBothWays(tx, publicEventStartSql, competitionId),
  eventEnd: await readBothWays(tx, publicEventEndSql, competitionId),
  result: await readBothWays(tx, publicResultAnnouncementSql, competitionId),
});

const placeOf = async (tx: Database, competitionId: string) => ({
  location: await readBothWays(tx, publicLocationSql, competitionId),
  city: await readBothWays(tx, publicLocationCitySql, competitionId),
});

const cardPrizesOf = async (tx: Database, competitionId: string) => ({
  rows: await readBothWays(tx, cardPrizeRowsSql, competitionId),
  amounts: await readBothWays(tx, cardPrizeAmountsSql, competitionId),
});

const PHASE_DATE_KEYS = ["isAfterLastKnownDay", "registrationEndAt", "registrationStartAt"];

const instantsOf = (entries: CabangPhaseDates[] | null) => {
  if (!entries) throw new Error("No cabang dates");
  return entries.map((entry) => {
    expect(Object.keys(entry).sort()).toEqual(PHASE_DATE_KEYS);
    return {
      registrationStartAt: new Date(entry.registrationStartAt!),
      registrationEndAt: new Date(entry.registrationEndAt!),
      isAfterLastKnownDay: entry.isAfterLastKnownDay,
    };
  });
};

const describeDb = describe.skipIf(skipWithoutDatabase);

describeDb("the public fragments of a repost, real database", () => {
  it("the dates of an old repost come from its row", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const awardingOnly = await publishUnmovedLomba(tx);
      const withResultDate = await publishUnmovedLomba(tx, {
        resultAnnouncementDate: futureDate(40),
      });

      expect(await datesOf(tx, awardingOnly)).toEqual({
        registrationStart: wibMidnight(futureDate(-2)),
        eventStart: wibMidnight(futureDate(30)),
        eventEnd: wibLastMinute(futureDate(32)),
        result: wibMidnight(futureDate(41)),
      });
      expect((await datesOf(tx, withResultDate)).result).toEqual(wibMidnight(futureDate(40)));
    });
  });

  it("the dates of a moved repost span its cabang", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const competitionId = await publishLomba(movedRepostBody());

      expect(await datesOf(tx, competitionId)).toEqual({
        registrationStart: wibMidnight(futureDate(-3)),
        eventStart: wibMidnight(futureDate(28)),
        eventEnd: wibLastMinute(futureDate(33)),
        result: wibMidnight(futureDate(40)),
      });
    });
  });

  it("the dates of a hosted lomba come from its row", async () => {
    await inRollback(async (tx) => {
      const competitionId = await createHostedDraft(tx);

      const dates = await datesOf(tx, competitionId);

      expect(dates).toEqual({
        registrationStart: HOSTED_DATES.registrationStartAt,
        eventStart: HOSTED_DATES.eventStartAt,
        eventEnd: HOSTED_DATES.eventEndAt,
        result: HOSTED_DATES.resultAnnouncementAt,
      });
      for (const value of Object.values(dates)) expect(value).toBeInstanceOf(Date);
    });
  });

  it("the place is the one every cabang states", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const old = await publishUnmovedLomba(tx);
      const twoCities = await publishLomba(movedRepostBody());
      const oneCity = await publishLomba(
        movedRepostBody([posterCabang(), debateCabang({ locationCity: "Bandung" })]),
      );
      const twoPlaces = await publishLomba(
        movedRepostBody([posterCabang(), debateCabang({ location: "online", locationCity: null })]),
      );
      const onePlaceUnstated = await publishLomba(
        movedRepostBody([posterCabang(), debateCabang({ location: null })]),
      );
      const hosted = await createHostedDraft(tx);
      const noFormat = await publishLomba(
        movedRepostBody([
          posterCabang({ location: null }),
          debateCabang({ location: null, locationCity: "Bandung" }),
        ]),
      );
      const formatsDiffer = await publishLomba(
        movedRepostBody([
          posterCabang(),
          debateCabang({ location: "hybrid", locationCity: "Bandung" }),
        ]),
      );
      const unmovedNoFormat = await publishUnmovedLomba(tx);
      await tx
        .update(schema.competitions)
        .set({ location: null })
        .where(eq(schema.competitions.id, unmovedNoFormat));

      expect(await placeOf(tx, noFormat)).toEqual({ location: null, city: "Bandung" });
      expect(await placeOf(tx, formatsDiffer)).toEqual({ location: null, city: "Bandung" });
      expect(await placeOf(tx, unmovedNoFormat)).toEqual({ location: null, city: "Bandung" });
      expect(await placeOf(tx, old)).toEqual({ location: "offline", city: "Bandung" });
      expect(await placeOf(tx, twoCities)).toEqual({ location: "offline", city: null });
      expect(await placeOf(tx, oneCity)).toEqual({ location: "offline", city: "Bandung" });
      expect(await placeOf(tx, twoPlaces)).toEqual({ location: null, city: null });
      expect(await placeOf(tx, onePlaceUnstated)).toEqual({ location: null, city: null });
      expect(await placeOf(tx, hosted)).toEqual({ location: "offline", city: "Yogyakarta" });
    });
  });

  it("the search text of an old repost holds its general text and the cabang texts", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const withTexts = await publishUnmovedLomba(tx);
      const withoutTexts = await publishUnmovedLomba(
        tx,
        { description: undefined },
        [cabang("Cabang Pertama", 10)],
        [],
      );

      expect(await readBothWays(tx, publicSearchDescriptionSql, withTexts)).toBe(
        "Keterangan umum lomba uji.\nUraian cabang kedua.",
      );
      expect(await readBothWays(tx, publicSearchDescriptionSql, withoutTexts)).toBe("");
    });
  });

  it("the search text of a moved repost leaves the general text of its row out", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const competitionId = await publishUnmovedLomba(tx);
      const moved = await patchRepost(competitionId, {
        categories: [posterCabang(), debateCabang()],
      });
      expect(moved.status).toBe(200);

      const [row] = await tx
        .select({ description: schema.competitions.description })
        .from(schema.competitions)
        .where(eq(schema.competitions.id, competitionId));
      expect(row?.description).toBe("Keterangan umum lomba uji.");
      expect(await readBothWays(tx, publicSearchDescriptionSql, competitionId)).toBe(
        "Uraian cabang poster.",
      );
    });
  });

  it("the search text of a repost drops every word that could spell a way to reach the organiser", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const fullwidthNumber = "\uFF10\uFF18\uFF11\uFF12";
      const arabicIndicNumber = "\u0660\u0668\u0661\u0662";
      const description =
        "Hubungi CP 081234567890 atau bit.ly/lombauji dan @panitiauji untuk pendaftaran.";
      const otherScripts = `Nomor ${fullwidthNumber} ${arabicIndicNumber}  panitia.uji\nWA:panitia "gratis" (baru)!`;
      const competitionId = await publishLomba(
        movedRepostBody([
          posterCabang({ description }),
          debateCabang({ description: otherScripts }),
        ]),
      );

      expect(await readBothWays(tx, publicSearchDescriptionSql, competitionId)).toBe(
        'Hubungi CP atau dan untuk pendaftaran.\nNomor "gratis" (baru)!',
      );
    });
  });

  it("the search text of a repost keeps words with a slash, an ellipsis or square brackets", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const found = "UI/UX SMA/SMK. (SMA/SMK) [GRATIS] [GRATIS], pendaftaran\u2026";
      const linkAndNumber =
        "bit.ly/abc bit[.]ly/abc panitia[at]gmail[dot]com ig:/panitialomba \u0660\u0668\u0661\u0662";
      const competitionId = await publishLomba(
        movedRepostBody([posterCabang({ description: `${found} ${linkAndNumber}` })]),
      );

      expect(await readBothWays(tx, publicSearchDescriptionSql, competitionId)).toBe(found);
    });
  });

  it("the search text of a hosted lomba is its description", async () => {
    await inRollback(async (tx) => {
      const competitionId = await createHostedDraft(tx);

      expect(await readBothWays(tx, publicSearchDescriptionSql, competitionId)).toBe(
        HOSTED_DESCRIPTION,
      );
    });
  });

  it("the cabang dates follow the marker", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const old = await publishUnmovedLomba(tx);
      const moved = await publishLomba(movedRepostBody());
      const hosted = await createHostedDraft(tx);

      const oldEntries = await readBothWays(tx, cabangPhaseDatesSql, old);
      const movedEntries = await readBothWays(tx, cabangPhaseDatesSql, moved);

      const rowDates = {
        registrationStartAt: wibMidnight(futureDate(-2)),
        isAfterLastKnownDay: false,
      };
      expect(instantsOf(oldEntries)).toEqual(
        [10, 20, 3].map((days) => ({
          ...rowDates,
          registrationEndAt: wibLastMinute(futureDate(days)),
        })),
      );
      expect(instantsOf(movedEntries)).toEqual([
        {
          registrationStartAt: wibMidnight(futureDate(-1)),
          registrationEndAt: wibLastMinute(futureDate(20)),
          isAfterLastKnownDay: false,
        },
        {
          registrationStartAt: wibMidnight(futureDate(-3)),
          registrationEndAt: wibLastMinute(futureDate(25)),
          isAfterLastKnownDay: false,
        },
      ]);
      expect(await readBothWays(tx, cabangPhaseDatesSql, hosted)).toBeNull();
      const lastDayOf = (id: string) => readBothWays(tx, repostLastKnownDayColumnSql, id);
      expect(await lastDayOf(old)).toEqual(wibLastMinute(futureDate(41)));
      expect(await lastDayOf(moved)).toEqual(wibLastMinute(futureDate(40)));
      expect(await lastDayOf(hosted)).toBeNull();
    });
  });

  it("the card takes the first three rows of the first cabang that has any", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const old = await publishUnmovedLomba(tx);
      const moved = await publishLomba(movedRepostBody());
      const movedWithoutRows = await publishLomba(
        movedRepostBody([posterCabang(), debateCabang({ prizes: [] })]),
      );
      const hosted = await createHostedDraft(tx);

      expect(await cardPrizesOf(tx, moved)).toEqual({
        rows: FOUR_PRIZE_ROWS.slice(0, 3),
        amounts: null,
      });
      expect(await cardPrizesOf(tx, old)).toEqual({
        rows: null,
        amounts: { prizeFirstAmount: 1_000_000, prizeTotalAmount: 3_000_000 },
      });
      expect(await cardPrizesOf(tx, movedWithoutRows)).toEqual({ rows: null, amounts: null });
      expect(await cardPrizesOf(tx, hosted)).toEqual({ rows: null, amounts: null });
    });
  });
});
