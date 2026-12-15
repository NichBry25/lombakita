import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/finance/candidate-payment-qris");

import { logger } from "@/lib/logger";
import {
  assertQrisKeyBelongsToInstitution,
  presignQrisImageUrl,
} from "@/server/institutions/payment-instructions-service";
import { isR2Available } from "@/server/storage/r2.client";

// Turns the organiser's stored QRIS key into a link the payer's browser can load. Total: every
// failure becomes "unavailable", because the candidate payment view feeds the proof routes and a
// payer who has already sent money must still be able to record the proof.

export type QrisImageLink = { kind: "shown"; url: string } | { kind: "unavailable" };

const UNAVAILABLE: QrisImageLink = { kind: "unavailable" };

export const signQrisImageLink = async (
  qrisR2Key: string,
  receivingInstitutionId: string,
  paymentId: string,
): Promise<QrisImageLink> => {
  if (!isR2Available()) {
    return UNAVAILABLE;
  }

  try {
    assertQrisKeyBelongsToInstitution(qrisR2Key, receivingInstitutionId);
  } catch {
    // The storage key is a path to a private object, so the log carries the payment id instead.
    logger.warn("candidate.payment.qris-link.key-refused", { paymentId });
    return UNAVAILABLE;
  }

  try {
    const url = await presignQrisImageUrl(qrisR2Key);
    return { kind: "shown", url };
  } catch (error) {
    logger.warn("candidate.payment.qris-link.failed", {
      paymentId,
      error: error instanceof Error ? error.message : String(error),
    });
    return UNAVAILABLE;
  }
};
