import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/finance/payment-proof-purge");

import { and, eq } from "drizzle-orm";
import { union } from "drizzle-orm/pg-core";
import { logger } from "@/lib/logger";
import type { Database } from "@/server/db/client";
import {
  competitionRegistrations,
  financeManualPaymentProofAttempts,
  financeManualPaymentProofs,
  financePayments,
} from "@/server/db/schema";
import {
  PAYMENT_PROOF_PURGE_START,
  UNSENT_PAYMENT_PROOF_PURGE_AGE_MS,
} from "@/server/finance/payment-proof-age";
import { isProofKeyShaped } from "@/server/finance/payment-proof-key";
import { deleteObject, listObjects } from "@/server/storage/r2.client";
import { R2_PREFIX_PAYMENT_PROOFS } from "@/server/storage/r2-financial-key-prefixes";

const PROOFS_ROOT = R2_PREFIX_PAYMENT_PROOFS.slice(0, R2_PREFIX_PAYMENT_PROOFS.indexOf("{"));

export type UnsentPaymentProofPurgeOutcome = {
  filesDeleted: number;
  filesNotDeleted: number;
  filesUnknown: number;
  filesKeptFromBeforeStart: number;
};

type PaymentOfKey = { competitionId: string; paymentId: string };

// Null for a key that does not have the shape of a proof key of one payment of one competition.
const paymentOfProofKey = (fileKey: string): PaymentOfKey | null => {
  const [competitionId, paymentId] = fileKey.slice(PROOFS_ROOT.length).split("/");
  if (!competitionId || !paymentId) return null;
  const paymentPrefix = `${PROOFS_ROOT}${competitionId}/${paymentId}/`;
  return isProofKeyShaped(fileKey, paymentPrefix) ? { competitionId, paymentId } : null;
};

const isPaymentOfCompetition = async (db: Database, payment: PaymentOfKey): Promise<boolean> => {
  const [row] = await db
    .select({ id: financePayments.id })
    .from(financePayments)
    .innerJoin(
      competitionRegistrations,
      eq(competitionRegistrations.id, financePayments.competitionRegistrationId),
    )
    .where(
      and(
        eq(financePayments.id, payment.paymentId),
        eq(competitionRegistrations.competitionId, payment.competitionId),
      ),
    )
    .limit(1);
  return row !== undefined;
};

// One statement reads both tables, because a rejection and a resubmission between two reads would
// hide the key from both.
const isNamedByAProofRow = async (db: Database, fileKey: string): Promise<boolean> => {
  const liveProofs = db
    .select({ r2Key: financeManualPaymentProofs.r2Key })
    .from(financeManualPaymentProofs)
    .where(eq(financeManualPaymentProofs.r2Key, fileKey));
  const closedAttempts = db
    .select({ r2Key: financeManualPaymentProofAttempts.r2Key })
    .from(financeManualPaymentProofAttempts)
    .where(eq(financeManualPaymentProofAttempts.r2Key, fileKey));
  const rows = await union(liveProofs, closedAttempts).limit(1);
  return rows.length > 0;
};

/**
 * Deletes every uploaded transfer proof older than 7 days that was never sent, which is a file no
 * proof row and no attempt row names. A sent proof is never deleted. A file whose key has another
 * shape, or whose payment this database does not know under that competition, may belong to another
 * environment, so it is counted and left, and so is a file from before the start date. A file the
 * storage gives no time for is left. The rows are read right before each delete, and only for a
 * file old enough to delete. Each key is logged before its delete and again once the delete has
 * finished. A failed delete is logged with the key, counted and skipped, and the next run tries it
 * again.
 */
export const purgeUnsentPaymentProofs = async (
  db: Database,
  now: Date,
): Promise<UnsentPaymentProofPurgeOutcome> => {
  const cutoff = now.getTime() - UNSENT_PAYMENT_PROOF_PURGE_AGE_MS;
  const objects = await listObjects(PROOFS_ROOT);
  let filesDeleted = 0;
  let filesNotDeleted = 0;
  let filesUnknown = 0;
  let filesKeptFromBeforeStart = 0;

  for (const { key, lastModified } of objects) {
    const payment = paymentOfProofKey(key);
    if (payment === null) {
      filesUnknown += 1;
      continue;
    }
    const storedAt = lastModified?.getTime();
    if (storedAt === undefined) continue;
    if (storedAt < PAYMENT_PROOF_PURGE_START.getTime()) {
      filesKeptFromBeforeStart += 1;
      continue;
    }
    if (storedAt >= cutoff) continue;
    if (!(await isPaymentOfCompetition(db, payment))) {
      filesUnknown += 1;
      continue;
    }
    if (await isNamedByAProofRow(db, key)) continue;
    logger.info("payment.proof.purge-deleting", { fileKey: key });
    try {
      await deleteObject(key);
      filesDeleted += 1;
      logger.info("payment.proof.purge-deleted", { fileKey: key });
    } catch (error) {
      filesNotDeleted += 1;
      logger.error("payment.proof.purge-delete-failed", {
        fileKey: key,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
  return { filesDeleted, filesNotDeleted, filesUnknown, filesKeptFromBeforeStart };
};
