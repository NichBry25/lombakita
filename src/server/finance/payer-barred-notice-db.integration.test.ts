// @vitest-environment node
//
// A PAYER WHOM THE ORGANIZER BARRED FROM SENDING A NEW PROOF, measured on a real database.
//
// Every registration, proof, verdict, freeze and void below is built through the real services, and
// the notice job runs on the payload that the rejection queued, with the real email wording.

import { randomUUID } from "node:crypto";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { TransactionRollbackError, and, eq, inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "@/server/db/schema";
import {
  candidateProfiles,
  competitionRegistrations,
  competitions,
  financeFeeRules,
  financePayments,
  institutionMemberships,
  institutionPaymentInstructions,
  institutions,
  notifications,
  users,
} from "@/server/db/schema";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";
import { plantCabangFromCompetition } from "@/server/testing/hosted-cabang-seed";
import type { Database } from "@/server/db/client";
import type { PaymentPayerBarredPayload } from "@/server/async/contracts";
import {
  processPaymentPayerBarredJob,
  type PaymentPayerBarredJob,
} from "@/server/async/jobs/payment-payer-barred";
import { formatWib } from "@/lib/dates/date-format";
import { logger } from "@/lib/logger";
import {
  cancelCompetitionForFraud,
  freezeCompetition,
} from "@/server/competitions/competition-freeze-service";
import { createCompetitionReport } from "@/server/competitions/competition-report-service";
import { loadCandidatePaymentView } from "@/server/finance/candidate-payment-view";
import {
  rejectManualPaymentProof,
  reopenManualPaymentProof,
  submitManualPaymentProof,
} from "@/server/finance/manual-payment-proof-service";
import { voidPaymentProofAsOps } from "@/server/finance/ops-payment-service";
import { loadOpsBarredProofs } from "@/server/finance/ops-payment-review";
import { resolveBaseUrl } from "@/server/notifications/notification-email";
import { createIndividualRegistration } from "@/server/registrations/registration-service";

const enqueueSpies = vi.hoisted(() => ({
  enqueueRegistrationConfirmed: vi.fn(),
  enqueuePaymentProofSubmitted: vi.fn(),
  enqueuePaymentOutcome: vi.fn(),
  enqueuePaymentPayerBarred: vi.fn(),
  enqueueCompetitionFreezeNotice: vi.fn(),
  enqueueCompetitionCancelled: vi.fn(),
  enqueueCompetitionSearchSync: vi.fn(),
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

const sendSpy = vi.hoisted(() => vi.fn());

vi.mock("resend", () => ({
  Resend: vi.fn().mockImplementation(function () {
    return { emails: { send: sendSpy } };
  }),
}));

vi.mock("@/server/email/delivery", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/email/delivery")>()),
  resolveEmailDelivery: () => ({ apiKey: "re_test_key", from: "noreply@example.test" }),
}));

const deliveryState = vi.hoisted(() => ({ database: null as unknown }));

vi.mock("@/server/db/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/db/client")>();
  return {
    ...actual,
    getDb: () => (deliveryState.database ?? actual.getDb()) as ReturnType<typeof actual.getDb>,
  };
});

beforeEach(() => {
  for (const spy of Object.values(enqueueSpies)) {
    spy.mockReset();
    spy.mockResolvedValue({});
  }
  sendSpy.mockReset();
  sendSpy.mockResolvedValue({ error: null });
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

// A payer whose proof was rejected, sent again and rejected for good, and the notice that queued.
const barPayer = async (tx: Tx, beforeBar?: (world: World) => Promise<void>) => {
  const world = await seedWorld(tx);
  const entry = await enterPayer(tx, world);
  await rejectAndResend(tx, world, entry, FIRST_VERDICT_AT, RESENT_AT);
  await beforeBar?.(world);
  await rejectProof(tx, world, entry.proofId, false, BARRED_AT);
  const [call] = enqueueSpies.enqueuePaymentPayerBarred.mock.calls;
  return { world, entry, payload: call?.[0] as PaymentPayerBarredPayload };
};

const databaseWhoseCommitFails = (tx: Tx): Tx =>
  ({
    transaction: (callback: (inner: Tx) => Promise<unknown>) =>
      tx.transaction(async (inner) => {
        await callback(inner);
        throw new Error("commit failed");
      }),
  }) as unknown as Tx;

const freezeOnReport = async (tx: Tx, competitionId: string): Promise<string> => {
  const staffUserId = await seedUser(tx, "staff", { role: "platform_ops" });
  const reporterUserId = await seedUser(tx, "reporter");
  const report = await createCompetitionReport(
    reporterUserId,
    competitionId,
    { reason: "penipuan", note: "Panitia minta transfer ke rekening pribadi" },
    tx as never,
  );
  await freezeCompetition(
    staffUserId,
    competitionId,
    { reportIds: [report.id], guidelineItem: "tanpa-kata-sandi", note: "Perlu diperiksa." },
    tx as never,
    RESENT_AT,
  );
  return staffUserId;
};

describe.skipIf(skipWithoutDatabase)("which rejection tells finance staff", () => {
  it("a second rejection that forbids a new proof tells finance staff", async () => {
    await inRollback(async (tx) => {
      const { world, entry } = await barPayer(tx);

      expect(enqueueSpies.enqueuePaymentPayerBarred).toHaveBeenCalledTimes(1);
      expect(enqueueSpies.enqueuePaymentPayerBarred).toHaveBeenCalledWith({
        paymentId: entry.paymentId,
        proofId: entry.proofId,
        attempt: 1,
        competitionTitle: world.competitionTitle,
        payerDisplayName: "Rahayu Lestari",
        newDeadline: "2026-09-03T05:00:00.000Z",
        competitionFrozen: false,
      });
    });
  });

  it("a rejection that allows a new proof tells no finance staff", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx);
      const entry = await enterPayer(tx, world);
      await rejectAndResend(tx, world, entry, FIRST_VERDICT_AT, RESENT_AT);

      const rejected = await rejectProof(tx, world, entry.proofId, true, BARRED_AT);

      expect(rejected.status).toBe("rejected");
      expect(enqueueSpies.enqueuePaymentPayerBarred).not.toHaveBeenCalled();
    });
  });

  it("a first rejection that is refused tells no finance staff", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx);
      const entry = await enterPayer(tx, world);

      await expect(
        rejectProof(tx, world, entry.proofId, false, FIRST_VERDICT_AT),
      ).rejects.toMatchObject({ code: "manual_proof_first_rejection_cannot_bar" });

      expect(enqueueSpies.enqueuePaymentPayerBarred).not.toHaveBeenCalled();
    });
  });

  // The fraud cancel cancels a registration even while its proof waits for a verdict.
  it("a ban on a canceled registration tells no finance staff", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx);
      const entry = await enterPayer(tx, world);
      await rejectAndResend(tx, world, entry, FIRST_VERDICT_AT, RESENT_AT);
      const staffUserId = await freezeOnReport(tx, world.competitionId);
      await cancelCompetitionForFraud(
        staffUserId,
        world.competitionId,
        { reportIds: [], guidelineItem: "tanpa-kata-sandi", note: "Terbukti penipuan." },
        tx as never,
        RESENT_AT,
      );
      const [registration] = await tx
        .select({ status: competitionRegistrations.status })
        .from(competitionRegistrations)
        .where(eq(competitionRegistrations.id, entry.registrationId));

      const rejected = await rejectProof(tx, world, entry.proofId, false, BARRED_AT);

      expect(registration!.status).toBe("cancelled");
      expect(rejected.resubmissionAllowed).toBe(false);
      expect(enqueueSpies.enqueuePaymentPayerBarred).not.toHaveBeenCalled();
    });
  });

  it("a ban after the event start tells no finance staff", async () => {
    await inRollback(async (tx) => {
      const { entry } = await barPayer(tx, async ({ competitionId }) => {
        await tx
          .update(competitions)
          .set({ registrationEndAt: FIRST_VERDICT_AT, eventStartAt: RESENT_AT })
          .where(eq(competitions.id, competitionId));
      });

      expect(enqueueSpies.enqueuePaymentPayerBarred).not.toHaveBeenCalled();
      expect(enqueueSpies.enqueuePaymentOutcome).toHaveBeenLastCalledWith(
        expect.objectContaining({
          paymentId: entry.paymentId,
          outcome: "rejected",
          resubmissionAllowed: false,
        }),
      );
    });
  });

  it("a ban whose commit fails tells no finance staff", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx);
      const entry = await enterPayer(tx, world);
      await rejectAndResend(tx, world, entry, FIRST_VERDICT_AT, RESENT_AT);

      await expect(
        rejectProof(databaseWhoseCommitFails(tx), world, entry.proofId, false, BARRED_AT),
      ).rejects.toThrow("commit failed");

      expect(enqueueSpies.enqueuePaymentPayerBarred).not.toHaveBeenCalled();
    });
  });
});

// Any finance account already in the database would be a recipient too.
const removeExistingFinanceStaff = async (tx: Tx): Promise<void> => {
  await tx.update(users).set({ role: "candidate" }).where(eq(users.role, "finance_ops"));
};

// Queued at the ban, as the rejection queues it.
const queuedJob = (payload: PaymentPayerBarredPayload): PaymentPayerBarredJob =>
  ({
    id: "job-payer-barred",
    data: payload,
    timestamp: BARRED_AT.getTime(),
  }) as unknown as PaymentPayerBarredJob;

const runQueuedJob = async (tx: Tx, job: PaymentPayerBarredJob): Promise<void> => {
  deliveryState.database = tx;
  try {
    await processPaymentPayerBarredJob(job);
  } finally {
    deliveryState.database = null;
  }
};

const runPayerBarredJob = (tx: Tx, payload: PaymentPayerBarredPayload): Promise<void> =>
  runQueuedJob(tx, queuedJob(payload));

const PROVIDER_DOWN = {
  error: { name: "application_error", statusCode: 500, message: "provider down" },
};

const titleIn = {
  id: (competition: string) =>
    `Peserta tidak dapat mengirim bukti pembayaran baru untuk ${competition}`,
  en: (competition: string) =>
    `A participant cannot send a new proof of payment for ${competition}`,
};

const readPayerBarredNotices = (tx: Tx, competitionTitle: string) =>
  tx
    .select({ userId: notifications.userId, title: notifications.title, body: notifications.body })
    .from(notifications)
    .where(
      and(
        eq(notifications.type, "payer_barred"),
        inArray(notifications.title, [titleIn.id(competitionTitle), titleIn.en(competitionTitle)]),
      ),
    );

const emailAddressOf = async (tx: Tx, userId: string): Promise<string> => {
  const [account] = await tx.select({ email: users.email }).from(users).where(eq(users.id, userId));
  return account!.email;
};

const sentEmails = (): { to: string; subject: string; text: string }[] =>
  sendSpy.mock.calls.map(([email]) => {
    const { to, subject, text } = email as { to: string; subject: string; text: string };
    return { to, subject, text };
  });

const byRecipient = <T>(rows: T[], keyOf: (row: T) => string): T[] =>
  [...rows].sort((left, right) => keyOf(left).localeCompare(keyOf(right)));

const seedFinanceStaff = async (tx: Tx) => {
  await removeExistingFinanceStaff(tx);
  const indonesian = await seedUser(tx, "finance_id", { role: "finance_ops", language: "id" });
  const english = await seedUser(tx, "finance_en", { role: "finance_ops", language: "en" });
  return { indonesian, english };
};

// The eight accounts of one notice, of whom only the first two are finance staff who can act.
const expectNoticeForActiveFinanceStaffOnly = async (
  tx: Tx,
  payload: PaymentPayerBarredPayload,
  competitionTitle: string,
  sentences: { id: string; en: string },
): Promise<void> => {
  const finance = await seedFinanceStaff(tx);
  await seedUser(tx, "finance_suspended", { role: "finance_ops", suspendedAt: REGISTERED_AT });
  await seedUser(tx, "finance_unconfirmed", { role: "finance_ops", emailVerified: null });
  await seedUser(tx, "finance_deactivated", { role: "finance_ops", status: "deactivated" });
  await seedUser(tx, "platform", { role: "platform_ops" });
  const address = `${resolveBaseUrl()}/finance/payments/tertahan`;

  await runPayerBarredJob(tx, payload);

  const inbox = await readPayerBarredNotices(tx, competitionTitle);
  expect(byRecipient(inbox, (row) => row.userId)).toEqual(
    byRecipient(
      [
        {
          userId: finance.indonesian,
          title: titleIn.id(competitionTitle),
          body: `${sentences.id} Periksa di halaman Pembayaran tertahan.`,
        },
        {
          userId: finance.english,
          title: titleIn.en(competitionTitle),
          body: `${sentences.en} Check it on the Payments on hold page.`,
        },
      ],
      (row) => row.userId,
    ),
  );
  expect(byRecipient(sentEmails(), (email) => email.to)).toEqual(
    byRecipient(
      [
        {
          to: await emailAddressOf(tx, finance.indonesian),
          subject: titleIn.id(competitionTitle),
          text: `${sentences.id}\n\nPeriksa di halaman Pembayaran tertahan: ${address}`,
        },
        {
          to: await emailAddressOf(tx, finance.english),
          subject: titleIn.en(competitionTitle),
          text: `${sentences.en}\n\nCheck it on the Payments on hold page: ${address}`,
        },
      ],
      (email) => email.to,
    ),
  );
};

describe.skipIf(skipWithoutDatabase)("the notice to finance staff", () => {
  it("the notice reaches active finance staff only", async () => {
    await inRollback(async (tx) => {
      const { world, payload } = await barPayer(tx);
      const deadline = "2026-09-03T05:00:00.000Z";

      await expectNoticeForActiveFinanceStaffOnly(tx, payload, world.competitionTitle, {
        id: `Penyelenggara menolak bukti transfer Rahayu Lestari dan tidak mengizinkan bukti baru. Hanya tim Lombakita yang dapat memberi kesempatan lagi, sebelum ${formatWib(deadline, "longDateTime", "id")} WIB.`,
        en: `The organizer rejected Rahayu Lestari's proof of transfer and does not allow a new one. Only Lombakita staff can give another chance, before ${formatWib(deadline, "longDateTime", "en")} WIB.`,
      });
    });
  });

  it("a frozen competition names no deadline", async () => {
    await inRollback(async (tx) => {
      const { world, payload } = await barPayer(tx, async ({ competitionId }) => {
        await freezeOnReport(tx, competitionId);
      });

      expect(payload.competitionFrozen).toBe(true);
      await expectNoticeForActiveFinanceStaffOnly(tx, payload, world.competitionTitle, {
        id: "Penyelenggara menolak bukti transfer Rahayu Lestari dan tidak mengizinkan bukti baru. Hanya tim Lombakita yang dapat memberi kesempatan lagi. Selama lomba dibekukan, batas waktu tidak berjalan.",
        en: "The organizer rejected Rahayu Lestari's proof of transfer and does not allow a new one. Only Lombakita staff can give another chance. While the competition is frozen, the deadline does not run.",
      });
    });
  });

  it("no finance staff ends without an error", async () => {
    await inRollback(async (tx) => {
      const { world, payload } = await barPayer(tx);
      await removeExistingFinanceStaff(tx);
      const warn = vi.spyOn(logger, "warn");

      await expect(runPayerBarredJob(tx, payload)).resolves.toBeUndefined();

      expect(warn).toHaveBeenCalledWith("notification.skipped", {
        event: "payment.payer.barred",
        reason: "no_finance_staff",
        jobId: "job-payer-barred",
      });
      expect(await readPayerBarredNotices(tx, world.competitionTitle)).toEqual([]);
      expect(sendSpy).not.toHaveBeenCalled();
      warn.mockRestore();
    });
  });

  it("an email that fails is thrown, and the inbox rows stand", async () => {
    await inRollback(async (tx) => {
      const { world, payload } = await barPayer(tx);
      await seedFinanceStaff(tx);
      sendSpy.mockResolvedValue(PROVIDER_DOWN);

      await expect(runPayerBarredJob(tx, payload)).rejects.toThrow("provider down");

      expect(await readPayerBarredNotices(tx, world.competitionTitle)).toHaveLength(2);
    });
  });

  it("an email that fails for one account still reaches the next", async () => {
    await inRollback(async (tx) => {
      const { world, payload } = await barPayer(tx);
      const finance = await seedFinanceStaff(tx);
      const indonesianAddress = await emailAddressOf(tx, finance.indonesian);
      const englishAddress = await emailAddressOf(tx, finance.english);
      sendSpy.mockResolvedValueOnce(PROVIDER_DOWN);

      await expect(runPayerBarredJob(tx, payload)).rejects.toThrow("provider down");

      const tried = sentEmails().map((email) => email.to);
      expect(tried.sort()).toEqual([indonesianAddress, englishAddress].sort());
      expect(await readPayerBarredNotices(tx, world.competitionTitle)).toHaveLength(2);
    });
  });

  it("a second try writes no second inbox notice", async () => {
    await inRollback(async (tx) => {
      const { world, payload } = await barPayer(tx);
      const finance = await seedFinanceStaff(tx);
      const job = queuedJob(payload);
      sendSpy.mockResolvedValueOnce(PROVIDER_DOWN);

      await expect(runQueuedJob(tx, job)).rejects.toThrow("provider down");
      await runQueuedJob(tx, job);

      const inbox = await readPayerBarredNotices(tx, world.competitionTitle);
      const holders = inbox.map((row) => row.userId);
      expect(holders.sort()).toEqual([finance.indonesian, finance.english].sort());
    });
  });
});

// A payer of this competition who sent again at one time and was barred at another.
const barPayerAt = async (
  tx: Tx,
  world: World,
  fullName: string,
  resentAt: Date,
  barredAt: Date,
): Promise<string> => {
  const entry = await enterPayer(tx, world, fullName);
  await rejectAndResend(tx, world, entry, FIRST_VERDICT_AT, resentAt);
  await rejectProof(tx, world, entry.proofId, false, barredAt);
  return entry.proofId;
};

const hourOfResendDay = (hour: number): Date =>
  new Date(`2026-09-02T${String(hour).padStart(2, "0")}:00:00.000Z`);

const listOrderOf = async (tx: Tx, proofIds: string[]) => {
  const listed = await loadOpsBarredProofs(tx as never, { pageSize: 1000 });
  return listed.filter((row) => proofIds.includes(row.proofId));
};

describe.skipIf(skipWithoutDatabase)("the order of the barred payers", () => {
  it("the nearest deadline comes first", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx);
      const barAt = (fullName: string, resentHour: number, barredHour: number) =>
        barPayerAt(tx, world, fullName, hourOfResendDay(resentHour), hourOfResendDay(barredHour));
      const sentFirst = await barAt("Sari", 4, 12);
      const sentSecond = await barAt("Bela", 6, 8);
      const sentThird = await barAt("Citra", 8, 10);

      const listed = await listOrderOf(tx, [sentFirst, sentSecond, sentThird]);

      expect(listed.map((row) => row.proofId)).toEqual([sentSecond, sentThird, sentFirst]);
    });
  });

  it("payers of a competition under check come last", async () => {
    await inRollback(async (tx) => {
      const checked = await seedWorld(tx);
      const running = await seedWorld(tx);
      const checkedEntry = await enterPayer(tx, checked, "Sari");
      await rejectAndResend(tx, checked, checkedEntry, FIRST_VERDICT_AT, RESENT_AT);
      await freezeOnReport(tx, checked.competitionId);
      await rejectProof(tx, checked, checkedEntry.proofId, false, BARRED_AT);
      const runningProofId = await barPayerAt(
        tx,
        running,
        "Bela",
        hourOfResendDay(8),
        hourOfResendDay(9),
      );

      const listed = await listOrderOf(tx, [checkedEntry.proofId, runningProofId]);

      expect(listed.map((row) => row.proofId)).toEqual([runningProofId, checkedEntry.proofId]);
      expect(listed[1]!.dueAt!.getTime()).toBeLessThan(listed[0]!.dueAt!.getTime());
    });
  });
});
