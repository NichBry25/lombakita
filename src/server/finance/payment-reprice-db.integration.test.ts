// @vitest-environment node
//
// A PAYMENT OWES THE WAVE PRICE IN FORCE WHEN ITS FIRST PROOF IS FILED, AGAINST A REAL POSTGRES.
//
// Every competition is created through createCompetitionDraft, its cabang is written through the
// categories route and it is published through the publish route. A candidate registers through the
// registration service, and a proof is filed, rejected, reopened and verified through the services
// the routes call, with the test transaction as the database and the named moment as the clock.
// Every test runs inside a transaction that is always rolled back, so nothing it seeds survives it.

import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { TransactionRollbackError, and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import type { AuthenticatedSession } from "@/server/auth/access-core";
import * as schema from "@/server/db/schema";
import {
  competitionCategories,
  financeFeeAccruals,
  financeFeeRules,
  financePaymentEvents,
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
  enqueueTeamCancelledBelowMinimum: vi.fn(),
  enqueueTeamJoinReminder: vi.fn(),
  enqueuePaymentProofSubmitted: vi.fn(),
  enqueuePaymentOutcome: vi.fn(),
}));

const storageSpies = vi.hoisted(() => ({
  headObject: vi.fn(),
  deleteObject: vi.fn(),
}));

vi.mock("@/server/async/enqueue", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/async/enqueue")>();
  return { ...actual, ...enqueueSpies };
});

vi.mock("@/server/storage/r2.client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/storage/r2.client")>();
  return {
    ...actual,
    readObjectHead: async () => new Uint8Array([0xff, 0xd8, 0xff]),
    ...storageSpies,
  };
});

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
import { POST as publishRoute } from "@/app/api/v1/institutions/[institutionSlug]/competitions/[competitionId]/publish/route";
import { setCompetitionEligibilityForEditor } from "@/server/competitions/competition-eligibility-service";
import { replaceCompetitionContactsForEditor } from "@/server/competitions/competition-contacts-service";
import {
  createCompetitionDraft,
  updateCompetitionDraft,
} from "@/server/competitions/competition-service";
import { createIndividualRegistration } from "@/server/registrations/registration-service";
import { appendPaymentEvent } from "@/server/finance/payment-service";
import {
  mintManualExpiryEventKey,
  mintManualPaymentEventKey,
} from "@/server/finance/idempotency-key";
import { loadPaymentOwedAmount } from "@/server/finance/payment-owed-amount";
import {
  rejectManualPaymentProof,
  reopenManualPaymentProof,
  submitManualPaymentProof,
  verifyManualPaymentProof,
  voidManualPaymentProof,
} from "@/server/finance/manual-payment-proof-service";
import { loadOrganiserPaymentQueue } from "@/server/finance/organiser-payment-review";
import { loadCandidatePaymentView } from "@/server/finance/candidate-payment-view";
import { loadDisputePaymentDetail, loadDisputePayments } from "@/server/finance/dispute-view";
import {
  loadOpsBarredProofs,
  loadOpsBlockedCompetitions,
} from "@/server/finance/ops-payment-review";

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
  storageSpies.headObject.mockReset();
  storageSpies.headObject.mockResolvedValue({
    sizeBytes: 2048,
    contentType: "image/jpeg",
    lastModified: new Date(),
  });
  storageSpies.deleteObject.mockReset();
  storageSpies.deleteObject.mockResolvedValue(undefined);
});

let seq = 0;
const uniqueSuffix = (): string => `${Date.now().toString(36)}${seq++}`;

const DAY_MS = 24 * 60 * 60 * 1000;

// ── Dates ────────────────────────────────────────────────────────────────────────────────────
// Every date is counted from D0, the WIB calendar date of the run.

const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;
const BASE_DATE = new Date(Date.now() + WIB_OFFSET_MS).toISOString().slice(0, 10);

const dateAfter = (days: number): string =>
  new Date(new Date(`${BASE_DATE}T00:00:00Z`).getTime() + days * DAY_MS).toISOString().slice(0, 10);

const wibInstantOf = (days: number, time: string): Date =>
  new Date(`${dateAfter(days)}T${time}:00+07:00`);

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
      email: `paymentreprice_${label}_${id}@example.test`,
      username: `paymentreprice_${label}_${id}`,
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
      slug: `paymentreprice-inst-${id}`,
      institutionType: "company",
      displayName: `Harga Tagihan ${id}`,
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

type Candidate = { id: string; email: string };

// A candidate no workspace holds.
const seedCandidate = async (tx: Database, label: string): Promise<Candidate> => {
  const id = uniqueSuffix();
  const email = `paymentreprice_${label}_${id}@example.test`.toLowerCase();
  const [user] = await tx
    .insert(users)
    .values({
      email,
      username: `paymentreprice_${label}_${id}`.toLowerCase(),
      emailVerified: new Date(),
      candidateVerifiedAt: new Date(),
    })
    .returning({ id: users.id });
  return { id: user!.id, email };
};

// ── Routes ───────────────────────────────────────────────────────────────────────────────────

type Answer = { status: number; body: Record<string, unknown> };

const answerOf = async (response: Response): Promise<Answer> => ({
  status: response.status,
  body: (await response.json()) as Record<string, unknown>,
});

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

// The owner publishes and acknowledges the fee disclosure of every paid cabang in the same request.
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

// ── Competitions ─────────────────────────────────────────────────────────────────────────────

// A cabang request that passes every rule of a draft and of the publish checklist. Every cabang is
// free unless its overrides say otherwise, with a submission deadline on day 24 and a result
// announcement on day 27.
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

// A competition draft that passes the competition's own part of the publish checklist, created
// through the production path, with a registration window that is open on the run's date.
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
      registrationStartAt: wibInstantOf(-5, "00:00"),
      registrationEndAt: wibInstantOf(6, "10:00"),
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

type Wave = { amount: number; endsOn: string | null };

type PricedCabang = {
  host: Host;
  competitionId: string;
  categoryId: string;
};

// A published competition of one individual cabang, Matematika, with the waves and the close
// (a day offset from D0) the test names. The competition's own fee stays NULL.
const publishedMatematika = async (
  tx: Database,
  waves: Wave[],
  closeDay: number,
): Promise<PricedCabang> => {
  const host = await seedHost(tx);
  const competitionId = await createDraft(tx, host);
  const categoryId = await firstCabangIdOf(tx, competitionId);
  await saveCabang(tx, host, competitionId, [
    {
      id: categoryId,
      ...newCabang("Matematika", {
        mode: "individual",
        registrationEnd: { date: dateAfter(closeDay), time: null },
        feeState: "stated",
        feeWaves: waves,
      }),
    },
  ]);
  const published = await publishAs(tx, host, competitionId);
  expect(published.status).toBe(200);
  return { host, competitionId, categoryId };
};

// ── Registrations, proofs and their rows ─────────────────────────────────────────────────────

type Registrant = {
  candidate: Candidate;
  registrationId: string;
  paymentId: string;
};

// A candidate registers in the cabang at the run's clock, or at the instant the test names.
const registerInMatematika = async (
  tx: Database,
  fixture: PricedCabang,
  label: string,
  at?: Date,
): Promise<Registrant> => {
  const candidate = await seedCandidate(tx, label);
  const registration = await createIndividualRegistration(
    candidate.id,
    fixture.competitionId,
    tx,
    at,
    fixture.categoryId,
  );
  const [payment] = await tx
    .select({ id: financePayments.id })
    .from(financePayments)
    .where(eq(financePayments.competitionRegistrationId, registration.id));
  return { candidate, registrationId: registration.id, paymentId: payment!.id };
};

const proofKeyOf = (fixture: PricedCabang, registrant: Registrant): string =>
  `payment-proofs/${fixture.competitionId}/${registrant.paymentId}/${randomUUID()}`;

const fileProof = (tx: Database, fixture: PricedCabang, registrant: Registrant) =>
  submitManualPaymentProof(
    {
      paymentId: registrant.paymentId,
      submittedByUserId: registrant.candidate.id,
      r2Key: proofKeyOf(fixture, registrant),
      originalFileName: "bukti.jpg",
    },
    tx,
  );

const rejectProof = (
  tx: Database,
  fixture: PricedCabang,
  proofId: string,
  resubmissionAllowed = true,
  rejectedAt = new Date(),
) =>
  rejectManualPaymentProof(
    fixture.host.institutionId,
    fixture.host.ownerId,
    proofId,
    "Nominal tidak sesuai",
    resubmissionAllowed,
    tx,
    rejectedAt,
  );

const reopenProof = (
  tx: Database,
  fixture: PricedCabang,
  registrant: Registrant,
  proofId: string,
  fileName: string,
  at: Date,
) =>
  reopenManualPaymentProof(
    {
      proofId,
      submittedByUserId: registrant.candidate.id,
      r2Key: proofKeyOf(fixture, registrant),
      originalFileName: fileName,
    },
    tx,
    at,
  );

const eventsOf = (tx: Database, paymentId: string, eventType: "repriced" | "succeeded") =>
  tx
    .select()
    .from(financePaymentEvents)
    .where(
      and(
        eq(financePaymentEvents.paymentId, paymentId),
        eq(financePaymentEvents.eventType, eventType),
      ),
    );

const paymentRow = async (tx: Database, paymentId: string) => {
  const [row] = await tx
    .select({ grossAmount: financePayments.grossAmount, dueAt: financePayments.dueAt })
    .from(financePayments)
    .where(eq(financePayments.id, paymentId));
  return row!;
};

const RIDE_WAVES: Wave[] = [
  { amount: 50_000, endsOn: dateAfter(-1) },
  { amount: 75_000, endsOn: null },
];

const HOLDING_WAVES: Wave[] = [
  { amount: 50_000, endsOn: dateAfter(2) },
  { amount: 75_000, endsOn: null },
];

// Three fee periods: 50.000 ended yesterday, 60.000 holds until day 2, 75.000 after it.
const THREE_WAVES: Wave[] = [
  { amount: 50_000, endsOn: dateAfter(-1) },
  { amount: 60_000, endsOn: dateAfter(2) },
  { amount: 75_000, endsOn: null },
];

// RP1's state: the registration was priced before its wave ended, and its proof is filed after.
const registeredBeforeWaveEndedWithProof = async (tx: Database) => {
  const fixture = await publishedMatematika(tx, RIDE_WAVES, 6);
  const registrant = await registerInMatematika(tx, fixture, "a", wibInstantOf(-2, "10:00"));
  const proof = await fileProof(tx, fixture, registrant);
  return { fixture, registrant, proof };
};

// ── The tests ────────────────────────────────────────────────────────────────────────────────

describe.skipIf(skipWithoutDatabase)(
  "a payment owes the wave price when its proof is filed",
  () => {
    it("RP1 a proof filed after the registration's wave ended reprices the payment", async () => {
      await inRollback(async (tx) => {
        const fixture = await publishedMatematika(tx, RIDE_WAVES, 6);
        const registrant = await registerInMatematika(tx, fixture, "a", wibInstantOf(-2, "10:00"));
        const before = await paymentRow(tx, registrant.paymentId);
        expect(before.grossAmount).toBe(50_000);

        const proof = await fileProof(tx, fixture, registrant);

        const repriced = await eventsOf(tx, registrant.paymentId, "repriced");
        expect(repriced).toHaveLength(1);
        const event = repriced[0]!;
        expect(event.amount).toBe(75_000);
        expect(event.currency).toBe("IDR");
        expect(event.actorType).toBe("system");
        expect(event.actorUserId).toBeNull();
        expect(event.reason).toBe(
          "Harga gelombang yang berlaku saat bukti transfer dikirim berbeda dari jumlah tagihan.",
        );
        expect(event.metadata).toEqual({
          categoryId: fixture.categoryId,
          pricedOn: dateAfter(0),
        });
        expect(event.occurredAt.getTime()).toBe(proof.submittedAt.getTime());
        expect(event.idempotencyKey).toBe(`mn:repriced:${proof.id}:0`);

        const after = await paymentRow(tx, registrant.paymentId);
        expect(after.grossAmount).toBe(50_000);
        expect(after.dueAt?.getTime()).toBe(before.dueAt?.getTime());
        expect(await loadPaymentOwedAmount(tx, registrant.paymentId)).toBe(75_000);

        const submittedCalls = enqueueSpies.enqueuePaymentProofSubmitted.mock.calls;
        expect(submittedCalls).toHaveLength(1);
        const payload = submittedCalls[0]![0] as Record<string, unknown>;
        expect(payload.owedAmount).toBe(75_000);
        expect(payload).not.toHaveProperty("grossAmount");
      });
    });

    it("RP2 a proof filed while the registration's wave holds appends no event", async () => {
      await inRollback(async (tx) => {
        const fixture = await publishedMatematika(tx, HOLDING_WAVES, 6);
        const registrant = await registerInMatematika(tx, fixture, "a");

        await fileProof(tx, fixture, registrant);

        expect(await eventsOf(tx, registrant.paymentId, "repriced")).toHaveLength(0);
        expect(await loadPaymentOwedAmount(tx, registrant.paymentId)).toBe(50_000);
      });
    });

    it("RP2b a first proof on its wave's end date is priced by that wave", async () => {
      await inRollback(async (tx) => {
        const waves: Wave[] = [
          { amount: 50_000, endsOn: dateAfter(0) },
          { amount: 75_000, endsOn: null },
        ];
        const fixture = await publishedMatematika(tx, waves, 6);
        const registrant = await registerInMatematika(tx, fixture, "a");

        await fileProof(tx, fixture, registrant);

        expect(await eventsOf(tx, registrant.paymentId, "repriced")).toHaveLength(0);
        expect(await loadPaymentOwedAmount(tx, registrant.paymentId)).toBe(50_000);
      });
    });

    it("RP3 a new proof in a later fee period after a rejection and after a void keeps the amount and adds no repriced event, and the first upload in a later period still adds one", async () => {
      await inRollback(async (tx) => {
        const fixture = await publishedMatematika(tx, THREE_WAVES, 6);
        const registrant = await registerInMatematika(tx, fixture, "a", wibInstantOf(-2, "10:00"));
        const before = await paymentRow(tx, registrant.paymentId);
        expect(before.grossAmount).toBe(50_000);

        const proof = await fileProof(tx, fixture, registrant);

        const afterFirstUpload = await eventsOf(tx, registrant.paymentId, "repriced");
        expect(afterFirstUpload).toHaveLength(1);
        expect(afterFirstUpload[0]!.amount).toBe(60_000);

        const rejectedAt = new Date();
        await rejectProof(tx, fixture, proof.id, true, rejectedAt);
        await reopenProof(
          tx,
          fixture,
          registrant,
          proof.id,
          "bukti-2.jpg",
          wibInstantOf(3, "00:00"),
        );

        expect(await eventsOf(tx, registrant.paymentId, "repriced")).toHaveLength(1);
        expect(await loadPaymentOwedAmount(tx, registrant.paymentId)).toBe(60_000);
        const after = await paymentRow(tx, registrant.paymentId);
        expect(after.grossAmount).toBe(50_000);
        expect(after.dueAt?.getTime()).toBe(rejectedAt.getTime() + DAY_MS);

        await voidManualPaymentProof(fixture.host.ownerId, proof.id, "Salah kirim", tx);
        await reopenProof(
          tx,
          fixture,
          registrant,
          proof.id,
          "bukti-3.jpg",
          wibInstantOf(4, "00:00"),
        );

        expect(await eventsOf(tx, registrant.paymentId, "repriced")).toHaveLength(1);
        expect(await loadPaymentOwedAmount(tx, registrant.paymentId)).toBe(60_000);
      });
    });

    it("RP4 the verified transfer records and accrues the owed amount", async () => {
      await inRollback(async (tx) => {
        const { fixture, registrant, proof } = await registeredBeforeWaveEndedWithProof(tx);

        await verifyManualPaymentProof(
          fixture.host.institutionId,
          fixture.host.ownerId,
          proof.id,
          tx,
        );

        const succeeded = await eventsOf(tx, registrant.paymentId, "succeeded");
        expect(succeeded).toHaveLength(1);
        expect(succeeded[0]!.amount).toBe(75_000);
        expect(succeeded[0]!.currency).toBe("IDR");

        const accruals = await tx
          .select()
          .from(financeFeeAccruals)
          .where(
            and(
              eq(financeFeeAccruals.paymentId, registrant.paymentId),
              eq(financeFeeAccruals.entryType, "accrued"),
            ),
          );
        expect(accruals).toHaveLength(1);
        expect(accruals[0]!.grossAmount).toBe(75_000);
        expect(accruals[0]!.amount).toBe(1_875);
        expect(accruals[0]!.feeBasisPoints).toBe(250);
      });
    });

    it("RP5 after the cabang close the last wave applies", async () => {
      await inRollback(async (tx) => {
        const fixture = await publishedMatematika(tx, RIDE_WAVES, 6);
        const registrant = await registerInMatematika(tx, fixture, "a", wibInstantOf(-2, "10:00"));
        await tx
          .update(competitionCategories)
          .set({ registrationEndAt: wibInstantOf(-1, "10:00") })
          .where(eq(competitionCategories.id, fixture.categoryId));

        await fileProof(tx, fixture, registrant);

        const repriced = await eventsOf(tx, registrant.paymentId, "repriced");
        expect(repriced).toHaveLength(1);
        expect(repriced[0]!.amount).toBe(75_000);
      });
    });

    it("RP6 the owed amount is the latest repriced event", async () => {
      await inRollback(async (tx) => {
        const fixture = await publishedMatematika(tx, THREE_WAVES, 6);
        const registrant = await registerInMatematika(tx, fixture, "a", wibInstantOf(-2, "10:00"));
        const proof = await fileProof(tx, fixture, registrant);
        // A payment can hold more than one repriced event. The ledger is appended to directly for
        // the second one, because only the first upload of a proof prices a payment.
        await appendPaymentEvent(
          { type: "system" },
          {
            paymentId: registrant.paymentId,
            eventType: "repriced",
            occurredAt: new Date(Date.now() + 60_000),
            amount: 75_000,
            currency: "IDR",
            reason: "Harga gelombang berikutnya.",
            idempotencyKey: mintManualPaymentEventKey({
              action: "repriced",
              proofId: proof.id,
              attempt: 1,
            }),
          },
          tx,
        );

        const repriced = await eventsOf(tx, registrant.paymentId, "repriced");
        expect(repriced).toHaveLength(2);
        expect(repriced.map((event) => event.amount).sort()).toEqual([60_000, 75_000]);

        expect(await loadPaymentOwedAmount(tx, registrant.paymentId)).toBe(75_000);
        const queue = await loadOrganiserPaymentQueue(
          fixture.host.institutionId,
          fixture.competitionId,
          tx,
        );
        const row = queue.find((entry) => entry.proofId === proof.id);
        expect(row?.owedAmount).toBe(75_000);
      });
    });

    it("RP6b an event of another type after the repriced one leaves the owed amount", async () => {
      await inRollback(async (tx) => {
        const { registrant } = await registeredBeforeWaveEndedWithProof(tx);
        expect(await loadPaymentOwedAmount(tx, registrant.paymentId)).toBe(75_000);

        await appendPaymentEvent(
          { type: "system" },
          {
            paymentId: registrant.paymentId,
            eventType: "expired",
            occurredAt: new Date(Date.now() + 60_000),
            idempotencyKey: mintManualExpiryEventKey({ paymentId: registrant.paymentId }),
          },
          tx,
        );

        expect(await loadPaymentOwedAmount(tx, registrant.paymentId)).toBe(75_000);
      });
    });

    it("RD1 every reader shows the owed amount", async () => {
      await inRollback(async (tx) => {
        const { fixture, registrant, proof } = await registeredBeforeWaveEndedWithProof(tx);

        const queue = await loadOrganiserPaymentQueue(
          fixture.host.institutionId,
          fixture.competitionId,
          tx,
        );
        expect(queue.find((entry) => entry.proofId === proof.id)?.owedAmount).toBe(75_000);

        const view = await loadCandidatePaymentView(
          registrant.registrationId,
          registrant.candidate.id,
          tx,
        );
        expect(view?.owedAmount).toBe(75_000);

        const disputes = await loadDisputePayments(tx);
        expect(disputes.find((entry) => entry.paymentId === registrant.paymentId)?.owedAmount).toBe(
          75_000,
        );
        const detail = await loadDisputePaymentDetail(registrant.paymentId, tx);
        expect(detail?.owedAmount).toBe(75_000);

        const blocked = await loadOpsBlockedCompetitions(tx);
        const entry = blocked.find(
          (competition) => competition.competitionId === fixture.competitionId,
        );
        expect(
          entry?.proofs.find((blockedProof) => blockedProof.proofId === proof.id)?.owedAmount,
        ).toBe(75_000);

        // The first rejection cannot forbid a new proof, so this proof is rejected and sent again.
        await rejectProof(tx, fixture, proof.id);
        await reopenProof(tx, fixture, registrant, proof.id, "bukti-ulang.jpg", new Date());
        enqueueSpies.enqueuePaymentOutcome.mockClear();
        await rejectProof(tx, fixture, proof.id, false);

        const barred = await loadOpsBarredProofs(tx);
        expect(barred.find((barredProof) => barredProof.proofId === proof.id)?.owedAmount).toBe(
          75_000,
        );
        const outcomeCalls = enqueueSpies.enqueuePaymentOutcome.mock.calls;
        expect(outcomeCalls).toHaveLength(1);
        const outcome = outcomeCalls[0]![0] as Record<string, unknown>;
        expect(outcome.outcome).toBe("rejected");
        expect(outcome.owedAmount).toBe(75_000);
        expect(outcome).not.toHaveProperty("grossAmount");
      });
    });

    it("PN1 the payment page shows today's price and when it rises", async () => {
      await inRollback(async (tx) => {
        const waves: Wave[] = [
          { amount: 50_000, endsOn: dateAfter(1) },
          { amount: 75_000, endsOn: null },
        ];
        const fixture = await publishedMatematika(tx, waves, 6);
        const registrant = await registerInMatematika(tx, fixture, "a");

        const today = await loadCandidatePaymentView(
          registrant.registrationId,
          registrant.candidate.id,
          tx,
          new Date(),
        );
        expect(today?.priceNow).toEqual({
          amount: 50_000,
          rise: { amount: 75_000, on: dateAfter(2) },
        });
        expect(today?.owedAmount).toBe(50_000);

        const later = await loadCandidatePaymentView(
          registrant.registrationId,
          registrant.candidate.id,
          tx,
          wibInstantOf(2, "10:00"),
        );
        expect(later?.priceNow).toEqual({ amount: 75_000, rise: null });

        await fileProof(tx, fixture, registrant);

        const afterProof = await loadCandidatePaymentView(
          registrant.registrationId,
          registrant.candidate.id,
          tx,
          new Date(),
        );
        expect(afterProof?.priceNow).toBeNull();
        expect(afterProof?.owedAmount).toBe(50_000);
      });
    });

    it("PN2 the payment view after a rejection in a later fee period shows the kept amount and no rise", async () => {
      await inRollback(async (tx) => {
        const waves: Wave[] = [
          { amount: 50_000, endsOn: dateAfter(1) },
          { amount: 60_000, endsOn: dateAfter(4) },
          { amount: 75_000, endsOn: null },
        ];
        const fixture = await publishedMatematika(tx, waves, 6);
        const registrant = await registerInMatematika(tx, fixture, "a");
        const proof = await fileProof(tx, fixture, registrant);
        await rejectProof(tx, fixture, proof.id);

        const view = await loadCandidatePaymentView(
          registrant.registrationId,
          registrant.candidate.id,
          tx,
          wibInstantOf(2, "10:00"),
        );

        expect(view?.canResubmitProof).toBe(true);
        expect(view?.owedAmount).toBe(50_000);
        expect(view?.priceNow).toBeNull();
      });
    });
  },
);

describe.skipIf(skipWithoutDatabase)("one page of each held payments list (real database)", () => {
  it("holds one competition and one payer on a page of 1, the next one on page 2", async () => {
    await inRollback(async (tx) => {
      const blockedCompetitionIds: string[] = [];
      const barredProofIds: string[] = [];
      for (let index = 0; index < 2; index += 1) {
        const held = await registeredBeforeWaveEndedWithProof(tx);
        blockedCompetitionIds.push(held.fixture.competitionId);
        const barred = await registeredBeforeWaveEndedWithProof(tx);
        await rejectProof(tx, barred.fixture, barred.proof.id);
        await reopenProof(
          tx,
          barred.fixture,
          barred.registrant,
          barred.proof.id,
          "bukti-ulang.jpg",
          new Date(),
        );
        await rejectProof(tx, barred.fixture, barred.proof.id, false);
        barredProofIds.push(barred.proof.id);
      }
      const wholeBlocked = await loadOpsBlockedCompetitions(tx, { pageSize: 50 });
      const wholeBarred = await loadOpsBarredProofs(tx, { pageSize: 50 });

      const blockedPages = [
        await loadOpsBlockedCompetitions(tx, { pageSize: 1, page: 1 }),
        await loadOpsBlockedCompetitions(tx, { pageSize: 1, page: 2 }),
      ];
      const barredPages = [
        await loadOpsBarredProofs(tx, { pageSize: 1, page: 1 }),
        await loadOpsBarredProofs(tx, { pageSize: 1, page: 2 }),
      ];

      expect(wholeBlocked.map((entry) => entry.competitionId)).toEqual(
        expect.arrayContaining(blockedCompetitionIds),
      );
      expect(wholeBarred.map((entry) => entry.proofId)).toEqual(
        expect.arrayContaining(barredProofIds),
      );
      expect({
        blocked: blockedPages.map((page) => page.map((entry) => entry.competitionId)),
        barred: barredPages.map((page) => page.map((entry) => entry.proofId)),
      }).toEqual({
        blocked: [[wholeBlocked[0]?.competitionId], [wholeBlocked[1]?.competitionId]],
        barred: [[wholeBarred[0]?.proofId], [wholeBarred[1]?.proofId]],
      });
    });
  });
});
