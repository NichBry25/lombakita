// @vitest-environment node
//
// Every refusal of a save of the cabang list: its code, status, fields, reason and the server's
// sentence. The reader refusals run through readHostedCategories. The others run through the route
// against a real Postgres, inside a transaction that is always rolled back.

import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { TransactionRollbackError, and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { COMPETITION_FREEZE_REFUSAL_COPY } from "@/lib/competitions/competition-freeze-copy";
import { HOST_CHECK_PENDING_LOCK_MESSAGE } from "@/lib/competitions/host-check-copy";
import {
  CLOSE_WAITS_FOR_TRANSFER_REVIEW_REASON,
  COMPETITION_CHANGED_DURING_EDIT_REASON,
  DRAFT_PRICE_HELD_BY_REGISTRATIONS_REASON,
  MINIMUM_LOWER_BEFORE_CLOSE_REASON,
  PUBLISH_LOCK_REASONS,
} from "@/lib/competitions/publish-locks";
import { PAYMENT_INSTRUCTIONS_MISSING_TEXT } from "@/lib/errors/error-copy";
import type { AuthenticatedSession } from "@/server/auth/access-core";
import { CompetitionError } from "@/server/competitions/competition-core";
import { readHostedCategories } from "@/server/competitions/hosted-cabang-fields";
import type { Database } from "@/server/db/client";
import * as schema from "@/server/db/schema";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";

const client = TEST_DATABASE_URL ? postgres(TEST_DATABASE_URL, { max: 1 }) : null;
const db = client ? drizzle(client, { schema }) : null;

const routeState = vi.hoisted(() => ({
  transaction: null as Database | null,
  actorUserId: null as string | null,
  testRunStarted: false,
}));

vi.mock("@/server/async/enqueue", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/async/enqueue")>();
  const silent = Object.fromEntries(
    Object.keys(actual).map((name) => [name, vi.fn(async () => ({}))]),
  );
  return { ...actual, ...silent };
});

vi.mock("@/server/competitions/cabang-edit-notice-batch", () => ({
  recordCabangEditNotices: vi.fn(async () => undefined),
  recordCompetitionWideEditNotices: vi.fn(async () => undefined),
}));

vi.mock("@/server/db/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/db/client")>();
  return {
    ...actual,
    getDb: () => {
      if (routeState.transaction) return routeState.transaction;
      if (!routeState.testRunStarted) return actual.getDb();
      throw new Error("a route read the database outside a test");
    },
  };
});

vi.mock("@/server/auth/session", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/auth/session")>()),
  requireAuthenticatedSession: async () => {
    if (!routeState.actorUserId) throw new Error("a route ran with no session staged");
    return {
      user: { id: routeState.actorUserId, role: "recruiter" },
    } as unknown as AuthenticatedSession;
  },
}));

import { PUT as putCategoriesRoute } from "@/app/api/v1/competitions/[competitionId]/categories/route";
import { replaceCompetitionContactsForEditor } from "@/server/competitions/competition-contacts-service";
import { setCompetitionEligibilityForEditor } from "@/server/competitions/competition-eligibility-service";
import {
  createCompetitionDraft,
  transitionCompetitionStatus,
  updateCompetitionDraft,
} from "@/server/competitions/competition-service";
import { getHostedCategoriesForEditor } from "@/server/competitions/hosted-cabang-service";

beforeAll(() => {
  routeState.testRunStarted = true;
});

afterAll(async () => {
  await client?.end();
});

// ── What a refusal holds ─────────────────────────────────────────────────────────────────────

type Refusal = {
  code: string;
  status: number;
  message: string;
  fields?: string[];
  reason?: string;
  limit?: number;
};

const invalid = (field: string, message: string, reason?: string, limit?: number): Refusal => ({
  code: "competition_invalid_value",
  status: 400,
  message,
  fields: [field],
  ...(reason === undefined ? {} : { reason }),
  ...(limit === undefined ? {} : { limit }),
});

// ── The reader ───────────────────────────────────────────────────────────────────────────────

const rawCabang = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
  title: "Biologi",
  registrationEnd: { date: "2027-02-15", time: null },
  submissionDeadline: { date: "2027-03-01", time: null },
  audience: ["umum"],
  mode: "individual",
  feeState: "free",
  topics: ["essay"],
  resultAnnouncement: { date: "2027-03-10", time: null },
  ...overrides,
});

const paidCabang = (...feeWaves: unknown[]) => rawCabang({ feeState: "stated", feeWaves });

const teamCabang = (minTeamSize: number, maxTeamSize: number) =>
  rawCabang({ mode: "team", minTeamSize, maxTeamSize });

const linkedCabang = (...groupLinks: unknown[]) => rawCabang({ groupLinks });

const URL_A = "https://chat.example.test/a";
const wave = (amount: unknown, endsOn: unknown = null) => ({ amount, endsOn });

const READER_REFUSALS: Array<[string, unknown, Refusal]> = [
  [
    "no cabang",
    [],
    invalid("categories", "Lomba harus punya minimal satu cabang.", "branches_missing"),
  ],
  [
    "too many cabang",
    Array.from({ length: 21 }, () => rawCabang()),
    invalid("categories", "Maksimal 20 cabang lomba.", "too_many_branches", 20),
  ],
  [
    "a free fee period",
    [paidCabang(wave(0, "2027-02-01"), wave(75_000))],
    invalid(
      "categories.0.feeWaves.0.amount",
      "Harga setiap gelombang harus lebih dari Rp0.",
      "free_wave_price",
    ),
  ],
  [
    "a fee period that ends on the close date",
    [paidCabang(wave(50_000, "2027-02-15"), wave(75_000))],
    invalid(
      "categories.0.feeWaves.0.endsOn",
      "Tanggal akhir gelombang harus sebelum tanggal penutupan pendaftaran cabang.",
      "wave_end_not_before_close",
    ),
  ],
  [
    "a fee period that ends after the close date",
    [paidCabang(wave(50_000, "2027-02-16"), wave(75_000))],
    invalid(
      "categories.0.feeWaves.0.endsOn",
      "Tanggal akhir gelombang tidak boleh setelah penutupan pendaftaran.",
      "wave_end_after_close",
    ),
  ],
  [
    "a team of one",
    [teamCabang(1, 3)],
    invalid(
      "categories.0.minTeamSize",
      "team mode requires minTeamSize >= 2",
      "team_size_below_minimum",
      2,
    ),
  ],
  [
    "a link with no address",
    [linkedCabang({ url: "" })],
    invalid("categories.0.groupLinks.0.url", "Isi alamat tautan grup.", "group_link_missing"),
  ],
  [
    "a link with another scheme",
    [linkedCabang({ url: "ftp://chat.example.test" })],
    invalid(
      "categories.0.groupLinks.0.url",
      "Tautan grup harus diawali http:// atau https://.",
      "not_a_web_link",
    ),
  ],
  [
    "a link with a direction mark",
    [linkedCabang({ url: "https://chat.example.test/\u202Ea" })],
    invalid(
      "categories.0.groupLinks.0.url",
      "Tautan grup memuat karakter tersembunyi. Ketik ulang tautannya.",
      "group_link_hidden_characters",
    ),
  ],
  [
    "a link note of two lines",
    [linkedCabang({ url: URL_A, description: "satu\ndua" })],
    invalid(
      "categories.0.groupLinks.0.description",
      "Keterangan tautan grup harus satu baris.",
      "group_link_note_not_one_line",
    ),
  ],
  [
    "a link note with a direction mark",
    [linkedCabang({ url: URL_A, description: "satu\u202Edua" })],
    invalid(
      "categories.0.groupLinks.0.description",
      "Keterangan tautan grup memuat karakter tersembunyi. Ketik ulang keterangannya.",
      "group_link_note_hidden_characters",
    ),
  ],
  [
    "too many links",
    [linkedCabang(...["a", "b", "c", "d", "e", "f"].map((path) => ({ url: `${URL_A}${path}` })))],
    invalid(
      "categories.0.groupLinks",
      "Maksimal 5 tautan grup per cabang.",
      "too_many_group_links",
      5,
    ),
  ],
  [
    "a repeated link",
    [linkedCabang({ url: URL_A }, { url: URL_A })],
    invalid(
      "categories.0.groupLinks.1.url",
      "Tautan grup ini sudah ada di cabang ini.",
      "group_link_repeated",
    ),
  ],
  // The reasons the shared reader gives, which a hosted refusal hands on.
  [
    "a description that is too long",
    [rawCabang({ description: "a".repeat(501) })],
    invalid(
      "categories.0.description",
      "Deskripsi cabang maksimal 500 karakter.",
      "over_character_limit",
      500,
    ),
  ],
  [
    "too many topics",
    [
      rawCabang({
        topics: ["hackathon", "scientific_writing", "essay", "debate", "olympiad", "business"],
      }),
    ],
    invalid("categories.0.topics", "Topik maksimal 5.", "too_many_topics", 5),
  ],
  [
    "a prize of zero",
    [rawCabang({ prizeTotalAmount: 0 })],
    invalid(
      "categories.0.prizeTotalAmount",
      "Total hadiah (rupiah) harus lebih dari nol.",
      "not_above_zero",
    ),
  ],
  [
    "a first prize above the total",
    [rawCabang({ prizeTotalAmount: 100_000, prizeFirstAmount: 200_000 })],
    invalid(
      "categories.0.prizeFirstAmount",
      "Hadiah juara 1 (rupiah) tidak boleh melebihi total hadiah.",
      "first_prize_above_total",
    ),
  ],
  [
    "too many fee periods",
    [
      paidCabang(
        wave(10_000, "2027-02-01"),
        wave(20_000, "2027-02-02"),
        wave(30_000, "2027-02-03"),
        wave(40_000, "2027-02-04"),
        wave(50_000, "2027-02-05"),
        wave(60_000),
      ),
    ],
    invalid("categories.0.feeWaves", "Gelombang biaya maksimal 5.", "too_many_fee_waves", 5),
  ],
  [
    "a title that is too long",
    [rawCabang({ title: "a".repeat(201) })],
    invalid(
      "categories.0.title",
      "Nama cabang terlalu panjang. Maksimal 200 karakter.",
      "too_long",
      200,
    ),
  ],
  [
    "a date that is no date",
    [rawCabang({ registrationEnd: { date: "2027-02-30", time: null } })],
    invalid(
      "categories.0.registrationEnd",
      "Pendaftaran ditutup bukan tanggal valid.",
      "not_a_date",
    ),
  ],
  [
    "a clock time that is no time",
    [rawCabang({ registrationEnd: { date: "2027-02-15", time: "25:00" } })],
    invalid(
      "categories.0.registrationEnd",
      "Jam pada Pendaftaran ditutup tidak valid.",
      "not_a_time",
    ),
  ],
  [
    "a team of no one",
    [teamCabang(0, 3)],
    invalid("categories.0.minTeamSize", "Anggota tim minimum minimal 1.", "below_one"),
  ],
  [
    "a team minimum above its maximum",
    [teamCabang(4, 3)],
    invalid(
      "categories.0.minTeamSize",
      "Anggota tim minimum tidak boleh melebihi anggota tim maksimum.",
      "min_members_above_max",
    ),
  ],
  [
    "a paid cabang with no fee period",
    [paidCabang()],
    invalid("categories.0.feeWaves", "Isi minimal satu biaya.", "fee_missing"),
  ],
  [
    "a fee period with no price",
    [paidCabang(wave(null))],
    invalid("categories.0.feeWaves.0.amount", "Biaya (rupiah) wajib diisi.", "fee_amount_missing"),
  ],
  [
    "a price that is no whole number",
    [paidCabang(wave(1.5))],
    invalid(
      "categories.0.feeWaves.0.amount",
      "Biaya (rupiah) harus berupa bilangan bulat yang valid.",
      "not_a_whole_number",
    ),
  ],
  [
    "an earlier fee period with no end date",
    [paidCabang(wave(50_000), wave(75_000))],
    invalid(
      "categories.0.feeWaves.0.endsOn",
      "Hanya gelombang terakhir yang boleh tanpa tanggal akhir.",
      "wave_end_date_missing",
    ),
  ],
  [
    "fee period end dates that do not rise",
    [paidCabang(wave(50_000, "2027-02-02"), wave(60_000, "2027-02-01"), wave(75_000))],
    invalid(
      "categories.0.feeWaves.1.endsOn",
      "Tanggal akhir gelombang harus makin lambat.",
      "wave_end_dates_not_rising",
    ),
  ],
  // Sentences only a request the editor does not send can reach. They carry no reason.
  ["no list", "x", invalid("categories", "Cabang lomba harus berupa daftar.")],
  [
    "an id that is no text",
    [rawCabang({ id: 1 })],
    invalid("categories.0.id", "Cabang tidak ditemukan di lomba ini."),
  ],
  [
    "a fee that is not stated",
    [rawCabang({ feeState: "not_stated" })],
    invalid(
      "categories.0.feeState",
      "Cabang berbayar harus menyebut harganya. Pilih Gratis atau isi gelombang biaya.",
    ),
  ],
  [
    "a last fee period with an end date",
    [paidCabang(wave(50_000, "2027-02-01"))],
    invalid(
      "categories.0.feeWaves.0.endsOn",
      "Gelombang terakhir tidak boleh punya tanggal akhir. Harga terakhir berlaku sampai pendaftaran cabang ditutup.",
    ),
  ],
  [
    "a link that is no object",
    [linkedCabang("x")],
    invalid("categories.0.groupLinks.0.url", "Tautan grup tidak valid."),
  ],
  [
    "links that are no list",
    [rawCabang({ groupLinks: "x" })],
    invalid("categories.0.groupLinks", "Tautan grup harus berupa daftar."),
  ],
];

const refusalOfError = (error: CompetitionError): Refusal => ({
  code: error.code,
  status: error.httpStatus,
  message: error.message,
  fields: error.details?.fields,
  reason: error.details?.reason,
  limit: error.details?.limit,
});

describe("the reader of a hosted cabang list", () => {
  it.each(READER_REFUSALS)("refuses %s", (_name, raw, expected) => {
    let refused: unknown = null;
    try {
      readHostedCategories(raw);
    } catch (error) {
      refused = error;
    }

    expect(refused).toBeInstanceOf(CompetitionError);
    expect(refusalOfError(refused as CompetitionError)).toEqual(expected);
  });
});

const YEAR_SENTENCE = "Periksa tahunnya. Isi tahun antara 2000 dan 2100.";

const yearRefusal = (field: string): Refusal => invalid(field, YEAR_SENTENCE, "implausible_year");

const datedCabang = (year: string) => ({
  registrationEnd: { date: `${year}-02-15`, time: null },
  submissionDeadline: { date: `${year}-03-01`, time: null },
  resultAnnouncement: { date: `${year}-03-10`, time: null },
});

const YEAR_FIELDS: Array<
  [field: string, overridesWithYear: (year: string) => Record<string, unknown>]
> = [
  [
    "categories.0.registrationEnd",
    (year) => ({ registrationEnd: datedCabang(year).registrationEnd }),
  ],
  [
    "categories.0.submissionDeadline",
    (year) => ({ submissionDeadline: datedCabang(year).registrationEnd }),
  ],
  [
    "categories.0.resultAnnouncement",
    (year) => ({ resultAnnouncement: datedCabang(year).registrationEnd }),
  ],
  [
    "categories.0.feeWaves.0.endsOn",
    (year) => ({ feeState: "stated", feeWaves: [wave(50_000, `${year}-02-01`), wave(75_000)] }),
  ],
];

const YEAR_CASES = ["0202", "20266"].flatMap((year) =>
  YEAR_FIELDS.map(([field, overridesWithYear]) => [field, year, overridesWithYear(year)] as const),
);

const expectYearRefusalOfRead = (field: string, overrides: Record<string, unknown>): void => {
  expect(() => readHostedCategories([rawCabang(overrides)])).toThrow(
    expect.objectContaining({
      code: "competition_invalid_value",
      message: YEAR_SENTENCE,
      details: { fields: [field], reason: "implausible_year" },
    }),
  );
};

describe("the year of a date of a hosted cabang", () => {
  it.each(YEAR_CASES)("refuses %s with the year %s by its own key", (field, _year, overrides) => {
    expectYearRefusalOfRead(field, overrides);
  });

  it("answers a close of the year 0202 on the close and not on a fee wave", () => {
    const feeWaves = [wave(50_000, "2027-02-01"), wave(75_000)];
    const { registrationEnd } = datedCabang("0202");

    expectYearRefusalOfRead("categories.0.registrationEnd", {
      registrationEnd,
      feeState: "stated",
      feeWaves,
    });
  });

  it("leaves a close that is no date to the date reader", () => {
    const overrides = { registrationEnd: { date: "besok", time: null } };

    expect(() => readHostedCategories([rawCabang(overrides)])).toThrow(
      expect.objectContaining({
        code: "competition_invalid_value",
        details: expect.objectContaining({
          fields: ["categories.0.registrationEnd"],
          reason: "not_a_date",
        }),
      }),
    );
  });

  it("reads every date of the year 2027", () => {
    const dates = datedCabang("2027");
    const feeWaves = [wave(50_000, "2027-02-01"), wave(75_000)];

    const [read] = readHostedCategories([rawCabang({ ...dates, feeState: "stated", feeWaves })]);

    expect(read).toMatchObject({ ...dates, feeWaves });
  });
});

// ── The save ─────────────────────────────────────────────────────────────────────────────────

const inRollback = async (body: (tx: Database) => Promise<void>): Promise<void> => {
  if (!db) throw new Error("no database");
  try {
    await db.transaction(async (tx) => {
      await body(tx as unknown as Database);
      tx.rollback();
    });
  } catch (error) {
    if (!(error instanceof TransactionRollbackError)) throw error;
  }
};

const DAY_MS = 24 * 60 * 60 * 1000;
const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;
const BASE_DATE = new Date(Date.now() + 90 * DAY_MS + WIB_OFFSET_MS).toISOString().slice(0, 10);

const dateAfter = (days: number): string =>
  new Date(new Date(`${BASE_DATE}T00:00:00Z`).getTime() + days * DAY_MS).toISOString().slice(0, 10);

const wibInstantOf = (days: number, time: string): Date =>
  new Date(`${dateAfter(days)}T${time}:00+07:00`);

type Cabang = Record<string, unknown> & { id: string };

type Fixture = {
  ownerId: string;
  institutionId: string;
  feeRuleId: string | null;
  competitionId: string;
  biologi: Cabang;
  fisika: Cabang;
};

type HostOptions = { verified?: boolean; instructions?: boolean; feeRule?: boolean };

const seedUser = async (tx: Database): Promise<string> => {
  const id = randomUUID();
  const [user] = await tx
    .insert(schema.users)
    .values({
      email: `refusal_${id}@example.test`,
      username: `refusal_${id.replaceAll("-", "").slice(0, 20)}`,
      emailVerified: new Date(),
      role: "recruiter",
      candidateVerifiedAt: new Date(),
      recruiterVerifiedAt: new Date(),
      recruiterVerificationTier: "elevated",
    })
    .returning({ id: schema.users.id });
  return user!.id;
};

const newCabang = (title: string, overrides: Record<string, unknown> = {}) => ({
  title,
  registrationEnd: { date: dateAfter(3), time: null },
  submissionDeadline: { date: dateAfter(6), time: null },
  audience: ["umum"],
  mode: "individual",
  feeState: "free",
  topics: ["essay"],
  description: null,
  minimumParticipantEntries: null,
  resultAnnouncement: { date: dateAfter(10), time: null },
  ...overrides,
});

type Answer = { status: number; body: Record<string, unknown> };

const save = async (
  tx: Database,
  actorUserId: string,
  competitionId: string,
  body: unknown,
  expectedUserId: string = actorUserId,
): Promise<Answer> => {
  routeState.transaction = tx;
  routeState.actorUserId = actorUserId;
  const response = await putCategoriesRoute(
    new Request(`https://lombakita.test/api/v1/competitions/${competitionId}/categories`, {
      method: "PUT",
      headers: { "content-type": "application/json", "X-Expected-User-Id": expectedUserId },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ competitionId }) },
  );
  return { status: response.status, body: (await response.json()) as Record<string, unknown> };
};

// A draft of a free individual cabang and a team cabang of 2 to 4 with a minimum of 3, made through
// the production services.
const seedDraft = async (tx: Database, options: HostOptions = {}): Promise<Fixture> => {
  const { verified = true, instructions = true, feeRule = true } = options;
  const ownerId = await seedUser(tx);
  const [institution] = await tx
    .insert(schema.institutions)
    .values({
      slug: `refusal-${randomUUID()}`,
      institutionType: "company",
      displayName: `Refusal ${randomUUID()}`,
      verificationStatus: verified ? "verified" : "pending_verification",
    })
    .returning({ id: schema.institutions.id, slug: schema.institutions.slug });
  await tx.insert(schema.institutionMemberships).values({
    institutionId: institution!.id,
    userId: ownerId,
    membershipRole: "institution_owner",
    status: "active",
  });
  if (instructions) {
    await tx.insert(schema.institutionPaymentInstructions).values({
      institutionId: institution!.id,
      bankName: "Bank Contoh",
      accountNumber: "1234567890",
      accountHolderName: "Panitia Lomba",
    });
  }
  let feeRuleId: string | null = null;
  if (feeRule) {
    const [rule] = await tx
      .insert(schema.financeFeeRules)
      .values({
        institutionId: institution!.id,
        currency: "IDR",
        basisPoints: 250,
        flatAmount: 0,
        effectiveFrom: new Date(Date.now() - 30 * DAY_MS),
      })
      .returning({ id: schema.financeFeeRules.id });
    feeRuleId = rule!.id;
  }
  const draft = await createCompetitionDraft(
    ownerId,
    {
      institutionSlug: institution!.slug,
      title: "Olimpiade Sains Nasional",
      description: "Deskripsi lomba untuk pengujian.",
      slug: null,
      topics: ["essay"],
      mode: "individual",
      registrationStartAt: new Date(Date.now() + DAY_MS),
      registrationEndAt: wibInstantOf(0, "10:00"),
      eventStartAt: wibInstantOf(5, "10:00"),
      eventEndAt: wibInstantOf(7, "10:00"),
      resultAnnouncementAt: wibInstantOf(9, "10:00"),
    },
    tx,
  );
  await updateCompetitionDraft(ownerId, draft.id, { location: "online" }, tx);
  await setCompetitionEligibilityForEditor(ownerId, draft.id, { audience: ["umum"] }, tx);
  await replaceCompetitionContactsForEditor(
    ownerId,
    draft.id,
    { contacts: [{ name: "Panitia Uji", phone: "081234567890", roleLabel: "Panitia" }] },
    tx,
  );
  const stored = await getHostedCategoriesForEditor(ownerId, draft.id, tx);
  const answer = await save(tx, ownerId, draft.id, {
    categories: [
      { ...stored.categories[0], ...newCabang("Biologi") },
      newCabang("Fisika", {
        mode: "team",
        minTeamSize: 2,
        maxTeamSize: 4,
        minimumParticipantEntries: 3,
      }),
    ],
  });
  expect(answer.status).toBe(200);
  const [biologi, fisika] = answer.body.categories as Cabang[];
  return {
    ownerId,
    institutionId: institution!.id,
    feeRuleId,
    competitionId: draft.id,
    biologi: biologi!,
    fisika: fisika!,
  };
};

const seedPublished = async (tx: Database): Promise<Fixture> => {
  const fixture = await seedDraft(tx);
  await transitionCompetitionStatus(fixture.ownerId, fixture.competitionId, "published", tx);
  return fixture;
};

const storeResultDate = async (tx: Database, cabangId: string, date: string): Promise<void> => {
  await tx
    .update(schema.competitionCategories)
    .set({ resultAnnouncementAt: new Date(`${date}T23:59:00+07:00`) })
    .where(eq(schema.competitionCategories.id, cabangId));
};

const setCompetition = async (
  tx: Database,
  competitionId: string,
  values: Partial<typeof schema.competitions.$inferInsert>,
): Promise<void> => {
  await tx.update(schema.competitions).set(values).where(eq(schema.competitions.id, competitionId));
};

const plantRegistration = async (
  tx: Database,
  fixture: Fixture,
): Promise<{ registrationId: string; studentId: string }> => {
  const studentId = await seedUser(tx);
  const [registration] = await tx
    .insert(schema.competitionRegistrations)
    .values({
      competitionId: fixture.competitionId,
      categoryId: fixture.fisika.id,
      studentId,
      registrationType: "individual",
      status: "confirmed",
    })
    .returning({ id: schema.competitionRegistrations.id });
  return { registrationId: registration!.id, studentId };
};

const plantPendingProof = async (tx: Database, fixture: Fixture): Promise<void> => {
  const { registrationId, studentId } = await plantRegistration(tx, fixture);
  const [payment] = await tx
    .insert(schema.financePayments)
    .values({
      payerUserId: studentId,
      receivingInstitutionId: fixture.institutionId,
      origin: "manual_transfer",
      subjectType: "competition_registration",
      competitionRegistrationId: registrationId,
      currency: "IDR",
      grossAmount: 50_000,
      feeRuleId: fixture.feeRuleId!,
      feeBasisPoints: 250,
      feeFlatAmount: 0,
      platformFeeAmount: 0,
      institutionNetAmount: 50_000,
      dueAt: new Date(Date.now() + 3 * DAY_MS),
    })
    .returning({ id: schema.financePayments.id });
  await tx.insert(schema.financeManualPaymentProofs).values({
    paymentId: payment!.id,
    competitionId: fixture.competitionId,
    submittedByUserId: studentId,
    status: "pending_review",
    r2Key: `payment-proofs/${fixture.competitionId}/${payment!.id}/bukti.jpg`,
    originalFileName: "bukti.jpg",
    fileSizeBytes: 2048,
    contentType: "image/jpeg",
  });
};

// A save that keeps both cabang and changes the second one.
const changingFisika = (fixture: Fixture, change: Record<string, unknown>) => ({
  categories: [fixture.biologi, { ...fixture.fisika, ...change }],
});

const PAID = { feeState: "stated", feeWaves: [{ amount: 50_000, endsOn: null }] };

// A database on which `write` runs once, before the first statement of the save's own transaction, as
// a change committed while the save waits for the participation lock would.
const withWriteBeforeTheLock = (tx: Database, write: () => Promise<unknown>): Database => {
  let hasWritten = false;
  const writingFirst = (inner: Database): Database =>
    new Proxy(inner, {
      get(target, property) {
        const value: unknown = Reflect.get(target, property, target);
        if (typeof value !== "function") return value;
        if (property !== "execute") return value.bind(target);
        return async (...args: unknown[]) => {
          if (!hasWritten) {
            hasWritten = true;
            await write();
          }
          return Reflect.apply(value, target, args);
        };
      },
    });
  return new Proxy(tx, {
    get(target, property) {
      const value: unknown = Reflect.get(target, property, target);
      if (typeof value !== "function") return value;
      if (property !== "transaction") return value.bind(target);
      return (callback: (inner: Database) => Promise<unknown>) =>
        Reflect.apply(value, target, [(inner: Database) => callback(writingFirst(inner))]);
    },
  });
};

const plantRepost = async (tx: Database, institutionId: string): Promise<string> => {
  const [row] = await tx
    .insert(schema.competitions)
    .values({
      institutionId,
      slug: `repost-${randomUUID()}`,
      title: "Lomba Repost",
      status: "draft",
      channel: "manual_repost",
    })
    .returning({ id: schema.competitions.id });
  return row!.id;
};

type SaveCase = {
  name: string;
  host?: HostOptions;
  published?: boolean;
  arrange?: (tx: Database, fixture: Fixture) => Promise<unknown>;
  actor?: (tx: Database, fixture: Fixture) => Promise<string>;
  // The competition the save names, when it is not the seeded one.
  target?: (tx: Database, fixture: Fixture) => Promise<string>;
  expectedUserId?: string;
  // The database the save runs on, when the case changes a row while it runs.
  database?: (tx: Database, fixture: Fixture) => Database;
  body?: (fixture: Fixture) => unknown;
  expected: Refusal;
};

const unchanged = (fixture: Fixture) => ({ categories: [fixture.biologi, fixture.fisika] });

const SAVE_CASES: SaveCase[] = [
  {
    name: "a competition that does not exist",
    target: async () => "00000000-0000-4000-8000-000000000000",
    expected: {
      code: "competition_not_found",
      status: 404,
      message: "Competition not found",
    },
  },
  {
    name: "an account outside the institution",
    actor: (tx) => seedUser(tx),
    expected: {
      code: "forbidden",
      status: 403,
      message: "Institution owner/staff access required",
    },
  },
  {
    name: "a page that holds another account",
    expectedUserId: "00000000-0000-4000-8000-000000000002",
    expected: {
      code: "session_user_mismatch",
      status: 409,
      message: "Session changed since this page was rendered — reload the page and try again",
    },
  },
  {
    name: "a repost",
    target: (tx, { institutionId }) => plantRepost(tx, institutionId),
    expected: {
      code: "competition_not_hosted",
      status: 409,
      message: "This competition is a repost, so the hosted flow does not apply to it",
    },
  },
  {
    name: "a competition archived while the save waits",
    database: (tx, { competitionId }) =>
      withWriteBeforeTheLock(tx, () => setCompetition(tx, competitionId, { status: "archived" })),
    expected: {
      code: "competition_changed_during_edit",
      status: 409,
      message: COMPETITION_CHANGED_DURING_EDIT_REASON,
    },
  },
  {
    name: "an event that ends before it starts",
    arrange: (tx, { competitionId }) =>
      setCompetition(tx, competitionId, { eventEndAt: wibInstantOf(4, "10:00") }),
    body: ({ biologi, fisika }) => ({
      categories: [
        { ...biologi, submissionDeadline: null },
        { ...fisika, submissionDeadline: null },
      ],
    }),
    expected: {
      ...invalid(
        "categories.0.eventStartAt",
        "Acara berakhir harus setelah acara mulai.",
        "event_ends_before_start",
      ),
      fields: ["categories.0.eventStartAt", "categories.0.submissionDeadline"],
    },
  },
  {
    name: "a request that is no object",
    body: () => "x",
    expected: {
      code: "competition_invalid_payload",
      status: 400,
      message: "Request body must be a JSON object",
    },
  },
  {
    name: "an archived competition",
    arrange: (tx, { competitionId }) => setCompetition(tx, competitionId, { status: "archived" }),
    expected: {
      code: "competition_not_draft",
      status: 409,
      message: "Cannot edit fields on a archived competition.",
    },
  },
  {
    name: "a draft under a host check",
    arrange: (tx, { ownerId, competitionId }) =>
      tx.insert(schema.recruiterVerificationSubmissions).values({
        userId: ownerId,
        fullName: "Rina Pratama",
        mobileNumber: "0812345678",
        status: "pending_review",
        competitionId,
      }),
    expected: {
      code: "competition_host_check_pending",
      status: 409,
      message: HOST_CHECK_PENDING_LOCK_MESSAGE,
    },
  },
  {
    name: "a frozen competition",
    published: true,
    arrange: (tx, { competitionId }) =>
      setCompetition(tx, competitionId, { frozenAt: new Date(), frozenReason: "Diperiksa staf." }),
    expected: {
      code: "competition_frozen",
      status: 409,
      message: "This competition is under review by Lombakita staff",
    },
  },
  {
    name: "a published competition with no contact",
    published: true,
    arrange: (tx, { competitionId }) =>
      tx
        .delete(schema.competitionContacts)
        .where(eq(schema.competitionContacts.competitionId, competitionId)),
    expected: {
      code: "competition_organizer_contact_missing",
      status: 422,
      message: "Saving a published competition requires a contact person",
    },
  },
  {
    name: "a dropped cabang after publishing",
    published: true,
    body: ({ biologi }) => ({ categories: [biologi] }),
    expected: {
      code: "competition_categories_locked_after_publish",
      status: 409,
      message:
        "Daftar cabang terkunci setelah lomba tayang. Cabang tidak bisa ditambah atau dihapus.",
      fields: ["categories"],
    },
  },
  {
    name: "a changed price after publishing",
    published: true,
    body: (fixture) => changingFisika(fixture, PAID),
    expected: {
      code: "competition_fee_locked_after_publish",
      status: 409,
      message: PUBLISH_LOCK_REASONS.feeAmount,
      fields: ["categories.1.feeWaves"],
    },
  },
  {
    name: "a dropped cabang that has a registrant",
    arrange: plantRegistration,
    body: ({ biologi }) => ({ categories: [biologi] }),
    expected: {
      code: "competition_category_referenced",
      status: 409,
      message:
        "Cabang ini sudah punya pendaftar, tim, atau persetujuan biaya, jadi tidak bisa dihapus.",
      fields: ["categories.1"],
    },
  },
  {
    name: "a cabang of another competition",
    body: ({ biologi, fisika }) => ({
      categories: [biologi, { ...fisika, id: "00000000-0000-4000-8000-000000000001" }],
    }),
    expected: {
      code: "competition_category_not_found",
      status: 404,
      message: "Cabang tidak ditemukan di lomba ini.",
      fields: ["categories.1.id"],
    },
  },
  {
    name: "one cabang sent twice",
    body: ({ biologi }) => ({ categories: [biologi, biologi] }),
    expected: invalid("categories.1.id", "Cabang yang sama dikirim dua kali."),
  },
  {
    name: "a request of an old editor",
    body: (fixture) => changingFisika(fixture, { groupLink: URL_A }),
    expected: invalid(
      "categories.1.groupLinks",
      "Halaman editor ini memakai versi lama. Muat ulang halaman, lalu simpan lagi.",
    ),
  },
  {
    name: "a price on a draft that has a registrant",
    arrange: plantRegistration,
    body: (fixture) => changingFisika(fixture, PAID),
    expected: {
      code: "competition_fee_blocked_active_registrations",
      status: 409,
      message: DRAFT_PRICE_HELD_BY_REGISTRATIONS_REASON,
      fields: ["categories.1.feeWaves"],
    },
  },
  {
    name: "a price of an unverified institution",
    host: { verified: false },
    body: (fixture) => changingFisika(fixture, PAID),
    expected: {
      code: "competition_institution_not_verified",
      status: 422,
      message:
        "Institusi harus terverifikasi sebelum dapat memungut biaya pendaftaran. Lomba gratis tetap dapat dipublikasikan.",
    },
  },
  {
    name: "a price with no payment details",
    host: { instructions: false },
    body: (fixture) => changingFisika(fixture, PAID),
    expected: {
      code: "payment_instructions_missing",
      status: 409,
      message: PAYMENT_INSTRUCTIONS_MISSING_TEXT,
    },
  },
  {
    name: "a price with no fee rule",
    host: { feeRule: false },
    body: (fixture) => changingFisika(fixture, PAID),
    expected: {
      code: "fee_rule_not_in_force",
      status: 422,
      message:
        "Tarif layanan Lombakita belum dikonfigurasi, sehingga pendaftaran berbayar belum dapat diaktifkan. Hubungi tim Lombakita.",
    },
  },
  {
    name: "a public change by a host whose trust was removed",
    published: true,
    arrange: (tx, { ownerId }) =>
      tx
        .update(schema.users)
        .set({ hostTrustRemovedAt: new Date() })
        .where(eq(schema.users.id, ownerId)),
    body: (fixture) => changingFisika(fixture, { title: "Fisika baru" }),
    expected: {
      code: "competition_public_edit_blocked_trust_removed",
      status: 403,
      message:
        "A host whose trust staff removed cannot change what the public reads on a published competition",
      fields: ["title"],
    },
  },
  {
    name: "a changed mode after publishing",
    published: true,
    body: (fixture) => changingFisika(fixture, { mode: "both" }),
    expected: {
      code: "competition_field_immutable",
      status: 422,
      message: "Cannot modify immutable field(s) on a published competition: mode",
      fields: ["categories.1.mode"],
    },
  },
  {
    name: "a raised minimum",
    published: true,
    body: (fixture) => changingFisika(fixture, { minimumParticipantEntries: 4 }),
    expected: {
      code: "competition_field_immutable",
      status: 422,
      message: MINIMUM_LOWER_BEFORE_CLOSE_REASON,
      fields: ["categories.1.minimumParticipantEntries"],
      reason: "minimum_only_lowered_before_close",
    },
  },
  {
    name: "a moved close of a confirmed cabang",
    published: true,
    arrange: (tx, { competitionId, fisika }) =>
      tx
        .update(schema.competitionCategories)
        .set({
          registrationEndAt: new Date(Date.now() - DAY_MS),
          participationConfirmedAt: new Date(),
        })
        .where(
          and(
            eq(schema.competitionCategories.competitionId, competitionId),
            eq(schema.competitionCategories.id, fisika.id),
          ),
        ),
    body: (fixture) =>
      changingFisika(fixture, { registrationEnd: { date: dateAfter(4), time: null } }),
    expected: {
      code: "competition_category_close_locked",
      status: 409,
      message:
        "Tutup pendaftaran cabang ini tidak bisa diubah karena cabang sudah dibatalkan atau terkonfirmasi.",
      fields: ["categories.1.registrationEnd"],
    },
  },
  {
    name: "a raised team minimum after publishing",
    published: true,
    body: (fixture) => changingFisika(fixture, { minTeamSize: 3 }),
    expected: {
      code: "competition_post_publish_blocked",
      status: 422,
      message: "Cannot apply edit: minTeamSize cannot move this way after publish",
      fields: ["categories.1.minTeamSize"],
    },
  },
  {
    name: "a moved close while a transfer awaits review",
    published: true,
    arrange: async (tx, fixture) => {
      await setCompetition(tx, fixture.competitionId, { dateCheckRequiredAt: new Date() });
      await plantPendingProof(tx, fixture);
    },
    body: (fixture) =>
      changingFisika(fixture, { registrationEnd: { date: dateAfter(4), time: null } }),
    expected: {
      code: "competition_close_waits_for_transfer_review",
      status: 409,
      message: CLOSE_WAITS_FOR_TRANSFER_REVIEW_REASON,
      fields: ["categories.1.registrationEnd"],
    },
  },
  {
    name: "a cleared audience after publishing",
    published: true,
    body: (fixture) => changingFisika(fixture, { audience: [] }),
    expected: {
      code: "competition_publish_validation_failed",
      status: 422,
      message: "Cannot clear required field(s) on a published competition: categories.1.audience",
      fields: ["categories.1.audience"],
    },
  },
  {
    name: "a submission deadline after the event",
    body: (fixture) =>
      changingFisika(fixture, { submissionDeadline: { date: dateAfter(8), time: null } }),
    expected: invalid(
      "categories.1.submissionDeadline",
      "Batas pengumpulan karya harus setelah lomba dimulai dan paling lambat saat lomba berakhir.",
      "submission_outside_event",
    ),
  },
  {
    name: "a close before today",
    body: (fixture) =>
      changingFisika(fixture, { registrationEnd: { date: "2020-01-01", time: null } }),
    expected: invalid(
      "categories.1.registrationEnd",
      "Tanggal tutup pendaftaran harus setelah hari ini.",
      "close_not_after_today",
    ),
  },
  {
    name: "a close before the registration starts",
    arrange: (tx, { competitionId }) =>
      setCompetition(tx, competitionId, { registrationStartAt: wibInstantOf(2, "10:00") }),
    body: (fixture) =>
      changingFisika(fixture, { registrationEnd: { date: dateAfter(1), time: null } }),
    expected: {
      ...invalid(
        "categories.1.registrationEnd",
        "Harus setelah pendaftaran mulai.",
        "registration_end_not_after_start",
      ),
      fields: ["categories.1.registrationStartAt", "categories.1.registrationEnd"],
    },
  },
  {
    name: "a close after the event starts",
    body: (fixture) =>
      changingFisika(fixture, { registrationEnd: { date: dateAfter(5), time: "12:00" } }),
    expected: {
      ...invalid(
        "categories.1.registrationEnd",
        "Acara harus dimulai setelah pendaftaran berakhir.",
        "event_start_not_after_registration_end",
      ),
      fields: ["categories.1.registrationEnd", "categories.1.eventStartAt"],
    },
  },
  {
    name: "a result date before the event ends",
    body: (fixture) =>
      changingFisika(fixture, { resultAnnouncement: { date: dateAfter(6), time: null } }),
    expected: {
      ...invalid(
        "categories.1.eventEndAt",
        "Pengumuman hasil harus pada atau setelah acara berakhir.",
        "results_before_event_end",
      ),
      fields: ["categories.1.submissionDeadline", "categories.1.resultAnnouncement"],
    },
  },
];

const answeredRefusalOf = (answer: Answer): Refusal => {
  const error = answer.body.error as {
    code: string;
    message: string;
    details?: { fields?: string[]; reason?: string; limit?: number };
  };
  return {
    code: error.code,
    status: answer.status,
    message: error.message,
    fields: error.details?.fields,
    reason: error.details?.reason,
    limit: error.details?.limit,
  };
};

describe.skipIf(skipWithoutDatabase)("the save of a hosted cabang list", () => {
  it.each(SAVE_CASES)("refuses $name", async (saveCase) => {
    await inRollback(async (tx) => {
      const seed = saveCase.published
        ? seedPublished
        : (inner: Database) => seedDraft(inner, saveCase.host);
      const fixture = await seed(tx);
      await saveCase.arrange?.(tx, fixture);
      const actorUserId = saveCase.actor ? await saveCase.actor(tx, fixture) : fixture.ownerId;
      const body = (saveCase.body ?? unchanged)(fixture);

      const answer = await save(
        saveCase.database?.(tx, fixture) ?? tx,
        actorUserId,
        (await saveCase.target?.(tx, fixture)) ?? fixture.competitionId,
        body,
        saveCase.expectedUserId,
      );

      expect(answeredRefusalOf(answer)).toEqual(saveCase.expected);
    });
  });

  it("writes nothing for a cabang date of the year 0202", async () => {
    await inRollback(async (tx) => {
      const { ownerId, competitionId, biologi, fisika } = await seedDraft(tx);
      const storedBefore = await getHostedCategoriesForEditor(ownerId, competitionId, tx);
      // No other rule refuses an early end of a fee period, so only the year holds this save back.
      const feeWaves = [wave(50_000, "0202-02-01"), wave(75_000)];

      const answer = await save(tx, ownerId, competitionId, {
        categories: [{ ...biologi, feeState: "stated", feeWaves }, fisika],
      });

      expect(answeredRefusalOf(answer)).toEqual(yearRefusal("categories.0.feeWaves.0.endsOn"));
      const storedAfter = await getHostedCategoriesForEditor(ownerId, competitionId, tx);
      expect(storedAfter.categories).toEqual(storedBefore.categories);
    });
  });

  it("keeps an odd year that a published cabang already stores", async () => {
    await inRollback(async (tx) => {
      const fixture = await seedPublished(tx);
      const { ownerId, competitionId } = fixture;
      await storeResultDate(tx, fixture.biologi.id, "2206-03-10");
      const storedBefore = await getHostedCategoriesForEditor(ownerId, competitionId, tx);
      const [biologi, fisika] = storedBefore.categories;
      const described = { ...biologi!, description: "Deskripsi cabang yang baru." };

      const moved = await save(tx, ownerId, competitionId, {
        categories: [
          { ...described, resultAnnouncement: { date: "2207-03-10", time: null } },
          fisika,
        ],
      });
      const copied = await save(tx, ownerId, competitionId, {
        categories: [
          described,
          { ...fisika!, resultAnnouncement: { date: "2206-03-10", time: null } },
        ],
      });

      expect(answeredRefusalOf(moved)).toEqual(yearRefusal("categories.0.resultAnnouncement"));
      expect(answeredRefusalOf(copied)).toEqual(yearRefusal("categories.1.resultAnnouncement"));
      const storedAfterRefusals = await getHostedCategoriesForEditor(ownerId, competitionId, tx);
      expect(storedAfterRefusals.categories).toEqual(storedBefore.categories);

      const kept = await save(tx, ownerId, competitionId, { categories: [described, fisika] });

      expect(kept.status).toBe(200);
      const storedAfter = await getHostedCategoriesForEditor(ownerId, competitionId, tx);
      expect(storedAfter.categories[0]).toMatchObject({
        description: "Deskripsi cabang yang baru.",
        resultAnnouncement: { date: "2206-03-10" },
      });
    });
  });

  it("keeps an odd fee period that a published cabang already stores", async () => {
    await inRollback(async (tx) => {
      const fixture = await seedDraft(tx);
      const { ownerId, competitionId } = fixture;
      const priced = await save(tx, ownerId, competitionId, {
        categories: [
          {
            ...fixture.biologi,
            feeState: "stated",
            feeWaves: [wave(50_000, dateAfter(1)), wave(75_000)],
          },
          fixture.fisika,
        ],
      });
      expect(priced.status).toBe(200);
      const consent = { feeDisclosureAcknowledged: true };
      await transitionCompetitionStatus(ownerId, competitionId, "published", tx, consent);
      // Planted directly: no save takes a fee period that ends in the year 0202.
      await tx
        .update(schema.competitionCategoryFeeWaves)
        .set({ endsOn: "0202-02-01" })
        .where(
          and(
            eq(schema.competitionCategoryFeeWaves.categoryId, fixture.biologi.id),
            eq(schema.competitionCategoryFeeWaves.position, 0),
          ),
        );
      const storedBefore = await getHostedCategoriesForEditor(ownerId, competitionId, tx);
      const [biologi, fisika] = storedBefore.categories;
      const described = { ...biologi!, description: "Deskripsi cabang yang baru." };
      const [firstWave, lastWave] = biologi!.feeWaves;

      const moved = await save(tx, ownerId, competitionId, {
        categories: [
          { ...described, feeWaves: [{ ...firstWave!, endsOn: "0203-02-01" }, lastWave] },
          fisika,
        ],
      });

      expect(answeredRefusalOf(moved)).toEqual(yearRefusal("categories.0.feeWaves.0.endsOn"));
      const storedAfterRefusal = await getHostedCategoriesForEditor(ownerId, competitionId, tx);
      expect(storedAfterRefusal.categories).toEqual(storedBefore.categories);

      const kept = await save(tx, ownerId, competitionId, { categories: [described, fisika] });

      expect(kept.status).toBe(200);
      const storedAfter = await getHostedCategoriesForEditor(ownerId, competitionId, tx);
      expect(storedAfter.categories[0]).toMatchObject({
        description: "Deskripsi cabang yang baru.",
        feeWaves: [{ endsOn: "0202-02-01" }, { endsOn: null }],
      });
    });
  });

  it("refuses the unchanged list of a draft that stores an odd year", async () => {
    await inRollback(async (tx) => {
      const fixture = await seedDraft(tx);
      const { ownerId, competitionId } = fixture;
      await storeResultDate(tx, fixture.biologi.id, "2206-03-10");
      const stored = await getHostedCategoriesForEditor(ownerId, competitionId, tx);

      const answer = await save(tx, ownerId, competitionId, { categories: stored.categories });

      expect(answeredRefusalOf(answer)).toEqual(yearRefusal("categories.0.resultAnnouncement"));
    });
  });
});
