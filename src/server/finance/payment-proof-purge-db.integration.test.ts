// @vitest-environment node

// The daily removal of transfer proofs that were never sent, run through the retention job against
// real rows, and the age the send and the resend accept, run through the proof service. Every key
// comes from the upload address, and every sent proof is made by the real send, verdict and resend
// functions. Storage is replaced where it is imported, so no request leaves the test, and the clock
// is fixed. A row is written directly for the accounts, the competition and the payment. Every case
// runs in a transaction that is always rolled back.

import { randomUUID } from "node:crypto";
import { TransactionRollbackError, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Database } from "@/server/db/client";
import * as schema from "@/server/db/schema";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";
import { plantCabangFromCompetition } from "@/server/testing/hosted-cabang-seed";

const state = vi.hoisted(() => ({
  transaction: null as unknown,
  objects: new Map<string, Date | null>(),
  failingKeys: new Set<string>(),
  onDelete: null as null | ((fileKey: string) => Promise<void>),
}));

const mockEnqueueProofSubmitted = vi.hoisted(() => vi.fn(async () => ({})));

vi.mock("@/server/async/enqueue", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/async/enqueue")>();
  const spiedEnqueues = Object.fromEntries(
    Object.keys(actual)
      .filter((name) => name.startsWith("enqueue"))
      .map((name) => [name, vi.fn(async () => ({}))]),
  );
  return {
    ...actual,
    ...spiedEnqueues,
    enqueuePaymentProofSubmitted: mockEnqueueProofSubmitted,
  };
});

vi.mock("@/server/db/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/db/client")>();
  return { ...actual, getDb: () => state.transaction ?? actual.getDb() };
});

vi.mock("@/server/storage/r2.client", () => ({
  isR2Available: () => true,
  generatePresignedPutUrl: async () => "https://r2.test/put",
  headObject: async (fileKey: string) => {
    const lastModified = state.objects.get(fileKey);
    if (lastModified === undefined) return null;
    return { sizeBytes: 2000, contentType: "image/jpeg", lastModified };
  },
  readObjectHead: async () => new Uint8Array([0xff, 0xd8, 0xff]),
  listObjects: async (prefix: string) =>
    [...state.objects]
      .filter(([fileKey]) => fileKey.startsWith(prefix))
      .map(([key, lastModified]) => ({ key, lastModified })),
  deleteObject: async (fileKey: string) => {
    if (state.failingKeys.has(fileKey)) throw new Error("storage refused the delete");
    state.objects.delete(fileKey);
    await state.onDelete?.(fileKey);
  },
}));

import { logger } from "@/lib/logger";
import {
  processRetentionPurgeJob,
  type RetentionPurgeJob,
} from "@/server/async/jobs/retention-purge";
import {
  generateManualProofUploadUrl,
  rejectManualPaymentProof,
  reopenManualPaymentProof,
  submitManualPaymentProof,
  voidManualPaymentProof,
} from "@/server/finance/manual-payment-proof-service";

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
// More than 7 days after the start date of the clean-up, so a file can be both old and after it.
const NOW = new Date("2027-02-15T03:00:00.000Z");
// 2027-01-18 00:00 WIB.
const PURGE_START = new Date("2027-01-17T17:00:00.000Z");
const TOO_OLD_REFUSAL = {
  code: "manual_proof_file_too_old",
  status: 422,
  message: "Bukti transfer ini diunggah lebih dari 6 hari yang lalu. Unggah sekali lagi.",
};
const job = { data: { scheduledFor: "0 3 * * *" } } as RetentionPurgeJob;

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
      state.transaction = tx;
      await test(tx as unknown as Database);
      (tx as Tx).rollback();
    });
  } catch (error) {
    if (!(error instanceof TransactionRollbackError)) throw error;
  } finally {
    state.transaction = null;
  }
};

const loggerSpies = {
  info: vi.spyOn(logger, "info"),
  warn: vi.spyOn(logger, "warn"),
  error: vi.spyOn(logger, "error"),
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  state.transaction = null;
  state.objects.clear();
  state.failingKeys.clear();
  state.onDelete = null;
  for (const spy of Object.values(loggerSpies)) spy.mockImplementation(() => undefined);
});

afterEach(() => {
  vi.useRealTimers();
});

const storeFileAt = (fileKey: string, storedAt: Date | null): string => {
  state.objects.set(fileKey, storedAt);
  return fileKey;
};

const storeFile = (fileKey: string, ageMs: number): string =>
  storeFileAt(fileKey, new Date(NOW.getTime() - ageMs));

const age = (fileKey: string): string => storeFile(fileKey, 8 * DAY_MS);

type SeededPayment = {
  paymentId: string;
  competitionId: string;
  institutionId: string;
  payerUserId: string;
  reviewerUserId: string;
};

// Planted directly: no sign-up path creates a finance_ops account.
const seedUser = async (tx: Database, role: "candidate" | "finance_ops"): Promise<string> => {
  const suffix = randomUUID();
  const [row] = await tx
    .insert(schema.users)
    .values({
      name: `Akun ${suffix}`,
      email: `akun_${suffix}@example.test`,
      username: `akun_${suffix}`,
      role,
      status: "active",
      emailVerified: new Date(),
      candidateVerifiedAt: new Date(),
    })
    .returning({ id: schema.users.id });
  if (!row) throw new Error("No user row");
  return row.id;
};

// Planted directly: a registration and its payment need a published, priced competition, and the
// proof functions read only these rows.
const seedPayment = async (tx: Database): Promise<SeededPayment> => {
  const suffix = randomUUID();
  const payerUserId = await seedUser(tx, "candidate");
  const reviewerUserId = await seedUser(tx, "candidate");
  const [institution] = await tx
    .insert(schema.institutions)
    .values({
      slug: `bukti-${suffix}`,
      displayName: `Institusi Uji Bukti ${suffix}`,
      institutionType: "personal",
    })
    .returning({ id: schema.institutions.id });
  const [competition] = await tx
    .insert(schema.competitions)
    .values({
      institutionId: institution!.id,
      slug: `lomba-bukti-${suffix}`,
      title: `Lomba Uji Bukti ${suffix}`,
    })
    .returning({ id: schema.competitions.id });
  const categoryId = await plantCabangFromCompetition(tx, competition!.id);
  const [registration] = await tx
    .insert(schema.competitionRegistrations)
    .values({
      competitionId: competition!.id,
      categoryId,
      studentId: payerUserId,
      registrationType: "individual",
    })
    .returning({ id: schema.competitionRegistrations.id });
  const [feeRule] = await tx
    .insert(schema.financeFeeRules)
    .values({
      institutionId: null,
      currency: "IDR",
      basisPoints: 250,
      flatAmount: 0,
      effectiveFrom: new Date("2026-07-01T00:00:00.000Z"),
    })
    .returning({ id: schema.financeFeeRules.id });
  const [payment] = await tx
    .insert(schema.financePayments)
    .values({
      payerUserId,
      receivingInstitutionId: institution!.id,
      origin: "manual_transfer",
      subjectType: "competition_registration",
      competitionRegistrationId: registration!.id,
      currency: "IDR",
      grossAmount: 100_000,
      feeRuleId: feeRule!.id,
      feeBasisPoints: 250,
      feeFlatAmount: 0,
      platformFeeAmount: 0,
      institutionNetAmount: 100_000,
      dueAt: new Date(NOW.getTime() + 3 * DAY_MS),
    })
    .returning({ id: schema.financePayments.id });
  return {
    paymentId: payment!.id,
    competitionId: competition!.id,
    institutionId: institution!.id,
    payerUserId,
    reviewerUserId,
  };
};

// The key the upload address gives, with the file stored the given time ago.
const uploadProof = async (tx: Database, payment: SeededPayment, ageMs = 0): Promise<string> => {
  const grant = await generateManualProofUploadUrl(
    payment.paymentId,
    payment.payerUserId,
    { fileName: "bukti.jpg", sizeBytes: 2000 },
    tx,
  );
  return storeFile(grant.r2Key, ageMs);
};

const send = (tx: Database, payment: SeededPayment, r2Key: string) =>
  submitManualPaymentProof(
    {
      paymentId: payment.paymentId,
      submittedByUserId: payment.payerUserId,
      r2Key,
      originalFileName: "bukti.jpg",
    },
    tx,
  );

const resend = (tx: Database, payment: SeededPayment, proofId: string, r2Key: string) =>
  reopenManualPaymentProof(
    { proofId, submittedByUserId: payment.payerUserId, r2Key, originalFileName: "bukti.jpg" },
    tx,
  );

const reject = (tx: Database, payment: SeededPayment, proofId: string) =>
  rejectManualPaymentProof(
    payment.institutionId,
    payment.reviewerUserId,
    proofId,
    "Nominal tidak sesuai",
    true,
    tx,
  );

type PreparedStatement = { execute: (...values: unknown[]) => Promise<unknown> };
type StatementSession = {
  prepareQuery: (query: { sql: string }, ...rest: unknown[]) => PreparedStatement;
};

// Runs the work once, right after the first statement on this transaction that reads a proof table.
const runAfterTheFirstProofRead = (tx: Database, work: () => Promise<void>): void => {
  const { session } = tx as unknown as { session: StatementSession };
  const prepare = session.prepareQuery.bind(session);
  let hasRun = false;
  session.prepareQuery = (query, ...rest) => {
    const statement = prepare(query, ...rest);
    const execute = statement.execute.bind(statement);
    statement.execute = async (...values) => {
      const rows = await execute(...values);
      if (hasRun || !query.sql.includes("finance_manual_payment_proof")) return rows;
      hasRun = true;
      await work();
      return rows;
    };
    return statement;
  };
};

const proofRowsOf = (tx: Database, payment: SeededPayment) =>
  tx
    .select({
      status: schema.financeManualPaymentProofs.status,
      r2Key: schema.financeManualPaymentProofs.r2Key,
      resubmissionCount: schema.financeManualPaymentProofs.resubmissionCount,
    })
    .from(schema.financeManualPaymentProofs)
    .where(eq(schema.financeManualPaymentProofs.paymentId, payment.paymentId));

const paymentEventsOf = (tx: Database, payment: SeededPayment) =>
  tx
    .select({ eventType: schema.financePaymentEvents.eventType })
    .from(schema.financePaymentEvents)
    .where(eq(schema.financePaymentEvents.paymentId, payment.paymentId));

const purgeOutcome = (): unknown =>
  loggerSpies.info.mock.calls.find(
    ([event]) => event === "retention.purge.payment_proofs_completed",
  )?.[1];

const storedKeys = (): string[] => [...state.objects.keys()].sort();

describe.skipIf(skipWithoutDatabase)("the daily removal of transfer proofs never sent", () => {
  it("keeps a sent proof that awaits its review and deletes the upload that was never sent", async () => {
    await inRollback(async (tx) => {
      const payment = await seedPayment(tx);
      const sent = await uploadProof(tx, payment);
      await send(tx, payment, sent);
      age(sent);
      const unused = age(await uploadProof(tx, payment));

      await processRetentionPurgeJob(job);

      expect(storedKeys()).toEqual([sent]);
      expect(purgeOutcome()).toEqual({
        filesDeleted: 1,
        filesNotDeleted: 0,
        filesUnknown: 0,
        filesKeptFromBeforeStart: 0,
      });
      expect(loggerSpies.info).toHaveBeenCalledWith("payment.proof.purge-deleted", {
        fileKey: unused,
      });
    });
  });

  it("keeps a proof that was replaced after a rejection, and its replacement", async () => {
    await inRollback(async (tx) => {
      const payment = await seedPayment(tx);
      const first = await uploadProof(tx, payment);
      const proof = await send(tx, payment, first);
      await reject(tx, payment, proof.id);
      const second = await uploadProof(tx, payment);
      await resend(tx, payment, proof.id, second);
      age(first);
      age(second);

      await processRetentionPurgeJob(job);

      expect(storedKeys()).toEqual([first, second].sort());
      expect(purgeOutcome()).toMatchObject({ filesDeleted: 0 });
    });
  });

  it("keeps a voided proof", async () => {
    await inRollback(async (tx) => {
      const payment = await seedPayment(tx);
      const sent = await uploadProof(tx, payment);
      const proof = await send(tx, payment, sent);
      const financeOpsUserId = await seedUser(tx, "finance_ops");
      await voidManualPaymentProof(financeOpsUserId, proof.id, "Salah kirim", tx);
      age(sent);

      await processRetentionPurgeJob(job);

      expect(storedKeys()).toEqual([sent]);
      expect(purgeOutcome()).toMatchObject({ filesDeleted: 0 });
    });
  });

  it("keeps a file stored before 2027-01-18 WIB and deletes one stored at its start", async () => {
    await inRollback(async (tx) => {
      const payment = await seedPayment(tx);
      const atStart = storeFileAt(await uploadProof(tx, payment), PURGE_START);
      const justBefore = storeFileAt(
        await uploadProof(tx, payment),
        new Date(PURGE_START.getTime() - 1),
      );

      await processRetentionPurgeJob(job);

      expect(storedKeys()).toEqual([justBefore]);
      expect(state.objects.has(atStart)).toBe(false);
      expect(purgeOutcome()).toEqual({
        filesDeleted: 1,
        filesNotDeleted: 0,
        filesUnknown: 0,
        filesKeptFromBeforeStart: 1,
      });
    });
  });

  it("keeps a file up to 7 days old and deletes an older one", async () => {
    await inRollback(async (tx) => {
      const payment = await seedPayment(tx);
      const almostSevenDays = await uploadProof(tx, payment, 6 * DAY_MS + 23 * HOUR_MS);
      const sevenDays = await uploadProof(tx, payment, 7 * DAY_MS);
      const overSevenDays = await uploadProof(tx, payment, 7 * DAY_MS + 1);

      await processRetentionPurgeJob(job);

      expect(storedKeys()).toEqual([almostSevenDays, sevenDays].sort());
      expect(state.objects.has(overSevenDays)).toBe(false);
    });
  });

  it("leaves and counts a file of a payment this database does not know", async () => {
    await inRollback(async (tx) => {
      const payment = await seedPayment(tx);
      const unknown = age(
        `payment-proofs/${payment.competitionId}/${randomUUID()}/${randomUUID()}`,
      );

      await processRetentionPurgeJob(job);

      expect(storedKeys()).toEqual([unknown]);
      expect(purgeOutcome()).toMatchObject({ filesDeleted: 0, filesUnknown: 1 });
    });
  });

  it("leaves and counts a file whose payment belongs to another competition", async () => {
    await inRollback(async (tx) => {
      const payment = await seedPayment(tx);
      const other = await seedPayment(tx);
      const mismatched = age(
        `payment-proofs/${other.competitionId}/${payment.paymentId}/${randomUUID()}`,
      );

      await processRetentionPurgeJob(job);

      expect(storedKeys()).toEqual([mismatched]);
      expect(purgeOutcome()).toMatchObject({ filesDeleted: 0, filesUnknown: 1 });
    });
  });

  it("leaves and counts a key that is not one UUID file directly under one payment", async () => {
    await inRollback(async (tx) => {
      const payment = await seedPayment(tx);
      const folder = `payment-proofs/${payment.competitionId}/${payment.paymentId}/`;
      const seeded = age(`${folder}seed-bukti-d`);
      const nested = age(`${folder}${randomUUID()}/${randomUUID()}`);
      const suffixed = age(`${folder}${randomUUID()}.jpg`);
      const tailless = age(folder);
      const shallow = age(`payment-proofs/oracle.jpg`);
      const upperCase = age(`${folder}${randomUUID().toUpperCase()}`);

      await processRetentionPurgeJob(job);

      expect(storedKeys()).toEqual([seeded, nested, suffixed, tailless, shallow, upperCase].sort());
      expect(purgeOutcome()).toMatchObject({ filesDeleted: 0, filesUnknown: 6 });
    });
  });

  it("leaves a file the storage gives no time for", async () => {
    await inRollback(async (tx) => {
      const payment = await seedPayment(tx);
      const timeless = storeFileAt(await uploadProof(tx, payment), null);

      await processRetentionPurgeJob(job);

      expect(storedKeys()).toEqual([timeless]);
      expect(purgeOutcome()).toMatchObject({ filesDeleted: 0 });
    });
  });

  it("reads the proof rows again right before each delete", async () => {
    await inRollback(async (tx) => {
      const payment = await seedPayment(tx);
      const first = age(await uploadProof(tx, payment));
      const second = age(await uploadProof(tx, payment));
      // The second file is sent while the first one is being deleted.
      state.onDelete = async (fileKey) => {
        if (fileKey !== first) return;
        storeFile(second, 0);
        await send(tx, payment, second);
        age(second);
      };

      await processRetentionPurgeJob(job);

      expect(storedKeys()).toEqual([second]);
    });
  });

  it("keeps a proof that is rejected and replaced while its rows are read", async () => {
    await inRollback(async (tx) => {
      const payment = await seedPayment(tx);
      const first = await uploadProof(tx, payment);
      const proof = await send(tx, payment, first);
      age(first);
      const second = await uploadProof(tx, payment);
      runAfterTheFirstProofRead(tx, async () => {
        await reject(tx, payment, proof.id);
        await resend(tx, payment, proof.id, second);
      });

      await processRetentionPurgeJob(job);

      expect(await proofRowsOf(tx, payment)).toEqual([
        { status: "pending_review", r2Key: second, resubmissionCount: 1 },
      ]);
      expect(storedKeys()).toEqual([first, second].sort());
    });
  });

  it("logs the key before the delete and says afterwards that the delete finished", async () => {
    await inRollback(async (tx) => {
      const payment = await seedPayment(tx);
      const unused = age(await uploadProof(tx, payment));
      let loggedBeforeTheDeleteReturned: unknown[] = [];
      state.onDelete = async () => {
        loggedBeforeTheDeleteReturned = [...loggerSpies.info.mock.calls];
      };

      await processRetentionPurgeJob(job);

      const intent = ["payment.proof.purge-deleting", { fileKey: unused }];
      const finished = ["payment.proof.purge-deleted", { fileKey: unused }];
      expect(loggedBeforeTheDeleteReturned).toContainEqual(intent);
      expect(loggedBeforeTheDeleteReturned).not.toContainEqual(finished);
      expect(loggerSpies.info.mock.calls).toContainEqual(finished);
    });
  });

  it("counts a file it could not delete and goes on", async () => {
    await inRollback(async (tx) => {
      const payment = await seedPayment(tx);
      const stuck = age(await uploadProof(tx, payment));
      age(await uploadProof(tx, payment));
      state.failingKeys.add(stuck);

      await processRetentionPurgeJob(job);

      expect(purgeOutcome()).toMatchObject({ filesNotDeleted: 1, filesDeleted: 1 });
    });
  });

  it("logs a failed delete and handles the next file", async () => {
    await inRollback(async (tx) => {
      const payment = await seedPayment(tx);
      const stuck = age(await uploadProof(tx, payment));
      const next = age(await uploadProof(tx, payment));
      state.failingKeys.add(stuck);

      await processRetentionPurgeJob(job);

      expect(storedKeys()).toEqual([stuck]);
      expect(state.objects.has(next)).toBe(false);
      expect(loggerSpies.error).toHaveBeenCalledWith("payment.proof.purge-delete-failed", {
        fileKey: stuck,
        error: "storage refused the delete",
      });
      expect(purgeOutcome()).toMatchObject({ filesDeleted: 1 });
    });
  });
});

describe.skipIf(skipWithoutDatabase)("the age of a transfer proof at the send", () => {
  it.each([
    ["older than 6 days", new Date(NOW.getTime() - 6 * DAY_MS - 1)],
    ["the storage gives no time for", null],
  ])("refuses a file %s, with no row and no event", async (_label, storedAt) => {
    await inRollback(async (tx) => {
      const payment = await seedPayment(tx);
      const fileKey = storeFileAt(await uploadProof(tx, payment), storedAt);

      const refusal = await send(tx, payment, fileKey).catch((error: unknown) => error);

      expect(await proofRowsOf(tx, payment)).toEqual([]);
      expect(await paymentEventsOf(tx, payment)).toEqual([]);
      expect(mockEnqueueProofSubmitted).not.toHaveBeenCalled();
      expect(refusal).toMatchObject(TOO_OLD_REFUSAL);
      expect(state.objects.has(fileKey)).toBe(true);
    });
  });

  it("sends a file that is exactly 6 days old", async () => {
    await inRollback(async (tx) => {
      const payment = await seedPayment(tx);
      const fileKey = await uploadProof(tx, payment, 6 * DAY_MS);

      await send(tx, payment, fileKey);

      expect(await proofRowsOf(tx, payment)).toEqual([
        { status: "pending_review", r2Key: fileKey, resubmissionCount: 0 },
      ]);
    });
  });

  it.each([
    ["older than 6 days", new Date(NOW.getTime() - 6 * DAY_MS - 1)],
    ["the storage gives no time for", null],
  ])(
    "refuses a resend of a file %s, with no row changed and no event",
    async (_label, storedAt) => {
      await inRollback(async (tx) => {
        const payment = await seedPayment(tx);
        const first = await uploadProof(tx, payment);
        const proof = await send(tx, payment, first);
        await reject(tx, payment, proof.id);
        const second = storeFileAt(await uploadProof(tx, payment), storedAt);
        const rowsBefore = await proofRowsOf(tx, payment);
        const eventsBefore = await paymentEventsOf(tx, payment);
        mockEnqueueProofSubmitted.mockClear();

        const refusal = await resend(tx, payment, proof.id, second).catch(
          (error: unknown) => error,
        );

        expect(await proofRowsOf(tx, payment)).toEqual(rowsBefore);
        expect(await paymentEventsOf(tx, payment)).toEqual(eventsBefore);
        expect(mockEnqueueProofSubmitted).not.toHaveBeenCalled();
        expect(refusal).toMatchObject(TOO_OLD_REFUSAL);
      });
    },
  );
});
