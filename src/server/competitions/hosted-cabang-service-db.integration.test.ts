// @vitest-environment node
//
// THE CABANG LIST OF A HOSTED COMPETITION, THROUGH THE REAL ROUTES, AGAINST A REAL POSTGRES.
//
// Every competition is created through createCompetitionDraft and every cabang is written through
// the categories route, so the access check, the guards and the writes are the code that runs in
// production. A published competition is reached through the publish route. Every test runs inside
// a transaction that is always rolled back, so nothing it seeds survives it.
//
// Rows that no production path writes before cabang-aware registrations exist are inserted
// directly: a registration, a team or a fee acknowledgement filed under a cabang, and a payment
// with its transfer proof.

import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { TransactionRollbackError, asc, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import type { AuthenticatedSession } from "@/server/auth/access-core";
import * as schema from "@/server/db/schema";
import {
  competitionCategories,
  competitionCategoryFeeWaves,
  competitionCategoryTopics,
  competitionPrizes,
  competitionRegistrations,
  competitions,
  financeFeeDisclosureAcknowledgements,
  financeFeeRules,
  financeManualPaymentProofs,
  financePayments,
  institutionMemberships,
  institutionPaymentInstructions,
  institutions,
  teamInvitations,
  teamMemberships,
  teams,
  users,
} from "@/server/db/schema";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";
import { shownFeeTermsOf } from "@/server/testing/shown-fee-terms";
import type { Database } from "@/server/db/client";
import {
  CLOSE_WAITS_FOR_TRANSFER_REVIEW_REASON,
  DRAFT_PRICE_HELD_BY_REGISTRATIONS_REASON,
  PUBLISH_LOCK_REASONS,
} from "@/lib/competitions/publish-locks";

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
  enqueueFeeRuleNoticeAfterLombaChange: vi.fn(),
}));

vi.mock("@/server/async/enqueue", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/async/enqueue")>();
  return { ...actual, ...enqueueSpies };
});

const batchSpies = vi.hoisted(() => ({
  recordCabangEditNotices: vi.fn(async (..._args: unknown[]) => undefined),
  recordCompetitionWideEditNotices: vi.fn(async (..._args: unknown[]) => undefined),
}));

vi.mock("@/server/competitions/cabang-edit-notice-batch", () => batchSpies);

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

vi.mock("@/server/auth/session", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/auth/session")>()),
  requireAuthenticatedSession: async () => {
    if (!routeState.actorUserId) throw new Error("a route ran with no session staged");
    return {
      user: { id: routeState.actorUserId, role: "recruiter" },
    } as unknown as AuthenticatedSession;
  },
  requireSessionRole: async () => {
    if (!routeState.actorUserId) throw new Error("a route ran with no session staged");
    return {
      user: { id: routeState.actorUserId, role: "candidate" },
    } as unknown as AuthenticatedSession;
  },
}));

import {
  GET as getCategoriesRoute,
  PUT as putCategoriesRoute,
} from "@/app/api/v1/competitions/[competitionId]/categories/route";
import {
  GET as getPrizesRoute,
  PUT as putPrizesRoute,
} from "@/app/api/v1/competitions/[competitionId]/prizes/route";
import { POST as registerRoute } from "@/app/api/v1/competitions/[competitionId]/registrations/route";
import { PATCH as patchCompetitionRoute } from "@/app/api/v1/competitions/[competitionId]/route";
import { POST as createTeamRoute } from "@/app/api/v1/competitions/[competitionId]/teams/route";
import { POST as inviteRoute } from "@/app/api/v1/teams/[teamId]/invitations/route";
import { POST as publishRoute } from "@/app/api/v1/institutions/[institutionSlug]/competitions/[competitionId]/publish/route";
import {
  createCompetitionDraft,
  unpublishCompetition,
  updateCompetitionDraft,
} from "@/server/competitions/competition-service";
import { submitManualPaymentProof } from "@/server/finance/manual-payment-proof-service";
import { setCompetitionEligibilityForEditor } from "@/server/competitions/competition-eligibility-service";
import { replaceCompetitionContactsForEditor } from "@/server/competitions/competition-contacts-service";
import { loadEntryCabang } from "@/server/competitions/hosted-cabang-store";
import { dateAndTimeOf } from "@/server/reposts/repost-category-store";
import { hashToken } from "@/server/teams/team-core";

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
  for (const spy of Object.values(batchSpies)) {
    spy.mockClear();
  }
});

let seq = 0;
const uniqueSuffix = (): string => `${Date.now().toString(36)}${seq++}`;

const DAY_MS = 24 * 60 * 60 * 1000;

// ── Dates ────────────────────────────────────────────────────────────────────────────────────
// Every date is counted from one WIB day 90 days ahead, so the suite never runs past its own dates.

const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;
const BASE_DATE = new Date(Date.now() + 90 * DAY_MS + WIB_OFFSET_MS).toISOString().slice(0, 10);

const dateAfter = (days: number): string =>
  new Date(new Date(`${BASE_DATE}T00:00:00Z`).getTime() + days * DAY_MS).toISOString().slice(0, 10);

const wibInstantOf = (days: number, time: string): Date =>
  new Date(`${dateAfter(days)}T${time}:00+07:00`);

// R of the entry: 10:00 WIB on the base day, a whole minute.
const R = wibInstantOf(0, "10:00");
const END_OF_DAY = "23:59";

// ── Seeds ────────────────────────────────────────────────────────────────────────────────────

type Host = {
  ownerId: string;
  staffId: string;
  institutionId: string;
  institutionSlug: string;
  feeRuleId: string | null;
};

type HostOptions = { verified?: boolean; instructions?: boolean; feeRule?: boolean };

const seedUser = async (tx: Database, label: string): Promise<string> => {
  const id = uniqueSuffix();
  const [user] = await tx
    .insert(users)
    .values({
      email: `cabang_${label}_${id}@example.test`,
      username: `cabang_${label}_${id}`,
      emailVerified: new Date(),
      role: "recruiter",
      candidateVerifiedAt: new Date(),
      recruiterVerifiedAt: new Date(),
      recruiterVerificationTier: "elevated",
    })
    .returning({ id: users.id });
  return user!.id;
};

const seedHost = async (tx: Database, options: HostOptions = {}): Promise<Host> => {
  const { verified = true, instructions = true, feeRule = true } = options;
  const id = uniqueSuffix();
  const ownerId = await seedUser(tx, "owner");
  const staffId = await seedUser(tx, "staff");
  const [institution] = await tx
    .insert(institutions)
    .values({
      slug: `cabang-inst-${id}`,
      institutionType: "company",
      displayName: `Cabang ${id}`,
      verificationStatus: verified ? "verified" : "pending_verification",
    })
    .returning({ id: institutions.id, slug: institutions.slug });
  await tx.insert(institutionMemberships).values([
    {
      institutionId: institution!.id,
      userId: ownerId,
      membershipRole: "institution_owner",
      status: "active",
    },
    {
      institutionId: institution!.id,
      userId: staffId,
      membershipRole: "institution_staff",
      status: "active",
    },
  ]);
  if (instructions) {
    await tx.insert(institutionPaymentInstructions).values({
      institutionId: institution!.id,
      bankName: "Bank Contoh",
      accountNumber: "1234567890",
      accountHolderName: "Panitia Lomba",
    });
  }
  let feeRuleId: string | null = null;
  if (feeRule) {
    const [rule] = await tx
      .insert(financeFeeRules)
      .values({
        institutionId: institution!.id,
        currency: "IDR",
        basisPoints: 250,
        flatAmount: 0,
        effectiveFrom: new Date(Date.now() - 30 * DAY_MS),
      })
      .returning({ id: financeFeeRules.id });
    feeRuleId = rule!.id;
  }
  return {
    ownerId,
    staffId,
    institutionId: institution!.id,
    institutionSlug: institution!.slug,
    feeRuleId,
  };
};

type DraftInput = {
  title?: string;
  mode?: "individual" | "team" | "both";
  minTeamSize?: number;
  maxTeamSize?: number;
  minimumParticipantEntries?: number;
};

// A draft that passes today's publish checklist, created through the production path.
const createDraft = async (tx: Database, host: Host, input: DraftInput = {}): Promise<string> => {
  const draft = await createCompetitionDraft(
    host.ownerId,
    {
      institutionSlug: host.institutionSlug,
      title: input.title ?? "Olimpiade Sains Nasional",
      description: "Deskripsi lomba untuk pengujian.",
      slug: null,
      topics: ["essay", "debate"],
      mode: input.mode ?? "individual",
      ...(input.minTeamSize === undefined ? {} : { minTeamSize: input.minTeamSize }),
      ...(input.maxTeamSize === undefined ? {} : { maxTeamSize: input.maxTeamSize }),
      ...(input.minimumParticipantEntries === undefined
        ? {}
        : { minimumParticipantEntries: input.minimumParticipantEntries }),
      registrationStartAt: new Date(Date.now() + DAY_MS),
      registrationEndAt: R,
      eventStartAt: wibInstantOf(5, "10:00"),
      eventEndAt: wibInstantOf(7, "10:00"),
      resultAnnouncementAt: wibInstantOf(9, "10:00"),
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

// ── Routes ───────────────────────────────────────────────────────────────────────────────────

type Answer = { status: number; body: Record<string, unknown> };

const answerOf = async (response: Response): Promise<Answer> => ({
  status: response.status,
  body: (await response.json()) as Record<string, unknown>,
});

type ErrorBody = {
  code?: string;
  message?: string;
  details?: { fields?: string[]; blockedFields?: string[]; failures?: unknown[] };
};

const errorOf = (answer: Answer): ErrorBody => (answer.body.error as ErrorBody | undefined) ?? {};

const stageActor = (tx: Database, actorUserId: string): void => {
  routeState.transaction = tx;
  routeState.actorUserId = actorUserId;
};

type CabangRequest = Record<string, unknown>;

const putCategories = async (
  tx: Database,
  actorUserId: string,
  competitionId: string,
  categories: CabangRequest[],
  expectedUserId: string = actorUserId,
): Promise<Answer> => {
  stageActor(tx, actorUserId);
  const response = await putCategoriesRoute(
    new Request(`https://lombakita.test/api/v1/competitions/${competitionId}/categories`, {
      method: "PUT",
      headers: { "content-type": "application/json", "X-Expected-User-Id": expectedUserId },
      body: JSON.stringify({ categories }),
    }),
    { params: Promise.resolve({ competitionId }) },
  );
  return answerOf(response);
};

const getCategories = async (
  tx: Database,
  actorUserId: string,
  competitionId: string,
): Promise<Answer> => {
  stageActor(tx, actorUserId);
  const response = await getCategoriesRoute(
    new Request(`https://lombakita.test/api/v1/competitions/${competitionId}/categories`),
    { params: Promise.resolve({ competitionId }) },
  );
  return answerOf(response);
};

const putPrizes = async (
  tx: Database,
  actorUserId: string,
  competitionId: string,
  categoryId: string | null,
  prizes: unknown[],
): Promise<Answer> => {
  stageActor(tx, actorUserId);
  const response = await putPrizesRoute(
    new Request(`https://lombakita.test/api/v1/competitions/${competitionId}/prizes`, {
      method: "PUT",
      headers: { "content-type": "application/json", "X-Expected-User-Id": actorUserId },
      body: JSON.stringify({ ...(categoryId === null ? {} : { categoryId }), prizes }),
    }),
    { params: Promise.resolve({ competitionId }) },
  );
  return answerOf(response);
};

const getPrizes = async (
  tx: Database,
  actorUserId: string,
  competitionId: string,
  categoryId: string | null,
): Promise<Answer> => {
  stageActor(tx, actorUserId);
  const query = categoryId === null ? "" : `?categoryId=${categoryId}`;
  const response = await getPrizesRoute(
    new Request(`https://lombakita.test/api/v1/competitions/${competitionId}/prizes${query}`),
    { params: Promise.resolve({ competitionId }) },
  );
  return answerOf(response);
};

const patchCompetition = async (
  tx: Database,
  actorUserId: string,
  competitionId: string,
  body: Record<string, unknown>,
): Promise<Answer> => {
  stageActor(tx, actorUserId);
  const response = await patchCompetitionRoute(
    new Request(`https://lombakita.test/api/v1/competitions/${competitionId}`, {
      method: "PATCH",
      headers: { "content-type": "application/json", "X-Expected-User-Id": actorUserId },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ competitionId }) },
  );
  return answerOf(response);
};

const publish = async (
  tx: Database,
  host: Host,
  competitionId: string,
  feeDisclosureAcknowledged = false,
): Promise<Answer> => {
  stageActor(tx, host.ownerId);
  const shownTerms = await shownFeeTermsOf(tx, host.institutionId, competitionId);
  const response = await publishRoute(
    new Request(
      `https://lombakita.test/api/v1/institutions/${host.institutionSlug}/competitions/${competitionId}/publish`,
      {
        method: "POST",
        headers: { "content-type": "application/json", "X-Expected-User-Id": host.ownerId },
        body: JSON.stringify({ feeDisclosureAcknowledged, ...shownTerms }),
      },
    ),
    {
      params: Promise.resolve({
        institutionSlug: host.institutionSlug,
        competitionId,
      }),
    },
  );
  return answerOf(response);
};

// ── Cabang requests ──────────────────────────────────────────────────────────────────────────

type StoredCabang = CabangRequest & { id: string };

const cabangOf = async (
  tx: Database,
  host: Host,
  competitionId: string,
): Promise<StoredCabang[]> => {
  const answer = await getCategories(tx, host.ownerId, competitionId);
  expect(answer.status).toBe(200);
  return answer.body.categories as StoredCabang[];
};

// A cabang request that passes every rule of a draft and of a published competition.
const newCabang = (title: string, overrides: CabangRequest = {}): CabangRequest => ({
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

const saveOk = async (
  tx: Database,
  host: Host,
  competitionId: string,
  categories: CabangRequest[],
): Promise<StoredCabang[]> => {
  const answer = await putCategories(tx, host.ownerId, competitionId, categories);
  expect(answer.status).toBe(200);
  return answer.body.categories as StoredCabang[];
};

const PAID_WAVES = [
  { amount: 50_000, endsOn: dateAfter(1) },
  { amount: 75_000, endsOn: null },
];

// A draft with Biologi (free, individual) and Fisika (team of 2 to 4, minimum 3), both complete.
const draftWithTwoCabang = async (
  tx: Database,
  host: Host,
): Promise<{ competitionId: string; biologi: StoredCabang; fisika: StoredCabang }> => {
  const competitionId = await createDraft(tx, host);
  const [first] = await cabangOf(tx, host, competitionId);
  const saved = await saveOk(tx, host, competitionId, [
    {
      ...first!,
      ...newCabang("Biologi", { registrationEnd: { date: dateAfter(1), time: null } }),
    },
    newCabang("Fisika", {
      mode: "team",
      minTeamSize: 2,
      maxTeamSize: 4,
      minimumParticipantEntries: 3,
    }),
  ]);
  return { competitionId, biologi: saved[0]!, fisika: saved[1]! };
};

const publishedWithTwoCabang = async (tx: Database, host: Host) => {
  const draft = await draftWithTwoCabang(tx, host);
  const published = await publish(tx, host, draft.competitionId);
  expect(published.status).toBe(200);
  enqueueSpies.enqueueCompetitionEdited.mockClear();
  batchSpies.recordCabangEditNotices.mockClear();
  batchSpies.recordCompetitionWideEditNotices.mockClear();
  return draft;
};

// ── Row readers ──────────────────────────────────────────────────────────────────────────────

const categoryRowsOf = (tx: Database, competitionId: string) =>
  tx
    .select()
    .from(competitionCategories)
    .where(eq(competitionCategories.competitionId, competitionId))
    .orderBy(asc(competitionCategories.position));

const competitionRowOf = async (tx: Database, competitionId: string) => {
  const [row] = await tx.select().from(competitions).where(eq(competitions.id, competitionId));
  return row!;
};

const waveRowsOf = (tx: Database, categoryId: string) =>
  tx
    .select()
    .from(competitionCategoryFeeWaves)
    .where(eq(competitionCategoryFeeWaves.categoryId, categoryId))
    .orderBy(asc(competitionCategoryFeeWaves.position));

const prizeTitlesOf = async (tx: Database, categoryId: string): Promise<string[]> => {
  const rows = await tx
    .select({ title: competitionPrizes.title })
    .from(competitionPrizes)
    .where(eq(competitionPrizes.categoryId, categoryId))
    .orderBy(asc(competitionPrizes.sortOrder));
  return rows.map((row) => row.title);
};

const feeStateOf = async (tx: Database, categoryId: string) => {
  const [row] = await tx
    .select({ feeState: competitionCategories.feeState })
    .from(competitionCategories)
    .where(eq(competitionCategories.id, categoryId));
  return row!.feeState;
};

const expectRefusal = (
  answer: Answer,
  expected: { status: number; code: string; message: string; fields?: string[] },
): void => {
  const error = errorOf(answer);
  expect({
    status: answer.status,
    code: error.code,
    message: error.message,
    ...(expected.fields === undefined ? {} : { fields: error.details?.fields }),
  }).toEqual(expected);
};

// ── Rows planted directly ────────────────────────────────────────────────────────────────────

const plantRegistration = async (
  tx: Database,
  competitionId: string,
  categoryId: string,
  status: "confirmed" | "cancelled",
): Promise<{ registrationId: string; studentId: string }> => {
  const studentId = await seedUser(tx, "candidate");
  const [registration] = await tx
    .insert(competitionRegistrations)
    .values({
      competitionId,
      categoryId,
      studentId,
      registrationType: "individual",
      status,
      ...(status === "cancelled" ? { cancelledAt: new Date() } : {}),
    })
    .returning({ id: competitionRegistrations.id });
  return { registrationId: registration!.id, studentId };
};

const plantPendingProof = async (
  tx: Database,
  host: Host,
  competitionId: string,
  categoryId: string,
): Promise<void> => {
  const { registrationId, studentId } = await plantRegistration(
    tx,
    competitionId,
    categoryId,
    "confirmed",
  );
  const [payment] = await tx
    .insert(financePayments)
    .values({
      payerUserId: studentId,
      receivingInstitutionId: host.institutionId,
      origin: "manual_transfer",
      subjectType: "competition_registration",
      competitionRegistrationId: registrationId,
      currency: "IDR",
      grossAmount: 50_000,
      feeRuleId: host.feeRuleId!,
      feeBasisPoints: 250,
      feeFlatAmount: 0,
      platformFeeAmount: 0,
      institutionNetAmount: 50_000,
      dueAt: new Date(Date.now() + 3 * DAY_MS),
    })
    .returning({ id: financePayments.id });
  await tx.insert(financeManualPaymentProofs).values({
    paymentId: payment!.id,
    competitionId,
    submittedByUserId: studentId,
    status: "pending_review",
    r2Key: `payment-proofs/${competitionId}/${payment!.id}/bukti.jpg`,
    originalFileName: "bukti.jpg",
    fileSizeBytes: 2048,
    contentType: "image/jpeg",
  });
};

const markWaitingForDateCheck = async (tx: Database, competitionId: string): Promise<void> => {
  await tx
    .update(competitions)
    .set({ dateCheckRequiredAt: new Date() })
    .where(eq(competitions.id, competitionId));
};

// A database whose first lock acquisition inside the service's own transaction runs `writeBeforeLock`
// first, as a transaction committing while the save waits for the participation lock would. The
// write goes through the unwrapped transaction.
const withWriteBeforeParticipationLock = (
  tx: Database,
  writeBeforeLock: () => Promise<void>,
): Database => {
  let hasWritten = false;
  const guardLock = (innerTx: Database): Database =>
    new Proxy(innerTx, {
      get(target, property) {
        const value: unknown = Reflect.get(target, property, target);
        if (typeof value !== "function") return value;
        if (property !== "execute") return value.bind(target);
        return async (...args: unknown[]) => {
          if (!hasWritten) {
            hasWritten = true;
            await writeBeforeLock();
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
      return (callback: (innerTx: Database) => Promise<unknown>, ...rest: unknown[]) =>
        Reflect.apply(value, target, [
          (innerTx: Database) => callback(guardLock(innerTx)),
          ...rest,
        ]);
    },
  });
};

// ── The tests ────────────────────────────────────────────────────────────────────────────────

const NOT_FOUND_MESSAGE = "Cabang tidak ditemukan di lomba ini.";

describe.skipIf(skipWithoutDatabase)("creating a hosted draft", () => {
  it("creates its first cabang", async () => {
    await inRollback(async (tx) => {
      const host = await seedHost(tx);
      const competitionId = await createDraft(tx, host, {
        mode: "team",
        minTeamSize: 2,
        maxTeamSize: 3,
        minimumParticipantEntries: 5,
      });

      const cabang = await categoryRowsOf(tx, competitionId);
      const [first] = cabang;
      const topics = await tx
        .select({ topic: competitionCategoryTopics.topic })
        .from(competitionCategoryTopics)
        .where(eq(competitionCategoryTopics.categoryId, first!.id))
        .orderBy(asc(competitionCategoryTopics.position));
      const waves = await waveRowsOf(tx, first!.id);
      const competition = await competitionRowOf(tx, competitionId);

      expect(cabang).toHaveLength(1);
      expect({
        position: first!.position,
        title: first!.title,
        registrationEndAt: first!.registrationEndAt,
        registrationEndHasTime: first!.registrationEndHasTime,
        submissionDeadlineAt: first!.submissionDeadlineAt,
        submissionDeadlineHasTime: first!.submissionDeadlineHasTime,
        mode: first!.mode,
        minTeamSize: first!.minTeamSize,
        maxTeamSize: first!.maxTeamSize,
        topics: topics.map((row) => row.topic),
        minimumParticipantEntries: first!.minimumParticipantEntries,
        resultAnnouncementAt: first!.resultAnnouncementAt,
        feeState: first!.feeState,
        feeBasis: first!.feeBasis,
        audience: first!.audience,
        waves,
        competitionClose: competition.registrationEndAt,
      }).toEqual({
        position: 0,
        title: "Olimpiade Sains Nasional",
        registrationEndAt: R,
        registrationEndHasTime: true,
        submissionDeadlineAt: wibInstantOf(7, "10:00"),
        submissionDeadlineHasTime: true,
        mode: "team",
        minTeamSize: 2,
        maxTeamSize: 3,
        topics: ["essay", "debate"],
        minimumParticipantEntries: 5,
        resultAnnouncementAt: wibInstantOf(9, "10:00"),
        feeState: "free",
        feeBasis: null,
        audience: null,
        waves: [],
        competitionClose: R,
      });
    });
  });

  it("gives an individual first cabang no team sizes", async () => {
    await inRollback(async (tx) => {
      const host = await seedHost(tx);
      const competitionId = await createDraft(tx, host, { mode: "individual" });

      const [first] = await categoryRowsOf(tx, competitionId);

      expect({ minTeamSize: first!.minTeamSize, maxTeamSize: first!.maxTeamSize }).toEqual({
        minTeamSize: null,
        maxTeamSize: null,
      });
    });
  });
});

describe.skipIf(skipWithoutDatabase)("saving the cabang list of a draft", () => {
  it("updates a cabang in place and keeps the competition close and result at the latest", async () => {
    await inRollback(async (tx) => {
      const host = await seedHost(tx);
      const competitionId = await createDraft(tx, host, {
        mode: "team",
        minTeamSize: 2,
        maxTeamSize: 3,
        minimumParticipantEntries: 5,
      });
      const [x] = await cabangOf(tx, host, competitionId);

      const saved = await saveOk(tx, host, competitionId, [
        {
          ...x!,
          title: "Biologi",
          registrationEnd: { date: dateAfter(-2), time: null },
          resultAnnouncement: { date: dateAfter(21), time: null },
        },
        newCabang("Fisika", {
          registrationEnd: { date: dateAfter(3), time: null },
          resultAnnouncement: { date: dateAfter(17), time: null },
        }),
      ]);
      const competition = await competitionRowOf(tx, competitionId);

      expect({
        ids: saved.map((cabang) => cabang.id),
        titles: saved.map((cabang) => cabang.title),
        positions: saved.map((cabang) => (cabang as { position?: number }).position),
        close: competition.registrationEndAt,
        result: competition.resultAnnouncementAt,
        closeHasTime: competition.registrationEndHasTime,
      }).toEqual({
        ids: [x!.id, expect.not.stringMatching(x!.id)],
        titles: ["Biologi", "Fisika"],
        positions: [0, 1],
        close: wibInstantOf(3, END_OF_DAY),
        result: wibInstantOf(21, END_OF_DAY),
        closeHasTime: null,
      });

      const second = await saveOk(tx, host, competitionId, [
        saved[0]!,
        { ...saved[1]!, registrationEnd: { date: dateAfter(-4), time: null } },
      ]);
      const afterSecond = await competitionRowOf(tx, competitionId);

      expect({
        ids: second.map((cabang) => cabang.id),
        close: afterSecond.registrationEndAt,
      }).toEqual({
        ids: saved.map((cabang) => cabang.id),
        close: wibInstantOf(-2, END_OF_DAY),
      });
    });
  });

  it("deletes a dropped cabang and its prizes and keeps the others", async () => {
    await inRollback(async (tx) => {
      const host = await seedHost(tx);
      const competitionId = await createDraft(tx, host);
      const [x] = await cabangOf(tx, host, competitionId);
      const [, y] = await saveOk(tx, host, competitionId, [x!, newCabang("Fisika")]);
      const prizes = [
        { title: "Juara satu", isCertificate: true },
        { title: "Juara dua", isCertificate: true },
      ];
      expect((await putPrizes(tx, host.ownerId, competitionId, x!.id, prizes)).status).toBe(200);
      expect((await putPrizes(tx, host.ownerId, competitionId, y!.id, prizes)).status).toBe(200);

      const saved = await putCategories(tx, host.ownerId, competitionId, [x!]);

      expect({
        status: saved.status,
        cabangIds: (await categoryRowsOf(tx, competitionId)).map((row) => row.id),
        droppedPrizes: await prizeTitlesOf(tx, y!.id),
        keptPrizes: await prizeTitlesOf(tx, x!.id),
      }).toEqual({
        status: 200,
        cabangIds: [x!.id],
        droppedPrizes: [],
        keptPrizes: ["Juara satu", "Juara dua"],
      });
    });
  });

  it.each(["a cancelled registration", "a team", "a fee acknowledgement"] as const)(
    "refuses to drop a cabang that %s holds and changes nothing",
    async (holder) => {
      await inRollback(async (tx) => {
        const host = await seedHost(tx);
        const competitionId = await createDraft(tx, host);
        const [x] = await cabangOf(tx, host, competitionId);
        const [, y] = await saveOk(tx, host, competitionId, [x!, newCabang("Fisika")]);
        if (holder === "a cancelled registration") {
          await plantRegistration(tx, competitionId, y!.id, "cancelled");
        } else if (holder === "a team") {
          const captainId = await seedUser(tx, "captain");
          await tx.insert(teams).values({
            competitionId,
            categoryId: y!.id,
            captainId,
            name: `Tim ${uniqueSuffix()}`,
            status: "forming",
          });
        } else {
          await tx.insert(financeFeeDisclosureAcknowledgements).values({
            competitionId,
            categoryId: y!.id,
            institutionId: host.institutionId,
            acknowledgedByUserId: host.ownerId,
            feeRuleId: host.feeRuleId!,
            feeBasisPoints: 250,
            feeFlatAmount: 0,
            feeAmount: 50_000,
            feeCurrency: "IDR",
          });
        }

        const answer = await putCategories(tx, host.ownerId, competitionId, [
          { ...x!, title: "Judul baru" },
        ]);

        expectRefusal(answer, {
          status: 409,
          code: "competition_category_referenced",
          message:
            "Cabang ini sudah punya pendaftar, tim, atau persetujuan biaya, jadi tidak bisa dihapus.",
        });
        const rows = await categoryRowsOf(tx, competitionId);
        expect(rows.map((row) => row.id)).toEqual([x!.id, y!.id]);
        expect(rows[0]!.title).toBe(x!.title);
      });
    },
  );

  it("refuses a cabang id of another competition and leaves that cabang unchanged", async () => {
    await inRollback(async (tx) => {
      const hostA = await seedHost(tx);
      const hostB = await seedHost(tx);
      const competitionA = await createDraft(tx, hostA);
      const competitionB = await createDraft(tx, hostB, { title: "Lomba Pihak B" });
      const [cabangA] = await cabangOf(tx, hostA, competitionA);
      const [cabangB] = await cabangOf(tx, hostB, competitionB);

      const answer = await putCategories(tx, hostA.ownerId, competitionA, [
        { ...cabangA!, id: cabangB!.id, title: "Judul pihak A" },
      ]);

      expectRefusal(answer, {
        status: 404,
        code: "competition_category_not_found",
        message: NOT_FOUND_MESSAGE,
        fields: ["categories.0.id"],
      });
      const [stillB] = await categoryRowsOf(tx, competitionB);
      expect(stillB!.title).toBe("Lomba Pihak B");
    });
  });

  it("moves the open team invitations to the new competition close", async () => {
    await inRollback(async (tx) => {
      const host = await seedHost(tx);
      const competitionId = await createDraft(tx, host, { mode: "team" });
      const [x] = await cabangOf(tx, host, competitionId);
      const captainId = await seedUser(tx, "captain");
      const [team] = await tx
        .insert(teams)
        .values({
          competitionId,
          categoryId: x!.id,
          captainId,
          name: `Tim ${uniqueSuffix()}`,
          status: "forming",
        })
        .returning({ id: teams.id });
      await tx
        .insert(teamMemberships)
        .values({ teamId: team!.id, userId: captainId, role: "captain", status: "active" });
      const [invitation] = await tx
        .insert(teamInvitations)
        .values({
          teamId: team!.id,
          invitedByUserId: captainId,
          invitedEmail: `invitee_${uniqueSuffix()}@example.test`,
          tokenHash: hashToken(randomUUID()),
          status: "pending",
          expiresAt: R,
        })
        .returning({ id: teamInvitations.id });

      const answer = await putCategories(tx, host.ownerId, competitionId, [
        { ...x!, registrationEnd: { date: dateAfter(2), time: "10:00" } },
      ]);

      const [after] = await tx
        .select({ expiresAt: teamInvitations.expiresAt })
        .from(teamInvitations)
        .where(eq(teamInvitations.id, invitation!.id));
      expect({ status: answer.status, expiresAt: after!.expiresAt }).toEqual({
        status: 200,
        expiresAt: wibInstantOf(2, "10:00"),
      });
    });
  });

  it("refuses a session that changed user and changes nothing", async () => {
    await inRollback(async (tx) => {
      const host = await seedHost(tx);
      const competitionId = await createDraft(tx, host);
      const [x] = await cabangOf(tx, host, competitionId);

      const answer = await putCategories(
        tx,
        host.ownerId,
        competitionId,
        [{ ...x!, title: "Judul baru" }],
        host.staffId,
      );

      expect({ status: answer.status, code: errorOf(answer).code }).toEqual({
        status: 409,
        code: "session_user_mismatch",
      });
      const [row] = await categoryRowsOf(tx, competitionId);
      expect(row!.title).toBe(x!.title);
    });
  });

  it("refuses the same cabang id twice in one save and changes nothing", async () => {
    await inRollback(async (tx) => {
      const host = await seedHost(tx);
      const { competitionId, biologi, fisika } = await draftWithTwoCabang(tx, host);

      const answer = await putCategories(tx, host.ownerId, competitionId, [
        { ...biologi, title: "Biologi pertama" },
        { ...biologi, title: "Biologi kedua" },
      ]);

      expectRefusal(answer, {
        status: 400,
        code: "competition_invalid_value",
        message: "Cabang yang sama dikirim dua kali.",
        fields: ["categories.1.id"],
      });
      const rows = await categoryRowsOf(tx, competitionId);
      expect(rows.map((row) => [row.id, row.title])).toEqual([
        [biologi.id, "Biologi"],
        [fisika.id, "Fisika"],
      ]);
    });
  });

  it("refuses a close in the past with the Indonesian message and changes nothing", async () => {
    await inRollback(async (tx) => {
      const host = await seedHost(tx);
      const competitionId = await createDraft(tx, host);
      const [x] = await cabangOf(tx, host, competitionId);

      const answer = await putCategories(tx, host.ownerId, competitionId, [
        { ...x!, registrationEnd: { date: dateAfter(-100), time: "10:00" } },
      ]);

      expectRefusal(answer, {
        status: 400,
        code: "competition_invalid_value",
        message: "Tanggal tutup pendaftaran harus setelah hari ini.",
        fields: ["categories.0.registrationEnd"],
      });
      const [row] = await categoryRowsOf(tx, competitionId);
      expect(row!.registrationEndAt).toEqual(R);
    });
  });

  it("reads a cabang as paid only when that cabang holds a wave, though another cabang of the competition does", async () => {
    await inRollback(async (tx) => {
      const host = await seedHost(tx);
      const { competitionId, biologi, fisika } = await draftWithTwoCabang(tx, host);
      await saveOk(tx, host, competitionId, [
        { ...biologi, feeState: "stated", feeWaves: [{ amount: 50_000, endsOn: null }] },
        fisika,
      ]);

      const paidCabang = await loadEntryCabang(tx, competitionId, biologi.id);
      const freeCabang = await loadEntryCabang(tx, competitionId, fisika.id);

      expect({ paid: paidCabang!.isPaid, free: freeCabang!.isPaid }).toEqual({
        paid: true,
        free: false,
      });
    });
  });

  it("a hosted save stores neither not-stated flag a request sends", async () => {
    await inRollback(async (tx) => {
      const host = await seedHost(tx);
      const competitionId = await createDraft(tx, host);
      const [x] = await cabangOf(tx, host, competitionId);

      await saveOk(tx, host, competitionId, [
        { ...x!, audience: [], topics: [], audienceNotStated: true, topicsNotStated: true },
      ]);

      const [row] = await categoryRowsOf(tx, competitionId);
      expect(row!.audience).toBeNull();
      expect(row!.audienceNotStated).toBe(false);
      expect(row!.topicsNotStated).toBe(false);
    });
  });
});

describe.skipIf(skipWithoutDatabase)("a published competition's cabang list", () => {
  it("refuses an added and a dropped cabang", async () => {
    await inRollback(async (tx) => {
      const host = await seedHost(tx);
      const { competitionId, biologi, fisika } = await publishedWithTwoCabang(tx, host);
      const lockedMessage =
        "Daftar cabang terkunci setelah lomba tayang. Cabang tidak bisa ditambah atau dihapus.";

      const added = await putCategories(tx, host.ownerId, competitionId, [
        biologi,
        fisika,
        newCabang("Kimia"),
      ]);
      const dropped = await putCategories(tx, host.ownerId, competitionId, [biologi]);

      expectRefusal(added, {
        status: 409,
        code: "competition_categories_locked_after_publish",
        message: lockedMessage,
        fields: ["categories"],
      });
      expectRefusal(dropped, {
        status: 409,
        code: "competition_categories_locked_after_publish",
        message: lockedMessage,
        fields: ["categories"],
      });
      expect((await categoryRowsOf(tx, competitionId)).map((row) => row.id)).toEqual([
        biologi.id,
        fisika.id,
      ]);
    });
  });

  it("refuses a change of fee state or waves", async () => {
    await inRollback(async (tx) => {
      const host = await seedHost(tx);
      const competitionId = await createDraft(tx, host);
      const [x] = await cabangOf(tx, host, competitionId);
      const [paid] = await saveOk(tx, host, competitionId, [
        { ...x!, ...newCabang("Biologi", { feeState: "stated", feeWaves: PAID_WAVES }) },
      ]);
      expect((await publish(tx, host, competitionId, true)).status).toBe(200);
      const wavesBefore = await waveRowsOf(tx, paid!.id);

      const attempts: CabangRequest[][] = [
        [
          {
            ...paid!,
            feeWaves: [
              { amount: 60_000, endsOn: dateAfter(1) },
              { amount: 75_000, endsOn: null },
            ],
          },
        ],
        [{ ...paid!, feeState: "free", feeWaves: [] }],
        [
          {
            ...paid!,
            feeWaves: [
              { amount: 50_000, endsOn: dateAfter(2) },
              { amount: 75_000, endsOn: null },
            ],
          },
        ],
      ];
      for (const categories of attempts) {
        const answer = await putCategories(tx, host.ownerId, competitionId, categories);

        expectRefusal(answer, {
          status: 409,
          code: "competition_fee_locked_after_publish",
          message: PUBLISH_LOCK_REASONS.feeAmount,
          fields: ["categories.0.feeWaves"],
        });
        expect(await waveRowsOf(tx, paid!.id)).toEqual(wavesBefore);
        expect(await feeStateOf(tx, paid!.id)).toBe("stated");
      }
    });
  });
});

// The price rows a repost takes and a hosted cabang does not.
describe.skipIf(skipWithoutDatabase)("the price rows of a hosted cabang", () => {
  const datedRow = (days: number) => ({ amount: 50_000, endsOn: dateAfter(days) });
  const lastRow = { amount: 75_000, endsOn: null };

  const savePrices = async (
    tx: Database,
    host: Host,
    competitionId: string,
    feeWaves: unknown[],
  ) => {
    const [first] = await cabangOf(tx, host, competitionId);
    return putCategories(tx, host.ownerId, competitionId, [
      { ...first!, ...newCabang("Biologi", { feeState: "stated", feeWaves }) },
    ]);
  };

  const expectPricesRefused = async (
    feeWaves: unknown[],
    message: string,
    field: string,
  ): Promise<void> => {
    await inRollback(async (tx) => {
      const host = await seedHost(tx);
      const competitionId = await createDraft(tx, host);
      const [first] = await cabangOf(tx, host, competitionId);

      const answer = await savePrices(tx, host, competitionId, feeWaves);

      expectRefusal(answer, {
        status: 400,
        code: "competition_invalid_value",
        message,
        fields: [field],
      });
      expect(await waveRowsOf(tx, first!.id)).toEqual([]);
    });
  };

  it("takes five rows", async () => {
    await inRollback(async (tx) => {
      const host = await seedHost(tx);
      const competitionId = await createDraft(tx, host);
      const five = [datedRow(-3), datedRow(-2), datedRow(-1), datedRow(0), lastRow];

      expect((await savePrices(tx, host, competitionId, five)).status).toBe(200);
    });
  });

  it("refuses six rows", async () => {
    const six = [datedRow(-4), datedRow(-3), datedRow(-2), datedRow(-1), datedRow(0), lastRow];

    await expectPricesRefused(six, "Gelombang biaya maksimal 5.", "categories.0.feeWaves");
  });

  it("refuses a row with a name", async () => {
    await expectPricesRefused(
      [{ ...datedRow(0), name: "Pelajar" }, lastRow],
      "Gelombang biaya tidak valid.",
      "categories.0.feeWaves.0.name",
    );
  });

  it("refuses rows out of order", async () => {
    await expectPricesRefused(
      [datedRow(1), datedRow(0), lastRow],
      "Tanggal akhir gelombang harus makin lambat.",
      "categories.0.feeWaves.1.endsOn",
    );
  });
});

describe.skipIf(skipWithoutDatabase)("a wave change on a draft", () => {
  const savePaidX = async (tx: Database, host: Host, competitionId: string, actorId?: string) => {
    const [x] = await cabangOf(tx, host, competitionId);
    return {
      x: x!,
      answer: await putCategories(tx, actorId ?? host.ownerId, competitionId, [
        { ...x!, feeState: "stated", feeWaves: [{ amount: 50_000, endsOn: null }] },
      ]),
    };
  };

  it("takes the owner's save once every gate is met and records no acknowledgement", async () => {
    await inRollback(async (tx) => {
      const host = await seedHost(tx);
      const competitionId = await createDraft(tx, host);

      const { x, answer } = await savePaidX(tx, host, competitionId);

      const acknowledgements = await tx
        .select({ id: financeFeeDisclosureAcknowledgements.id })
        .from(financeFeeDisclosureAcknowledgements)
        .where(eq(financeFeeDisclosureAcknowledgements.competitionId, competitionId));
      const waves = await waveRowsOf(tx, x.id);
      expect({
        status: answer.status,
        waves: waves.map((wave) => ({
          position: wave.position,
          amount: wave.amount,
          endsOn: wave.endsOn,
        })),
        acknowledgements,
      }).toEqual({
        status: 200,
        waves: [{ position: 0, amount: 50_000, endsOn: null }],
        acknowledgements: [],
      });
    });
  });

  it("refuses an institution that is not verified", async () => {
    await inRollback(async (tx) => {
      const host = await seedHost(tx, { verified: false });
      const competitionId = await createDraft(tx, host);

      const { x, answer } = await savePaidX(tx, host, competitionId);

      expect({ status: answer.status, code: errorOf(answer).code }).toEqual({
        status: 422,
        code: "competition_institution_not_verified",
      });
      expect(await waveRowsOf(tx, x.id)).toEqual([]);
    });
  });

  it("refuses an institution with no payment instructions", async () => {
    await inRollback(async (tx) => {
      const host = await seedHost(tx, { instructions: false });
      const competitionId = await createDraft(tx, host);

      const { x, answer } = await savePaidX(tx, host, competitionId);

      expectRefusal(answer, {
        status: 409,
        code: "payment_instructions_missing",
        message:
          "Informasi pembayaran institusi belum diisi. Pemilik institusi mengisinya di Pengaturan.",
      });
      expect(await waveRowsOf(tx, x.id)).toEqual([]);
    });
  });

  it("refuses an institution with no fee rule in force", async () => {
    await inRollback(async (tx) => {
      const host = await seedHost(tx, { feeRule: false });
      const competitionId = await createDraft(tx, host);

      const { x, answer } = await savePaidX(tx, host, competitionId);

      expectRefusal(answer, {
        status: 422,
        code: "fee_rule_not_in_force",
        message:
          "Tarif layanan Lombakita belum dikonfigurasi, sehingga pendaftaran berbayar belum dapat diaktifkan. Hubungi tim Lombakita.",
      });
      expect(await waveRowsOf(tx, x.id)).toEqual([]);
    });
  });

  it("takes a staff member's save of fee waves and of a title", async () => {
    await inRollback(async (tx) => {
      const host = await seedHost(tx);
      const competitionId = await createDraft(tx, host);

      const saved = await savePaidX(tx, host, competitionId, host.staffId);
      const waves = await waveRowsOf(tx, saved.x.id);
      expect({
        status: saved.answer.status,
        waves: waves.map((wave) => ({ position: wave.position, amount: wave.amount })),
      }).toEqual({ status: 200, waves: [{ position: 0, amount: 50_000 }] });

      const titled = await putCategories(tx, host.staffId, competitionId, [
        { ...saved.x, title: "Judul dari staf" },
      ]);
      const [row] = await categoryRowsOf(tx, competitionId);
      expect({ status: titled.status, title: row!.title }).toEqual({
        status: 200,
        title: "Judul dari staf",
      });
    });
  });

  it("an institution member cannot write fee waves", async () => {
    await inRollback(async (tx) => {
      const host = await seedHost(tx);
      const competitionId = await createDraft(tx, host);
      const memberId = await seedUser(tx, "member");
      await tx.insert(institutionMemberships).values({
        institutionId: host.institutionId,
        userId: memberId,
        membershipRole: "institution_member",
        status: "active",
      });

      const refused = await savePaidX(tx, host, competitionId, memberId);

      expect({ status: refused.answer.status, code: errorOf(refused.answer).code }).toEqual({
        status: 403,
        code: "forbidden",
      });
      expect(await waveRowsOf(tx, refused.x.id)).toEqual([]);
    });
  });

  it("refuses a draft that holds a registration that is not cancelled", async () => {
    await inRollback(async (tx) => {
      const host = await seedHost(tx);
      const competitionId = await createDraft(tx, host);
      const [x] = await cabangOf(tx, host, competitionId);
      await plantRegistration(tx, competitionId, x!.id, "confirmed");

      const { answer } = await savePaidX(tx, host, competitionId);

      expectRefusal(answer, {
        status: 409,
        code: "competition_fee_blocked_active_registrations",
        message: DRAFT_PRICE_HELD_BY_REGISTRATIONS_REASON,
        fields: ["categories.0.feeWaves"],
      });
      expect(await waveRowsOf(tx, x!.id)).toEqual([]);
    });
  });
});

describe.skipIf(skipWithoutDatabase)("the prize editor of one cabang", () => {
  const prizesOf = (answer: Answer): string[] =>
    (answer.body.prizes as Array<{ title: string }>).map((prize) => prize.title);

  it("writes and reads the prizes of one cabang", async () => {
    await inRollback(async (tx) => {
      const host = await seedHost(tx);
      const competitionId = await createDraft(tx, host);
      const [x] = await cabangOf(tx, host, competitionId);
      const [, y] = await saveOk(tx, host, competitionId, [x!, newCabang("Fisika")]);
      await putPrizes(tx, host.ownerId, competitionId, x!.id, [
        { title: "Juara satu X", isCertificate: true },
        { title: "Juara dua X", isCertificate: true },
      ]);
      await putPrizes(tx, host.ownerId, competitionId, y!.id, [
        { title: "Juara satu Y", isCertificate: true },
      ]);

      const readX = await getPrizes(tx, host.ownerId, competitionId, x!.id);
      const readY = await getPrizes(tx, host.ownerId, competitionId, y!.id);

      expect({ x: prizesOf(readX), y: prizesOf(readY) }).toEqual({
        x: ["Juara satu X", "Juara dua X"],
        y: ["Juara satu Y"],
      });
    });
  });

  it("refuses a cabang of another competition and leaves its prizes unchanged", async () => {
    await inRollback(async (tx) => {
      const hostA = await seedHost(tx);
      const hostB = await seedHost(tx);
      const competitionA = await createDraft(tx, hostA);
      const competitionB = await createDraft(tx, hostB, { title: "Lomba Pihak B" });
      const [cabangB] = await cabangOf(tx, hostB, competitionB);
      await putPrizes(tx, hostB.ownerId, competitionB, cabangB!.id, [
        { title: "Hadiah B satu", isCertificate: true },
        { title: "Hadiah B dua", isCertificate: true },
      ]);

      const answer = await putPrizes(tx, hostA.ownerId, competitionA, cabangB!.id, [
        { title: "Hadiah sisipan", isCertificate: true },
      ]);

      expectRefusal(answer, {
        status: 404,
        code: "competition_category_not_found",
        message: NOT_FOUND_MESSAGE,
        fields: ["categoryId"],
      });
      expect(await prizeTitlesOf(tx, cabangB!.id)).toEqual(["Hadiah B satu", "Hadiah B dua"]);
    });
  });

  it("refuses a request that names no cabang", async () => {
    await inRollback(async (tx) => {
      const host = await seedHost(tx);
      const competitionId = await createDraft(tx, host);

      const written = await putPrizes(tx, host.ownerId, competitionId, null, [
        { title: "Juara satu", isCertificate: true },
      ]);
      const read = await getPrizes(tx, host.ownerId, competitionId, null);

      for (const answer of [written, read]) {
        expectRefusal(answer, {
          status: 404,
          code: "competition_category_not_found",
          message: NOT_FOUND_MESSAGE,
          fields: ["categoryId"],
        });
      }
    });
  });

  it("holds at most 20 prizes per cabang", async () => {
    await inRollback(async (tx) => {
      const host = await seedHost(tx);
      const competitionId = await createDraft(tx, host);
      const [x] = await cabangOf(tx, host, competitionId);
      const [, y] = await saveOk(tx, host, competitionId, [x!, newCabang("Fisika")]);
      const prizes = (count: number) =>
        Array.from({ length: count }, (_, index) => ({
          title: `Hadiah ${index + 1}`,
          isCertificate: true,
        }));

      const tooMany = await putPrizes(tx, host.ownerId, competitionId, x!.id, prizes(21));
      const forX = await putPrizes(tx, host.ownerId, competitionId, x!.id, prizes(20));
      const forY = await putPrizes(tx, host.ownerId, competitionId, y!.id, prizes(20));

      expectRefusal(tooMany, {
        status: 400,
        code: "competition_prizes_invalid_value",
        message: "A competition may have at most 20 prizes",
      });
      expect({
        forX: forX.status,
        forY: forY.status,
        storedX: (await prizeTitlesOf(tx, x!.id)).length,
        storedY: (await prizeTitlesOf(tx, y!.id)).length,
      }).toEqual({ forX: 200, forY: 200, storedX: 20, storedY: 20 });
    });
  });
});

describe.skipIf(skipWithoutDatabase)("a published cabang follows today's edit rules", () => {
  const withChange = (cabang: StoredCabang, change: CabangRequest): CabangRequest => ({
    ...cabang,
    ...change,
  });

  it("refuses a changed mode and a raised minimum as immutable", async () => {
    await inRollback(async (tx) => {
      const host = await seedHost(tx);
      const { competitionId, biologi, fisika } = await publishedWithTwoCabang(tx, host);

      const mode = await putCategories(tx, host.ownerId, competitionId, [
        biologi,
        withChange(fisika, { mode: "both" }),
      ]);
      const minimum = await putCategories(tx, host.ownerId, competitionId, [
        biologi,
        withChange(fisika, { minimumParticipantEntries: 4 }),
      ]);

      expectRefusal(mode, {
        status: 422,
        code: "competition_field_immutable",
        message: "Cannot modify immutable field(s) on a published competition: mode",
        fields: ["categories.1.mode"],
      });
      expectRefusal(minimum, {
        status: 422,
        code: "competition_field_immutable",
        message:
          "Minimum peserta hanya bisa diturunkan, dan hanya sebelum pendaftaran cabang ditutup.",
        fields: ["categories.1.minimumParticipantEntries"],
      });
    });
  });

  it("refuses a raised team minimum and a lowered team maximum before writing", async () => {
    await inRollback(async (tx) => {
      const host = await seedHost(tx);
      const { competitionId, biologi, fisika } = await publishedWithTwoCabang(tx, host);
      const before = await categoryRowsOf(tx, competitionId);

      const raisedMinimum = await putCategories(tx, host.ownerId, competitionId, [
        biologi,
        withChange(fisika, { minTeamSize: 3 }),
      ]);
      const loweredMaximum = await putCategories(tx, host.ownerId, competitionId, [
        biologi,
        withChange(fisika, { maxTeamSize: 3 }),
      ]);

      expectRefusal(raisedMinimum, {
        status: 422,
        code: "competition_post_publish_blocked",
        message: "Cannot apply edit: minTeamSize cannot move this way after publish",
        fields: ["categories.1.minTeamSize"],
      });
      expectRefusal(loweredMaximum, {
        status: 422,
        code: "competition_post_publish_blocked",
        message: "Cannot apply edit: maxTeamSize cannot move this way after publish",
        fields: ["categories.1.maxTeamSize"],
      });
      expect(await categoryRowsOf(tx, competitionId)).toEqual(before);
    });
  });

  it("reads a team minimum of 1 as the reader does", async () => {
    await inRollback(async (tx) => {
      const host = await seedHost(tx);
      const { competitionId, biologi, fisika } = await publishedWithTwoCabang(tx, host);

      const answer = await putCategories(tx, host.ownerId, competitionId, [
        biologi,
        withChange(fisika, { minTeamSize: 1 }),
      ]);

      expectRefusal(answer, {
        status: 400,
        code: "competition_invalid_value",
        message: "team mode requires minTeamSize >= 2",
        fields: ["categories.1.minTeamSize"],
      });
    });
  });

  it("saves a raised team maximum and announces it once", async () => {
    await inRollback(async (tx) => {
      const host = await seedHost(tx);
      const { competitionId, biologi, fisika } = await publishedWithTwoCabang(tx, host);

      const answer = await putCategories(tx, host.ownerId, competitionId, [
        biologi,
        withChange(fisika, { maxTeamSize: 5 }),
      ]);

      const rows = await categoryRowsOf(tx, competitionId);
      expect({ status: answer.status, maxTeamSize: rows[1]!.maxTeamSize }).toEqual({
        status: 200,
        maxTeamSize: 5,
      });
      expect(batchSpies.recordCabangEditNotices).toHaveBeenCalledTimes(1);
      expect(batchSpies.recordCabangEditNotices).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          competitionId,
          categoryId: fisika.id,
          changedFields: ["maxTeamSize"],
        }),
        expect.any(Date),
      );
    });
  });

  it("refuses a later close outside the date check", async () => {
    await inRollback(async (tx) => {
      const host = await seedHost(tx);
      const { competitionId, biologi, fisika } = await publishedWithTwoCabang(tx, host);
      const before = await categoryRowsOf(tx, competitionId);

      const answer = await putCategories(tx, host.ownerId, competitionId, [
        biologi,
        withChange(fisika, { registrationEnd: { date: dateAfter(4), time: null } }),
      ]);

      expectRefusal(answer, {
        status: 422,
        code: "competition_post_publish_blocked",
        message: "Cannot apply edit: registrationEndAt cannot move this way after publish",
        fields: ["categories.1.registrationEnd"],
      });
      expect(await categoryRowsOf(tx, competitionId)).toEqual(before);
    });
  });

  it("holds a later close while a transfer of that cabang awaits review, and not for another cabang", async () => {
    await inRollback(async (tx) => {
      const host = await seedHost(tx);
      const { competitionId, biologi, fisika } = await publishedWithTwoCabang(tx, host);
      await markWaitingForDateCheck(tx, competitionId);
      await plantPendingProof(tx, host, competitionId, fisika.id);
      const later = { registrationEnd: { date: dateAfter(4), time: null } };

      const held = await putCategories(tx, host.ownerId, competitionId, [
        biologi,
        withChange(fisika, later),
      ]);
      const other = await putCategories(tx, host.ownerId, competitionId, [
        withChange(biologi, { registrationEnd: { date: dateAfter(2), time: null } }),
        fisika,
      ]);

      expectRefusal(held, {
        status: 409,
        code: "competition_close_waits_for_transfer_review",
        message: CLOSE_WAITS_FOR_TRANSFER_REVIEW_REASON,
        fields: ["categories.1.registrationEnd"],
      });
      expect(other.status).toBe(200);
    });
  });

  it("moves a cabang close when the proof under review sits on another cabang, and the competition close follows the later cabang", async () => {
    await inRollback(async (tx) => {
      const host = await seedHost(tx);
      const { competitionId, biologi, fisika } = await publishedWithTwoCabang(tx, host);
      await markWaitingForDateCheck(tx, competitionId);
      await plantPendingProof(tx, host, competitionId, biologi.id);

      const answer = await putCategories(tx, host.ownerId, competitionId, [
        biologi,
        withChange(fisika, { registrationEnd: { date: dateAfter(4), time: null } }),
      ]);

      const competition = await competitionRowOf(tx, competitionId);
      expect({ status: answer.status, close: competition.registrationEndAt }).toEqual({
        status: 200,
        close: wibInstantOf(4, END_OF_DAY),
      });
    });
  });

  it("refuses a cleared audience", async () => {
    await inRollback(async (tx) => {
      const host = await seedHost(tx);
      const { competitionId, biologi, fisika } = await publishedWithTwoCabang(tx, host);

      const answer = await putCategories(tx, host.ownerId, competitionId, [
        biologi,
        withChange(fisika, { audience: [] }),
      ]);

      expect({
        status: answer.status,
        code: errorOf(answer).code,
        fields: errorOf(answer).details?.fields,
      }).toEqual({
        status: 422,
        code: "competition_publish_validation_failed",
        fields: ["categories.1.audience"],
      });
    });
  });

  it("refuses a submission deadline at the event start", async () => {
    await inRollback(async (tx) => {
      const host = await seedHost(tx);
      const { competitionId, biologi, fisika } = await publishedWithTwoCabang(tx, host);
      const atEventStart = { submissionDeadline: { date: dateAfter(5), time: "10:00" } };

      const answer = await putCategories(tx, host.ownerId, competitionId, [
        biologi,
        withChange(fisika, atEventStart),
      ]);

      expectRefusal(answer, {
        status: 400,
        code: "competition_invalid_value",
        message:
          "Batas pengumpulan karya harus setelah lomba dimulai dan paling lambat saat lomba berakhir.",
        fields: ["categories.1.submissionDeadline"],
      });
    });
  });

  it("moves a submission deadline either way before the event and announces it as the event end", async () => {
    await inRollback(async (tx) => {
      const host = await seedHost(tx);
      const { competitionId, biologi, fisika } = await publishedWithTwoCabang(tx, host);

      const answer = await putCategories(tx, host.ownerId, competitionId, [
        biologi,
        withChange(fisika, { submissionDeadline: { date: dateAfter(5), time: "18:00" } }),
      ]);

      const rows = await categoryRowsOf(tx, competitionId);
      expect({ status: answer.status, deadline: rows[1]!.submissionDeadlineAt }).toEqual({
        status: 200,
        deadline: wibInstantOf(5, "18:00"),
      });
      expect(batchSpies.recordCabangEditNotices).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          competitionId,
          categoryId: fisika.id,
          changedFields: ["eventEndAt"],
        }),
        expect.any(Date),
      );
    });
  });

  describe("once the event has begun", () => {
    // Planted directly: the event started yesterday and every cabang closed before it.
    const startEventYesterday = async (tx: Database, competitionId: string) => {
      const now = Date.now();
      await tx
        .update(competitions)
        .set({
          registrationStartAt: new Date(now - 40 * DAY_MS),
          registrationEndAt: new Date(now - 10 * DAY_MS),
          eventStartAt: new Date(now - DAY_MS),
        })
        .where(eq(competitions.id, competitionId));
      await tx
        .update(competitionCategories)
        .set({ registrationEndAt: new Date(now - 10 * DAY_MS), registrationEndHasTime: true })
        .where(eq(competitionCategories.competitionId, competitionId));
      return now;
    };

    it("refuses an earlier submission deadline", async () => {
      await inRollback(async (tx) => {
        const host = await seedHost(tx);
        const { competitionId } = await publishedWithTwoCabang(tx, host);
        const now = await startEventYesterday(tx, competitionId);
        const [biologi, fisika] = await cabangOf(tx, host, competitionId);
        const earlier = dateAndTimeOf(new Date(now + DAY_MS), true);

        const answer = await putCategories(tx, host.ownerId, competitionId, [
          biologi!,
          withChange(fisika!, { submissionDeadline: earlier }),
        ]);

        expectRefusal(answer, {
          status: 422,
          code: "competition_post_publish_blocked",
          message: "Cannot apply edit: eventEndAt cannot move this way after publish",
          fields: ["categories.1.submissionDeadline"],
        });
      });
    });

    it("takes a later submission deadline", async () => {
      await inRollback(async (tx) => {
        const host = await seedHost(tx);
        const { competitionId } = await publishedWithTwoCabang(tx, host);
        await startEventYesterday(tx, competitionId);
        const [biologi, fisika] = await cabangOf(tx, host, competitionId);

        const answer = await putCategories(tx, host.ownerId, competitionId, [
          biologi!,
          withChange(fisika!, { submissionDeadline: { date: dateAfter(7), time: "09:00" } }),
        ]);

        expect(answer.status).toBe(200);
        expect(batchSpies.recordCabangEditNotices).toHaveBeenCalledWith(
          expect.anything(),
          expect.objectContaining({
            competitionId,
            categoryId: fisika!.id,
            changedFields: ["eventEndAt"],
          }),
          expect.any(Date),
        );
      });
    });
  });
});

describe.skipIf(skipWithoutDatabase)("the competition PATCH and the cabang-owned fields", () => {
  // A new mode comes with the team sizes the patch parse works out for it, so those are refused too.
  const PATCHES: Array<[string, Record<string, unknown>, string[]]> = [
    [
      "registrationEndAt",
      { registrationEndAt: wibInstantOf(2, "10:00").toISOString() },
      ["registrationEndAt"],
    ],
    [
      "resultAnnouncementAt",
      { resultAnnouncementAt: wibInstantOf(12, "10:00").toISOString() },
      ["resultAnnouncementAt"],
    ],
    ["mode", { mode: "both" }, ["mode", "minTeamSize", "maxTeamSize"]],
    ["minTeamSize", { minTeamSize: 3 }, ["minTeamSize"]],
    ["maxTeamSize", { maxTeamSize: 5 }, ["maxTeamSize"]],
    ["minimumParticipantEntries", { minimumParticipantEntries: 6 }, ["minimumParticipantEntries"]],
  ];

  it.each(PATCHES)(
    "refuses a changed %s and keeps the competition close at the latest cabang close",
    async (_field, body, fields) => {
      await inRollback(async (tx) => {
        const host = await seedHost(tx);
        const competitionId = await createDraft(tx, host, {
          mode: "team",
          minTeamSize: 2,
          maxTeamSize: 3,
          minimumParticipantEntries: 5,
        });
        const [x] = await cabangOf(tx, host, competitionId);
        const before = await competitionRowOf(tx, competitionId);

        const answer = await patchCompetition(tx, host.ownerId, competitionId, body);

        expectRefusal(answer, {
          status: 409,
          code: "competition_field_owned_by_category",
          message: "Pengaturan ini diatur per cabang. Ubah lewat bagian Cabang lomba.",
          fields,
        });
        const after = await competitionRowOf(tx, competitionId);
        const [row] = await categoryRowsOf(tx, competitionId);
        expect(after.registrationEndAt).toEqual(before.registrationEndAt);
        expect(after.registrationEndAt).toEqual(row!.registrationEndAt);
        expect(row!.id).toBe(x!.id);
      });
    },
  );

  it("passes a patch that resends every stored value with a new description", async () => {
    await inRollback(async (tx) => {
      const host = await seedHost(tx);
      const competitionId = await createDraft(tx, host, {
        mode: "team",
        minTeamSize: 2,
        maxTeamSize: 3,
        minimumParticipantEntries: 5,
      });
      const stored = await competitionRowOf(tx, competitionId);

      const answer = await patchCompetition(tx, host.ownerId, competitionId, {
        registrationEndAt: stored.registrationEndAt!.toISOString(),
        resultAnnouncementAt: stored.resultAnnouncementAt!.toISOString(),
        mode: stored.mode,
        minTeamSize: stored.minTeamSize,
        maxTeamSize: stored.maxTeamSize,
        minimumParticipantEntries: stored.minimumParticipantEntries,
        description: "Deskripsi baru untuk lomba ini.",
      });

      const after = await competitionRowOf(tx, competitionId);
      expect({ status: answer.status, description: after.description }).toEqual({
        status: 200,
        description: "Deskripsi baru untuk lomba ini.",
      });
    });
  });
});

describe.skipIf(skipWithoutDatabase)("a staff save under the participation lock", () => {
  it("waits behind a proof of that cabang that commits while it waits for the lock", async () => {
    await inRollback(async (tx) => {
      const host = await seedHost(tx);
      const { competitionId, biologi, fisika } = await publishedWithTwoCabang(tx, host);
      await markWaitingForDateCheck(tx, competitionId);
      const closeBefore = (await categoryRowsOf(tx, competitionId))[1]!.registrationEndAt;
      const racingTx = withWriteBeforeParticipationLock(tx, () =>
        plantPendingProof(tx, host, competitionId, fisika.id),
      );

      const answer = await putCategories(racingTx, host.staffId, competitionId, [
        biologi,
        { ...fisika, registrationEnd: { date: dateAfter(4), time: null } },
      ]);

      expectRefusal(answer, {
        status: 409,
        code: "competition_close_waits_for_transfer_review",
        message: CLOSE_WAITS_FOR_TRANSFER_REVIEW_REASON,
      });
      expect((await categoryRowsOf(tx, competitionId))[1]!.registrationEndAt).toEqual(closeBefore);
    });
  });
});

// ── Registrations and teams made through the routes ──────────────────────────────────────────
// The four-cabang competition, and the routes a candidate and a captain use, so the guards of the
// cabang save are shown against rows the production writers made.

type Candidate = { id: string; email: string };

const seedCandidate = async (tx: Database, label: string): Promise<Candidate> => {
  const id = uniqueSuffix();
  const email = `cabang_${label}_${id}@example.test`.toLowerCase();
  const [user] = await tx
    .insert(users)
    .values({
      email,
      username: `cabang_${label}_${id}`.toLowerCase(),
      emailVerified: new Date(),
      candidateVerifiedAt: new Date(),
    })
    .returning({ id: users.id });
  return { id: user!.id, email };
};

const createFourCabangDraft = async (tx: Database, host: Host): Promise<string> => {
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

const fixtureCabang = (title: string, overrides: CabangRequest = {}): CabangRequest =>
  newCabang(title, {
    registrationEnd: { date: dateAfter(15), time: null },
    submissionDeadline: { date: dateAfter(24), time: null },
    resultAnnouncement: { date: dateAfter(27), time: null },
    ...overrides,
  });

type FourCabang = {
  competitionId: string;
  biologi: StoredCabang;
  matematika: StoredCabang;
  kimia: StoredCabang;
  fisika: StoredCabang;
};

// The four-cabang competition, published. The cabang named by `paidCabangTitle` carries one wave of
// Rp50.000 that holds until its close, saved with the other cabang before the competition is
// published with the fee acknowledgement.
const publishedFourCabang = async (
  tx: Database,
  host: Host,
  paidCabangTitle: string | null = null,
): Promise<FourCabang> => {
  const competitionId = await createFourCabangDraft(tx, host);
  const feeOf = (title: string): CabangRequest =>
    title === paidCabangTitle
      ? { feeState: "stated", feeWaves: [{ amount: 50_000, endsOn: null }] }
      : {};
  const [first] = await cabangOf(tx, host, competitionId);
  const saved = await saveOk(tx, host, competitionId, [
    {
      ...first!,
      ...fixtureCabang("Biologi", {
        registrationEnd: { date: dateAfter(10), time: null },
        ...feeOf("Biologi"),
      }),
    },
    fixtureCabang("Matematika", {
      mode: "both",
      minTeamSize: null,
      maxTeamSize: 3,
      ...feeOf("Matematika"),
    }),
    fixtureCabang("Kimia", {
      mode: "team",
      minTeamSize: 2,
      maxTeamSize: 3,
      registrationEnd: { date: dateAfter(12), time: null },
      ...feeOf("Kimia"),
    }),
    fixtureCabang("Fisika", { mode: "team", minTeamSize: 3, maxTeamSize: 4, ...feeOf("Fisika") }),
  ]);
  const byTitle = (title: string): StoredCabang => saved.find((cabang) => cabang.title === title)!;
  const published = await publish(tx, host, competitionId, paidCabangTitle !== null);
  expect(published.status).toBe(200);
  enqueueSpies.enqueueCompetitionEdited.mockClear();
  batchSpies.recordCabangEditNotices.mockClear();
  batchSpies.recordCompetitionWideEditNotices.mockClear();
  return {
    competitionId,
    biologi: byTitle("Biologi"),
    matematika: byTitle("Matematika"),
    kimia: byTitle("Kimia"),
    fisika: byTitle("Fisika"),
  };
};

const registerViaRoute = async (
  tx: Database,
  candidateId: string,
  competitionId: string,
  categoryId: string,
): Promise<Answer> => {
  stageActor(tx, candidateId);
  const response = await registerRoute(
    new Request(`https://lombakita.test/api/v1/competitions/${competitionId}/registrations`, {
      method: "POST",
      headers: { "content-type": "application/json", "X-Expected-User-Id": candidateId },
      body: JSON.stringify({ categoryId }),
    }),
    { params: Promise.resolve({ competitionId }) },
  );
  return answerOf(response);
};

const createTeamViaRoute = async (
  tx: Database,
  captainId: string,
  competitionId: string,
  name: string,
  categoryId: string,
): Promise<Answer> => {
  stageActor(tx, captainId);
  const response = await createTeamRoute(
    new Request(`https://lombakita.test/api/v1/competitions/${competitionId}/teams`, {
      method: "POST",
      headers: { "content-type": "application/json", "X-Expected-User-Id": captainId },
      body: JSON.stringify({ name, categoryId }),
    }),
    { params: Promise.resolve({ competitionId }) },
  );
  return answerOf(response);
};

// An invite made through the invitations route, returning its id.
const inviteViaRoute = async (
  tx: Database,
  captainId: string,
  teamId: string,
  invitee: Candidate,
): Promise<string> => {
  stageActor(tx, captainId);
  const response = await inviteRoute(
    new Request(`https://lombakita.test/api/v1/teams/${teamId}/invitations`, {
      method: "POST",
      headers: { "content-type": "application/json", "X-Expected-User-Id": captainId },
      body: JSON.stringify({ invitedIdentifier: invitee.email }),
    }),
    { params: Promise.resolve({ teamId }) },
  );
  const answer = await answerOf(response);
  expect(answer.status).toBe(201);
  return (answer.body.invitation as { id: string }).id;
};

const invitationExpiryOf = async (tx: Database, invitationId: string): Promise<number> => {
  const [row] = await tx
    .select({ expiresAt: teamInvitations.expiresAt })
    .from(teamInvitations)
    .where(eq(teamInvitations.id, invitationId));
  return row!.expiresAt.getTime();
};

const closeOfCabang = async (tx: Database, categoryId: string): Promise<Date | null> => {
  const [row] = await tx
    .select({ registrationEndAt: competitionCategories.registrationEndAt })
    .from(competitionCategories)
    .where(eq(competitionCategories.id, categoryId));
  return row!.registrationEndAt;
};

describe.skipIf(skipWithoutDatabase)("the cabang save against rows the routes wrote", () => {
  it("V12-1 a draft save refuses to drop a cabang that a registration or a team made through the routes references", async () => {
    await inRollback(async (tx) => {
      const host = await seedHost(tx);
      const fixture = await publishedFourCabang(tx, host);
      const registrant = await seedCandidate(tx, "registrant");
      const captain = await seedCandidate(tx, "captain");
      const registered = await registerViaRoute(
        tx,
        registrant.id,
        fixture.competitionId,
        fixture.biologi.id,
      );
      const created = await createTeamViaRoute(
        tx,
        captain.id,
        fixture.competitionId,
        "Tim Garuda",
        fixture.fisika.id,
      );
      expect([registered.status, created.status]).toEqual([201, 201]);
      await unpublishCompetition(host.ownerId, fixture.competitionId, tx);
      const stored = await cabangOf(tx, host, fixture.competitionId);
      const expected = {
        status: 409,
        code: "competition_category_referenced",
        message:
          "Cabang ini sudah punya pendaftar, tim, atau persetujuan biaya, jadi tidak bisa dihapus.",
      };

      const withoutBiologi = await putCategories(
        tx,
        host.ownerId,
        fixture.competitionId,
        stored.filter((cabang) => cabang.id !== fixture.biologi.id),
      );
      const withoutFisika = await putCategories(
        tx,
        host.ownerId,
        fixture.competitionId,
        stored.filter((cabang) => cabang.id !== fixture.fisika.id),
      );

      expectRefusal(withoutBiologi, expected);
      expectRefusal(withoutFisika, expected);
      const rows = await categoryRowsOf(tx, fixture.competitionId);
      expect(rows.map((row) => row.id)).toEqual(stored.map((cabang) => cabang.id));
      expect(rows).toHaveLength(4);
    });
  });

  it("V12-2 a close move waits for a transfer of its own cabang made through the routes", async () => {
    await inRollback(async (tx) => {
      const host = await seedHost(tx);
      const fixture = await publishedFourCabang(tx, host, "Matematika");
      const candidate = await seedCandidate(tx, "candidate");
      const registered = await registerViaRoute(
        tx,
        candidate.id,
        fixture.competitionId,
        fixture.matematika.id,
      );
      expect(registered.status).toBe(201);
      const registrationId = (registered.body.registration as { id: string }).id;
      const [payment] = await tx
        .select({ id: financePayments.id })
        .from(financePayments)
        .where(eq(financePayments.competitionRegistrationId, registrationId));
      await submitManualPaymentProof(
        {
          paymentId: payment!.id,
          submittedByUserId: candidate.id,
          r2Key: `payment-proofs/${fixture.competitionId}/${payment!.id}/${randomUUID()}`,
          originalFileName: "bukti.jpg",
        },
        tx,
      );
      await markWaitingForDateCheck(tx, fixture.competitionId);
      const matematikaCloseBefore = await closeOfCabang(tx, fixture.matematika.id);
      const stored = await cabangOf(tx, host, fixture.competitionId);
      const withClose = (cabangId: string, days: number): CabangRequest[] =>
        stored.map((cabang) =>
          cabang.id === cabangId
            ? { ...cabang, registrationEnd: { date: dateAfter(days), time: null } }
            : cabang,
        );

      const held = await putCategories(
        tx,
        host.ownerId,
        fixture.competitionId,
        withClose(fixture.matematika.id, 16),
      );
      const other = await putCategories(
        tx,
        host.ownerId,
        fixture.competitionId,
        withClose(fixture.biologi.id, 11),
      );

      expectRefusal(held, {
        status: 409,
        code: "competition_close_waits_for_transfer_review",
        message: CLOSE_WAITS_FOR_TRANSFER_REVIEW_REASON,
      });
      expect(await closeOfCabang(tx, fixture.matematika.id)).toEqual(matematikaCloseBefore);
      expect(other.status).toBe(200);
      expect(await closeOfCabang(tx, fixture.biologi.id)).toEqual(wibInstantOf(11, END_OF_DAY));
    });
  });

  it("M1 moves the open invites of a cabang's teams to that cabang's new close", async () => {
    await inRollback(async (tx) => {
      const host = await seedHost(tx);
      const fixture = await publishedFourCabang(tx, host);
      const kimiaCaptain = await seedCandidate(tx, "kimiacaptain");
      const fisikaCaptain = await seedCandidate(tx, "fisikacaptain");
      const invitedToKimia = await seedCandidate(tx, "tokimia");
      const invitedToFisika = await seedCandidate(tx, "tofisika");
      const kimiaTeam = await createTeamViaRoute(
        tx,
        kimiaCaptain.id,
        fixture.competitionId,
        "Tim Kimia",
        fixture.kimia.id,
      );
      const fisikaTeam = await createTeamViaRoute(
        tx,
        fisikaCaptain.id,
        fixture.competitionId,
        "Tim Fisika",
        fixture.fisika.id,
      );
      const kimiaInvitation = await inviteViaRoute(
        tx,
        kimiaCaptain.id,
        (kimiaTeam.body.team as { id: string }).id,
        invitedToKimia,
      );
      const fisikaInvitation = await inviteViaRoute(
        tx,
        fisikaCaptain.id,
        (fisikaTeam.body.team as { id: string }).id,
        invitedToFisika,
      );
      await markWaitingForDateCheck(tx, fixture.competitionId);
      const stored = await cabangOf(tx, host, fixture.competitionId);

      const answer = await putCategories(
        tx,
        host.ownerId,
        fixture.competitionId,
        stored.map((cabang) =>
          cabang.id === fixture.kimia.id
            ? { ...cabang, registrationEnd: { date: dateAfter(13), time: null } }
            : cabang,
        ),
      );

      expect(answer.status).toBe(200);
      expect(await invitationExpiryOf(tx, kimiaInvitation)).toBe(
        wibInstantOf(13, END_OF_DAY).getTime(),
      );
      expect(await invitationExpiryOf(tx, fisikaInvitation)).toBe(
        wibInstantOf(15, END_OF_DAY).getTime(),
      );
    });
  });
});
