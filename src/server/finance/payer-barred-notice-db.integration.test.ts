// @vitest-environment node
//
// A PAYER WHOM THE ORGANIZER BARRED FROM SENDING A NEW PROOF, measured on a real database.
//
// Every registration, proof, verdict, freeze and void below is built through the real services.

import { randomUUID } from "node:crypto";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { TransactionRollbackError, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "@/server/db/schema";
import {
  candidateProfiles,
  competitions,
  financeFeeRules,
  financePayments,
  institutionMemberships,
  institutionPaymentInstructions,
  institutions,
  users,
} from "@/server/db/schema";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";
import { plantCabangFromCompetition } from "@/server/testing/hosted-cabang-seed";
import type { Database } from "@/server/db/client";
import { loadCandidatePaymentView } from "@/server/finance/candidate-payment-view";
import {
  rejectManualPaymentProof,
  reopenManualPaymentProof,
  submitManualPaymentProof,
} from "@/server/finance/manual-payment-proof-service";
import { voidPaymentProofAsOps } from "@/server/finance/ops-payment-service";
import { createIndividualRegistration } from "@/server/registrations/registration-service";

const enqueueSpies = vi.hoisted(() => ({
  enqueueRegistrationConfirmed: vi.fn(),
  enqueuePaymentProofSubmitted: vi.fn(),
  enqueuePaymentOutcome: vi.fn(),
}));

vi.mock("@/server/async/enqueue", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/async/enqueue")>()),
  ...enqueueSpies,
}));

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

beforeEach(() => {
  for (const spy of Object.values(enqueueSpies)) {
    spy.mockReset();
    spy.mockResolvedValue({});
  }
});

const client = TEST_DATABASE_URL ? postgres(TEST_DATABASE_URL, { max: 1 }) : null;
const db = client ? drizzle(client, { schema }) : null;

afterAll(async () => {
  await client?.end();
});

type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];

// Each test runs in a transaction that always rolls back, so nothing it builds survives it.
const inRollback = async (body: (tx: Tx) => Promise<void>): Promise<void> => {
  if (!db) throw new Error("no database");
  try {
    await db.transaction(async (tx) => {
      await body(tx);
      tx.rollback();
    });
  } catch (error) {
    if (!(error instanceof TransactionRollbackError)) throw error;
  }
};

let seq = 0;
const uniqueSuffix = (): string => `${Date.now()}-${seq++}`;

const REGISTERED_AT = new Date("2026-09-01T03:00:00.000Z");
const FIRST_VERDICT_AT = new Date("2026-09-02T03:00:00.000Z");
const RESENT_AT = new Date("2026-09-02T04:00:00.000Z");
const BARRED_AT = new Date("2026-09-02T05:00:00.000Z");
const VOIDED_AT = new Date("2026-09-02T06:00:00.000Z");

const BANK = {
  bankName: "Bank Contoh",
  accountNumber: "1234567890",
  accountHolderName: "Panitia Lomba",
};

const seedUser = async (
  tx: Tx,
  label: string,
  account: Partial<typeof users.$inferInsert> = {},
): Promise<string> => {
  const suffix = uniqueSuffix();
  const [row] = await tx
    .insert(users)
    .values({
      email: `barred_${label}_${suffix}@example.test`,
      username: `barred_${label}_${suffix}`,
      candidateVerifiedAt: REGISTERED_AT,
      emailVerified: REGISTERED_AT,
      ...account,
    })
    .returning({ id: users.id });
  return row!.id;
};

type World = {
  organiserUserId: string;
  institutionId: string;
  competitionId: string;
  competitionTitle: string;
};

const seedWorld = async (tx: Tx): Promise<World> => {
  const suffix = uniqueSuffix();
  const organiserUserId = await seedUser(tx, "organiser");

  const [institution] = await tx
    .insert(institutions)
    .values({
      slug: `barred-inst-${suffix}`,
      institutionType: "company",
      displayName: `Barred ${suffix}`,
      verificationStatus: "verified",
    })
    .returning({ id: institutions.id });

  await tx.insert(institutionMemberships).values({
    institutionId: institution!.id,
    userId: organiserUserId,
    membershipRole: "institution_owner",
    status: "active",
  });

  await tx
    .insert(institutionPaymentInstructions)
    .values({ institutionId: institution!.id, ...BANK });

  await tx.insert(financeFeeRules).values({
    institutionId: institution!.id,
    currency: "IDR",
    basisPoints: 250,
    flatAmount: 0,
    effectiveFrom: new Date("2026-08-01T00:00:00.000Z"),
  });

  const competitionTitle = `Robot ${suffix}`;
  const [competition] = await tx
    .insert(competitions)
    .values({
      institutionId: institution!.id,
      slug: `barred-comp-${suffix}`,
      title: competitionTitle,
      status: "published",
      mode: "individual",
      registrationStartAt: new Date("2026-08-25T00:00:00.000Z"),
      registrationEndAt: new Date("2026-10-01T00:00:00.000Z"),
      eventStartAt: new Date("2026-11-01T00:00:00.000Z"),
      feeAmount: 150_000,
      feeCurrency: "IDR",
      paymentWindowDays: 3,
    })
    .returning({ id: competitions.id });
  await plantCabangFromCompetition(tx, competition!.id);

  return {
    organiserUserId,
    institutionId: institution!.id,
    competitionId: competition!.id,
    competitionTitle,
  };
};

type Entry = { payerUserId: string; registrationId: string; paymentId: string; proofId: string };

const proofFile = (world: World, paymentId: string) => ({
  r2Key: `payment-proofs/${world.competitionId}/${paymentId}/${randomUUID()}`,
  originalFileName: "bukti.jpg",
});

// A payer with a profile name who registered and sent a first proof.
const enterPayer = async (tx: Tx, world: World, fullName = "Rahayu Lestari"): Promise<Entry> => {
  const payerUserId = await seedUser(tx, "payer");
  await tx.insert(candidateProfiles).values({
    userId: payerUserId,
    fullName,
    phoneNumber: "081200000000",
    occupation: "college_student",
    dateOfBirth: "2000-01-01",
  });
  const registration = await createIndividualRegistration(
    payerUserId,
    world.competitionId,
    tx as never,
    REGISTERED_AT,
  );
  const [payment] = await tx
    .select({ id: financePayments.id })
    .from(financePayments)
    .where(eq(financePayments.competitionRegistrationId, registration.id));
  const proof = await submitManualPaymentProof(
    { paymentId: payment!.id, submittedByUserId: payerUserId, ...proofFile(world, payment!.id) },
    tx as never,
  );
  return {
    payerUserId,
    registrationId: registration.id,
    paymentId: payment!.id,
    proofId: proof.id,
  };
};

const rejectProof = (
  tx: Tx,
  world: World,
  proofId: string,
  resubmissionAllowed: boolean,
  at: Date,
) =>
  rejectManualPaymentProof(
    world.institutionId,
    world.organiserUserId,
    proofId,
    "nominal tidak sesuai",
    resubmissionAllowed,
    tx as never,
    at,
  );

const resendProof = (tx: Tx, world: World, entry: Entry, at: Date) =>
  reopenManualPaymentProof(
    {
      proofId: entry.proofId,
      submittedByUserId: entry.payerUserId,
      ...proofFile(world, entry.paymentId),
    },
    tx as never,
    at,
  );

// The first rejection of a proof cannot forbid a new one, so a proof is rejected once and sent again
// before it can be barred.
const rejectAndResend = async (
  tx: Tx,
  world: World,
  entry: Entry,
  rejectedAt: Date,
  resentAt: Date,
): Promise<void> => {
  await rejectProof(tx, world, entry.proofId, true, rejectedAt);
  await resendProof(tx, world, entry, resentAt);
};

describe.skipIf(skipWithoutDatabase)("what a barred payer is shown", () => {
  it("hides the bank account from the payer who sent the proof, until finance staff void it", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx);
      const entry = await enterPayer(tx, world);
      const readView = () =>
        loadCandidatePaymentView(entry.registrationId, entry.payerUserId, tx as never);

      await rejectProof(tx, world, entry.proofId, true, FIRST_VERDICT_AT);
      const mayResend = await readView();
      await resendProof(tx, world, entry, RESENT_AT);
      await rejectProof(tx, world, entry.proofId, false, BARRED_AT);
      const barred = await readView();
      const financeUserId = await seedUser(tx, "finance", { role: "finance_ops" });
      await voidPaymentProofAsOps(
        financeUserId,
        entry.proofId,
        "bukti sah dikirim ke dukungan",
        tx as never,
        VOIDED_AT,
      );
      const voided = await readView();

      expect(mayResend?.instructions).toMatchObject(BANK);
      expect(mayResend?.instructionsHiddenFromViewer).toBe(false);
      expect(barred?.proofSender?.isViewer).toBe(true);
      expect(barred?.instructions).toBeNull();
      expect(barred?.instructionsHiddenFromViewer).toBe(true);
      expect(voided?.instructions).toMatchObject(BANK);
      expect(voided?.instructionsHiddenFromViewer).toBe(false);
    });
  });
});
