// @vitest-environment node
//
// AN INDIVIDUAL REGISTRATION IS WRITTEN IN ONE CABANG, THROUGH THE REAL ROUTES, AGAINST A REAL POSTGRES.
//
// Every competition is created through createCompetitionDraft, every cabang is written through the
// categories route and a competition is published through the publish route. A candidate registers
// through the registrations route, so the cabang choice, the guards and the writes are the code that
// runs in production. Every test runs inside a transaction that is always rolled back, so nothing it
// seeds survives it.
//
// A test that has to run at a moment other than the run's clock calls the service the route calls,
// with the test transaction as its database and that moment as its clock.

import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { TransactionRollbackError, and, asc, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import type { AuthenticatedSession } from "@/server/auth/access-core";
import * as schema from "@/server/db/schema";
import {
  competitionCategories,
  competitionRegistrations,
  financeFeeRules,
  financeManualPaymentProofs,
  financePayments,
  institutionMemberships,
  institutionPaymentInstructions,
  institutions,
  users,
} from "@/server/db/schema";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";
import { shownFeeTermsOf } from "@/server/testing/shown-fee-terms";
import type { Database } from "@/server/db/client";

const DATABASE_URL = TEST_DATABASE_URL;
const client = DATABASE_URL ? postgres(DATABASE_URL, { max: 1 }) : null;
const db = client ? drizzle(client, { schema }) : null;

afterAll(async () => {
  await client?.end();
});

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

// Hoisted because the auth adapter calls `getDb()` while this file's own imports are still being
// evaluated, before any module-scope `let` is assigned.
const routeState = vi.hoisted(() => ({
  transaction: null as Database | null,
  actorUserId: null as string | null,
  testRunStarted: false,
}));

const enqueueSpies = vi.hoisted(() => ({
  enqueueCompetitionEdited: vi.fn(),
  enqueueCompetitionCancelled: vi.fn(),
  enqueueCompetitionSearchSync: vi.fn(),
  enqueueTeamInvitationDispatch: vi.fn(),
  enqueueRegistrationConfirmed: vi.fn(),
  enqueueRegistrationCancelled: vi.fn(),
  enqueuePaymentProofSubmitted: vi.fn(),
  enqueuePaymentOutcome: vi.fn(),
}));

vi.mock("@/server/async/enqueue", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/async/enqueue")>();
  return { ...actual, ...enqueueSpies };
});

vi.mock("@/server/storage/r2.client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/storage/r2.client")>()),
  readObjectHead: async () => new Uint8Array([0xff, 0xd8, 0xff]),
  headObject: vi.fn(async () => ({
    sizeBytes: 2048,
    contentType: "image/jpeg",
    lastModified: new Date(),
  })),
  deleteObject: vi.fn(async () => undefined),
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

vi.mock("@/server/auth/session", async (importOriginal) => {
  const stagedUserId = (): string => {
    if (!routeState.actorUserId) throw new Error("a route ran with no session staged");
    return routeState.actorUserId;
  };
  return {
    ...(await importOriginal<typeof import("@/server/auth/session")>()),
    requireAuthenticatedSession: async () =>
      ({ user: { id: stagedUserId(), role: "recruiter" } }) as unknown as AuthenticatedSession,
    requireSessionRole: async () =>
      ({ user: { id: stagedUserId(), role: "candidate" } }) as unknown as AuthenticatedSession,
  };
});

import { PUT as putCategoriesRoute } from "@/app/api/v1/competitions/[competitionId]/categories/route";
import { POST as registerRoute } from "@/app/api/v1/competitions/[competitionId]/registrations/route";
import { POST as publishRoute } from "@/app/api/v1/institutions/[institutionSlug]/competitions/[competitionId]/publish/route";
import { setCompetitionEligibilityForEditor } from "@/server/competitions/competition-eligibility-service";
import { replaceCompetitionContactsForEditor } from "@/server/competitions/competition-contacts-service";
import {
  createCompetitionDraft,
  updateCompetitionDraft,
} from "@/server/competitions/competition-service";
import {
  rejectManualPaymentProof,
  submitManualPaymentProof,
} from "@/server/finance/manual-payment-proof-service";
import { sweepExpiredPayments } from "@/server/finance/payment-expiry-service";
import {
  cancelRegistration,
  createIndividualRegistration,
  hasPaymentProofOnCancelledIndividualRegistrations,
} from "@/server/registrations/registration-service";

beforeAll(() => {
  routeState.testRunStarted = true;
});

beforeEach(() => {
  routeState.transaction = null;
  routeState.actorUserId = null;
  for (const spy of Object.values(enqueueSpies)) {
    spy.mockReset();
    spy.mockResolvedValue({});
  }
});

let seq = 0;
const uniqueSuffix = (): string => `${Date.now().toString(36)}${seq++}`;

const DAY_MS = 24 * 60 * 60 * 1000;
const MINUTE_MS = 60 * 1000;

// ── Dates ────────────────────────────────────────────────────────────────────────────────────
// Every date is counted from one WIB day 90 days ahead, so the suite never runs past its own dates.

const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;
const BASE_DATE = new Date(Date.now() + 90 * DAY_MS + WIB_OFFSET_MS).toISOString().slice(0, 10);

const dateAfter = (days: number): string =>
  new Date(new Date(`${BASE_DATE}T00:00:00Z`).getTime() + days * DAY_MS).toISOString().slice(0, 10);

const wibInstantOf = (days: number, time: string): Date =>
  new Date(`${dateAfter(days)}T${time}:00+07:00`);

const T5 = wibInstantOf(5, "10:00");
const T11 = wibInstantOf(11, "10:00");

// ── Seeds ────────────────────────────────────────────────────────────────────────────────────

type Host = {
  ownerId: string;
  institutionId: string;
  institutionSlug: string;
};

const seedHostUser = async (tx: Database, label: string): Promise<string> => {
  const id = uniqueSuffix();
  const [user] = await tx
    .insert(users)
    .values({
      email: `regcabang_${label}_${id}@example.test`,
      username: `regcabang_${label}_${id}`,
      emailVerified: new Date(),
      role: "recruiter",
      candidateVerifiedAt: new Date(),
      recruiterVerifiedAt: new Date(),
      recruiterVerificationTier: "elevated",
    })
    .returning({ id: users.id });
  return user!.id;
};

// A verified institution with published payment instructions and a fee rule in force.
const seedHost = async (tx: Database): Promise<Host> => {
  const id = uniqueSuffix();
  const ownerId = await seedHostUser(tx, "owner");
  const [institution] = await tx
    .insert(institutions)
    .values({
      slug: `regcabang-inst-${id}`,
      institutionType: "company",
      displayName: `Registrasi Cabang ${id}`,
      verificationStatus: "verified",
    })
    .returning({ id: institutions.id, slug: institutions.slug });
  await tx.insert(institutionMemberships).values({
    institutionId: institution!.id,
    userId: ownerId,
    membershipRole: "institution_owner",
    status: "active",
  });
  await tx.insert(institutionPaymentInstructions).values({
    institutionId: institution!.id,
    bankName: "Bank Contoh",
    accountNumber: "1234567890",
    accountHolderName: "Panitia Lomba",
  });
  await tx.insert(financeFeeRules).values({
    institutionId: institution!.id,
    currency: "IDR",
    basisPoints: 250,
    flatAmount: 0,
    effectiveFrom: new Date(Date.now() - 30 * DAY_MS),
  });
  return { ownerId, institutionId: institution!.id, institutionSlug: institution!.slug };
};

// A candidate no workspace holds.
const seedCandidate = async (tx: Database, label: string): Promise<string> => {
  const id = uniqueSuffix();
  const [user] = await tx
    .insert(users)
    .values({
      email: `regcabang_${label}_${id}@example.test`,
      username: `regcabang_${label}_${id}`,
      emailVerified: new Date(),
      candidateVerifiedAt: new Date(),
    })
    .returning({ id: users.id });
  return user!.id;
};

// ── Routes ───────────────────────────────────────────────────────────────────────────────────

type Answer = { status: number; body: Record<string, unknown> };

const answerOf = async (response: Response): Promise<Answer> => ({
  status: response.status,
  body: (await response.json()) as Record<string, unknown>,
});

type ErrorBody = { code?: string; message?: string; details?: Record<string, unknown> };

const errorOf = (answer: Answer): ErrorBody => (answer.body.error as ErrorBody | undefined) ?? {};

const stageActor = (tx: Database, actorUserId: string): void => {
  routeState.transaction = tx;
  routeState.actorUserId = actorUserId;
};

type CabangRequest = Record<string, unknown>;
type StoredCabang = CabangRequest & { id: string; title: string };

const putCategories = async (
  tx: Database,
  actorUserId: string,
  competitionId: string,
  categories: CabangRequest[],
): Promise<Answer> => {
  stageActor(tx, actorUserId);
  const response = await putCategoriesRoute(
    new Request(`https://lombakita.test/api/v1/competitions/${competitionId}/categories`, {
      method: "PUT",
      headers: { "content-type": "application/json", "X-Expected-User-Id": actorUserId },
      body: JSON.stringify({ categories }),
    }),
    { params: Promise.resolve({ competitionId }) },
  );
  return answerOf(response);
};

const publishAs = async (tx: Database, host: Host, competitionId: string): Promise<Answer> => {
  stageActor(tx, host.ownerId);
  const shownTerms = await shownFeeTermsOf(tx, host.institutionId, competitionId);
  const response = await publishRoute(
    new Request(
      `https://lombakita.test/api/v1/institutions/${host.institutionSlug}/competitions/${competitionId}/publish`,
      {
        method: "POST",
        headers: { "content-type": "application/json", "X-Expected-User-Id": host.ownerId },
        body: JSON.stringify({ feeDisclosureAcknowledged: true, ...shownTerms }),
      },
    ),
    { params: Promise.resolve({ institutionSlug: host.institutionSlug, competitionId }) },
  );
  return answerOf(response);
};

// The request body is the JSON of `body`, or none when it is undefined.
const registerViaRoute = async (
  tx: Database,
  candidateId: string,
  competitionId: string,
  body?: unknown,
): Promise<Answer> => {
  stageActor(tx, candidateId);
  const response = await registerRoute(
    new Request(`https://lombakita.test/api/v1/competitions/${competitionId}/registrations`, {
      method: "POST",
      headers: { "content-type": "application/json", "X-Expected-User-Id": candidateId },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }),
    { params: Promise.resolve({ competitionId }) },
  );
  return answerOf(response);
};

// ── Competitions ─────────────────────────────────────────────────────────────────────────────

// A cabang request that passes every rule of a draft and of the publish checklist. Every cabang is
// free, with a submission deadline on day 24 and a result announcement on day 27.
const newCabang = (title: string, overrides: CabangRequest = {}): CabangRequest => ({
  title,
  registrationEnd: { date: dateAfter(15), time: null },
  submissionDeadline: { date: dateAfter(24), time: null },
  audience: ["umum"],
  mode: "individual",
  feeState: "free",
  topics: ["essay"],
  description: null,
  minimumParticipantEntries: null,
  resultAnnouncement: { date: dateAfter(27), time: null },
  ...overrides,
});

// A team competition draft that passes the competition's own part of the publish checklist,
// created through the production path.
const createDraft = async (tx: Database, host: Host): Promise<string> => {
  const draft = await createCompetitionDraft(
    host.ownerId,
    {
      institutionSlug: host.institutionSlug,
      title: "Olimpiade Sains Nasional",
      description: "Deskripsi lomba untuk pengujian.",
      slug: null,
      topics: ["essay"],
      mode: "team",
      minTeamSize: 2,
      maxTeamSize: 3,
      registrationStartAt: new Date(Date.now() - DAY_MS),
      registrationEndAt: wibInstantOf(15, "10:00"),
      eventStartAt: wibInstantOf(20, "10:00"),
      eventEndAt: wibInstantOf(25, "10:00"),
      resultAnnouncementAt: wibInstantOf(27, "10:00"),
      allowCancellation: true,
      cancellationCutoffDays: 1,
    },
    tx,
  );
  await updateCompetitionDraft(host.ownerId, draft.id, { location: "online" }, tx);
  await setCompetitionEligibilityForEditor(host.ownerId, draft.id, { audience: ["umum"] }, tx);
  await replaceCompetitionContactsForEditor(
    host.ownerId,
    draft.id,
    { contacts: [{ name: "Panitia Uji", phone: "081234567890", roleLabel: "Panitia" }] },
    tx,
  );
  return draft.id;
};

const firstCabangIdOf = async (tx: Database, competitionId: string): Promise<string> => {
  const [first] = await tx
    .select({ id: competitionCategories.id })
    .from(competitionCategories)
    .where(eq(competitionCategories.competitionId, competitionId));
  return first!.id;
};

const saveCabang = async (
  tx: Database,
  host: Host,
  competitionId: string,
  categories: CabangRequest[],
): Promise<StoredCabang[]> => {
  const answer = await putCategories(tx, host.ownerId, competitionId, categories);
  expect(answer.status).toBe(200);
  return answer.body.categories as StoredCabang[];
};

type FourCabang = {
  host: Host;
  competitionId: string;
  biologi: string;
  matematika: string;
  kimia: string;
  fisika: string;
};

// The four-cabang competition, published. The cabang named by `paidCabangTitle` carries one wave of
// Rp50.000 that holds until its close, saved with the other cabang before the competition is published.
const publishedFourCabang = async (
  tx: Database,
  host: Host,
  paidCabangTitle: string | null = null,
): Promise<FourCabang> => {
  const competitionId = await createDraft(tx, host);
  const feeOf = (title: string): CabangRequest =>
    title === paidCabangTitle
      ? { feeState: "stated", feeWaves: [{ amount: 50_000, endsOn: null }] }
      : {};
  const firstId = await firstCabangIdOf(tx, competitionId);
  const saved = await saveCabang(tx, host, competitionId, [
    {
      id: firstId,
      ...newCabang("Biologi", {
        registrationEnd: { date: dateAfter(10), time: null },
        ...feeOf("Biologi"),
      }),
    },
    newCabang("Matematika", {
      mode: "both",
      minTeamSize: null,
      maxTeamSize: 3,
      ...feeOf("Matematika"),
    }),
    newCabang("Kimia", {
      mode: "team",
      minTeamSize: 2,
      maxTeamSize: 3,
      registrationEnd: { date: dateAfter(12), time: null },
      ...feeOf("Kimia"),
    }),
    newCabang("Fisika", { mode: "team", minTeamSize: 3, maxTeamSize: 4, ...feeOf("Fisika") }),
  ]);
  const idOf = (title: string): string => saved.find((cabang) => cabang.title === title)!.id;
  const published = await publishAs(tx, host, competitionId);
  expect(published.status).toBe(200);
  return {
    host,
    competitionId,
    biologi: idOf("Biologi"),
    matematika: idOf("Matematika"),
    kimia: idOf("Kimia"),
    fisika: idOf("Fisika"),
  };
};

// A competition with one cabang, published: the same create input, its one cabang saved with
// Biologi's values keeping its id.
const publishedOneCabang = async (
  tx: Database,
  host: Host,
): Promise<{ competitionId: string; cabangId: string }> => {
  const competitionId = await createDraft(tx, host);
  const firstId = await firstCabangIdOf(tx, competitionId);
  await saveCabang(tx, host, competitionId, [
    {
      id: firstId,
      ...newCabang("Biologi", { registrationEnd: { date: dateAfter(10), time: null } }),
    },
  ]);
  const published = await publishAs(tx, host, competitionId);
  expect(published.status).toBe(200);
  return { competitionId, cabangId: firstId };
};

// ── Row readers ──────────────────────────────────────────────────────────────────────────────

const registrationRowsOf = (tx: Database, studentId: string, competitionId?: string) =>
  tx
    .select({
      id: competitionRegistrations.id,
      competitionId: competitionRegistrations.competitionId,
      categoryId: competitionRegistrations.categoryId,
      status: competitionRegistrations.status,
      registrationType: competitionRegistrations.registrationType,
    })
    .from(competitionRegistrations)
    .where(
      competitionId === undefined
        ? eq(competitionRegistrations.studentId, studentId)
        : and(
            eq(competitionRegistrations.studentId, studentId),
            eq(competitionRegistrations.competitionId, competitionId),
          ),
    )
    .orderBy(asc(competitionRegistrations.registeredAt), asc(competitionRegistrations.id));

const statusOfRegistration = async (tx: Database, registrationId: string): Promise<string> => {
  const [row] = await tx
    .select({ status: competitionRegistrations.status })
    .from(competitionRegistrations)
    .where(eq(competitionRegistrations.id, registrationId));
  return row!.status;
};

type Refusal = {
  status: number;
  code: string | undefined;
  message: string | undefined;
  details: Record<string, unknown> | undefined;
};

const refusalOf = (answer: Answer): Refusal => ({
  status: answer.status,
  code: errorOf(answer).code,
  message: errorOf(answer).message,
  details: errorOf(answer).details,
});

// ── The tests ────────────────────────────────────────────────────────────────────────────────

const CHOICE_REQUIRED_MESSAGE = "Pilih cabang lomba yang ingin diikuti.";
const NOT_FOUND_MESSAGE = "Cabang tidak ditemukan di lomba ini.";

describe.skipIf(skipWithoutDatabase)("an individual registration is written in one cabang", () => {
  it("E1 registers in the cabang the request names", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedFourCabang(tx, await seedHost(tx));
      const candidate = await seedCandidate(tx, "a");

      const answer = await registerViaRoute(tx, candidate, fixture.competitionId, {
        categoryId: fixture.biologi,
      });

      expect(answer.status).toBe(201);
      expect((answer.body.registration as { categoryId: string }).categoryId).toBe(fixture.biologi);
      const rows = await registrationRowsOf(tx, candidate);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        categoryId: fixture.biologi,
        status: "confirmed",
        registrationType: "individual",
      });
    });
  });

  it("E2 registers one candidate in two cabang of one competition", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedFourCabang(tx, await seedHost(tx));
      const candidate = await seedCandidate(tx, "a");

      const inBiologi = await registerViaRoute(tx, candidate, fixture.competitionId, {
        categoryId: fixture.biologi,
      });
      const inMatematika = await registerViaRoute(tx, candidate, fixture.competitionId, {
        categoryId: fixture.matematika,
      });

      expect([inBiologi.status, inMatematika.status]).toEqual([201, 201]);
      const rows = await registrationRowsOf(tx, candidate, fixture.competitionId);
      expect(rows.filter((row) => row.status !== "cancelled").map((row) => row.categoryId)).toEqual(
        [fixture.biologi, fixture.matematika],
      );
    });
  });

  it("E3 refuses a second registration in the same cabang", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedFourCabang(tx, await seedHost(tx));
      const candidate = await seedCandidate(tx, "a");
      const body = { categoryId: fixture.biologi };

      const first = await registerViaRoute(tx, candidate, fixture.competitionId, body);
      const second = await registerViaRoute(tx, candidate, fixture.competitionId, body);

      expect(first.status).toBe(201);
      expect(refusalOf(second)).toEqual({
        status: 409,
        code: "registration_already_exists",
        message: "Student is already registered for this competition",
        details: { existingStatus: "confirmed" },
      });
      expect(await registrationRowsOf(tx, candidate)).toHaveLength(1);
    });
  });

  it("E4 refuses a request that names no cabang when the competition holds several", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedFourCabang(tx, await seedHost(tx));
      const candidate = await seedCandidate(tx, "a");

      const answer = await registerViaRoute(tx, candidate, fixture.competitionId);

      expect(refusalOf(answer)).toEqual({
        status: 422,
        code: "registration_category_required",
        message: CHOICE_REQUIRED_MESSAGE,
        details: {},
      });
      expect(await registrationRowsOf(tx, candidate)).toHaveLength(0);
    });
  });

  it("E5 takes the only cabang when the request names none", async () => {
    await inRollback(async (tx) => {
      const single = await publishedOneCabang(tx, await seedHost(tx));
      const candidate = await seedCandidate(tx, "a");

      const answer = await registerViaRoute(tx, candidate, single.competitionId);

      expect(answer.status).toBe(201);
      const rows = await registrationRowsOf(tx, candidate);
      expect(rows.map((row) => row.categoryId)).toEqual([single.cabangId]);
    });
  });

  it("E11 refuses a registration on a hosted competition that holds no cabang", async () => {
    await inRollback(async (tx) => {
      const single = await publishedOneCabang(tx, await seedHost(tx));
      await tx.delete(competitionCategories).where(eq(competitionCategories.id, single.cabangId));
      const candidate = await seedCandidate(tx, "a");

      const answer = await registerViaRoute(tx, candidate, single.competitionId);

      expect(refusalOf(answer)).toEqual({
        status: 404,
        code: "registration_category_not_found",
        message: NOT_FOUND_MESSAGE,
        details: {},
      });
      expect(await registrationRowsOf(tx, candidate, single.competitionId)).toHaveLength(0);
    });
  });

  it("E6 refuses a cabang of another competition and a categoryId that is not text", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedFourCabang(tx, await seedHost(tx));
      const other = await publishedOneCabang(tx, await seedHost(tx));
      const candidate = await seedCandidate(tx, "a");
      const expected = {
        status: 404,
        code: "registration_category_not_found",
        message: NOT_FOUND_MESSAGE,
        details: {},
      };

      const ofOtherCompetition = await registerViaRoute(tx, candidate, fixture.competitionId, {
        categoryId: other.cabangId,
      });
      const notText = await registerViaRoute(tx, candidate, fixture.competitionId, {
        categoryId: 42,
      });

      expect(refusalOf(ofOtherCompetition)).toEqual(expected);
      expect(refusalOf(notText)).toEqual(expected);
      expect(await registrationRowsOf(tx, candidate)).toHaveLength(0);
    });
  });

  it("E7 reads the mode of the cabang, not the competition's", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedFourCabang(tx, await seedHost(tx));
      const candidate = await seedCandidate(tx, "a");

      const inFisika = await registerViaRoute(tx, candidate, fixture.competitionId, {
        categoryId: fixture.fisika,
      });
      expect(refusalOf(inFisika)).toEqual({
        status: 409,
        code: "competition_wrong_mode",
        message: "This competition does not accept individual registrations",
        details: {},
      });
      expect(await registrationRowsOf(tx, candidate)).toHaveLength(0);

      const inMatematika = await registerViaRoute(tx, candidate, fixture.competitionId, {
        categoryId: fixture.matematika,
      });
      expect(inMatematika.status).toBe(201);
    });
  });

  it("E8 reads the close of the cabang", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedFourCabang(tx, await seedHost(tx));
      const candidate = await seedCandidate(tx, "a");
      routeState.transaction = null;

      const refused = createIndividualRegistration(
        candidate,
        fixture.competitionId,
        tx,
        T11,
        fixture.biologi,
      );
      await expect(refused).rejects.toMatchObject({
        code: "registration_deadline_passed",
        status: 409,
        message: "Registration deadline has passed",
      });
      expect(await registrationRowsOf(tx, candidate)).toHaveLength(0);

      const accepted = await createIndividualRegistration(
        candidate,
        fixture.competitionId,
        tx,
        T11,
        fixture.matematika,
      );
      expect(accepted.categoryId).toBe(fixture.matematika);
    });
  });

  it("E9 a self-cancel closes at the close of the registration's cabang", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedFourCabang(tx, await seedHost(tx));
      const candidate = await seedCandidate(tx, "a");
      const inBiologi = await createIndividualRegistration(
        candidate,
        fixture.competitionId,
        tx,
        T5,
        fixture.biologi,
      );
      const inMatematika = await createIndividualRegistration(
        candidate,
        fixture.competitionId,
        tx,
        T5,
        fixture.matematika,
      );

      await expect(
        cancelRegistration(
          candidate,
          fixture.competitionId,
          inBiologi.id,
          "Berhalangan hadir",
          tx,
          T11,
        ),
      ).rejects.toMatchObject({
        code: "cancellation_window_closed",
        status: 422,
        message: "The cancellation window closed when registration closed",
      });
      expect(await statusOfRegistration(tx, inBiologi.id)).toBe("confirmed");

      const cancelled = await cancelRegistration(
        candidate,
        fixture.competitionId,
        inMatematika.id,
        "Berhalangan hadir",
        tx,
        T11,
      );
      expect(cancelled.status).toBe("cancelled");
      expect(await statusOfRegistration(tx, inMatematika.id)).toBe("cancelled");
    });
  });

  it("E10 a proof sent for a cancelled registration blocks its own cabang only", async () => {
    await inRollback(async (tx) => {
      const host = await seedHost(tx);
      const fixture = await publishedFourCabang(tx, host, "Biologi");
      const candidate = await seedCandidate(tx, "a");

      const registered = await registerViaRoute(tx, candidate, fixture.competitionId, {
        categoryId: fixture.biologi,
      });
      expect(registered.status).toBe(201);
      const registrationId = (registered.body.registration as { id: string }).id;

      const [payment] = await tx
        .select({ id: financePayments.id, dueAt: financePayments.dueAt })
        .from(financePayments)
        .where(eq(financePayments.competitionRegistrationId, registrationId));
      await submitManualPaymentProof(
        {
          paymentId: payment!.id,
          submittedByUserId: candidate,
          r2Key: `payment-proofs/${fixture.competitionId}/${payment!.id}/${randomUUID()}`,
          originalFileName: "bukti.jpg",
        },
        tx,
      );
      const [proof] = await tx
        .select({ id: financeManualPaymentProofs.id })
        .from(financeManualPaymentProofs)
        .where(eq(financeManualPaymentProofs.paymentId, payment!.id));
      await rejectManualPaymentProof(
        host.institutionId,
        host.ownerId,
        proof!.id,
        "nominal tidak sesuai",
        true,
        tx,
      );
      await sweepExpiredPayments(new Date(payment!.dueAt!.getTime() + MINUTE_MS), tx);
      expect(await statusOfRegistration(tx, registrationId)).toBe("cancelled");

      expect(
        await hasPaymentProofOnCancelledIndividualRegistrations(
          candidate,
          fixture.competitionId,
          tx,
        ),
      ).toBe(true);
      expect(
        await hasPaymentProofOnCancelledIndividualRegistrations(
          candidate,
          fixture.competitionId,
          tx,
          fixture.biologi,
        ),
      ).toBe(true);
      expect(
        await hasPaymentProofOnCancelledIndividualRegistrations(
          candidate,
          fixture.competitionId,
          tx,
          fixture.matematika,
        ),
      ).toBe(false);

      const again = await registerViaRoute(tx, candidate, fixture.competitionId, {
        categoryId: fixture.biologi,
      });
      expect(refusalOf(again)).toEqual({
        status: 409,
        code: "registration_already_exists",
        message:
          "A payment proof was sent for the cancelled registration, so it cannot register again",
        details: { existingStatus: "cancelled" },
      });
      expect(
        (await registrationRowsOf(tx, candidate, fixture.competitionId)).filter(
          (row) => row.categoryId === fixture.biologi,
        ),
      ).toHaveLength(1);

      const inMatematika = await registerViaRoute(tx, candidate, fixture.competitionId, {
        categoryId: fixture.matematika,
      });
      expect(inMatematika.status).toBe(201);
    });
  });
});
