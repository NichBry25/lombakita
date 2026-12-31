import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/finance/organiser-payment-review");

import { and, asc, desc, eq, inArray, lt, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { getDb, type Database } from "@/server/db/client";
import { paymentOwedAmountSql } from "@/server/finance/payment-owed-amount";
import {
  candidateProfiles,
  competitionRegistrations,
  competitions,
  financeManualPaymentProofAttempts,
  financeManualPaymentProofs,
  financePayments,
  users,
} from "@/server/db/schema";
import type { ManualPaymentProofStatus } from "@/lib/finance/payment-model";

// THE ORGANISER'S REVIEW QUEUE, and the one place in this lane where a read crosses from an
// institution to a CANDIDATE'S rows.
//
// That direction is why the scope is in the WHERE rather than applied by the caller. Step
// 7.2-MANUAL.1's critical finding was on the verdict path, and MANUAL-D6 records why it was missed:
// a single-institution fixture cannot catch a missing scope, because every id it holds belongs to
// the same tenant and an unscoped query looks correct against all of them.
//
// The competition is joined and filtered on `institution_id` in the same statement that selects the
// proofs. A competition belonging to another organiser matches no row, so the queue is EMPTY rather
// than forbidden, and the caller learns nothing about whether that competition exists.

export type OrganiserProofRow = {
  proofId: string;
  paymentId: string;
  status: ManualPaymentProofStatus;
  submittedAt: Date;
  originalFileName: string;
  r2Key: string;
  fileSizeBytes: number;
  contentType: string;
  resubmissionCount: number;
  resubmissionAllowed: boolean;
  rejectionReason: string | null;
  reviewedAt: Date | null;
  /**
   * What the payer owes on the payment the proof is filed against: its latest repriced amount, else
   * the price at registration.
   */
  owedAmount: number;
  currency: string;
  dueAt: Date | null;
  payer: {
    userId: string;
    /** Their profile name where they have one, falling back to the handle. Never the email. */
    displayName: string;
  };
  /** Who sent the live proof, which for a team's payment need not be the payer. */
  sentBy: {
    userId: string;
    displayName: string;
  };
  /** Closed attempts preceding the live one. Zero for a first submission. */
  priorAttempts: number;
  /** When the earliest of those attempts was sent. Null for a first submission. */
  firstProofSubmittedAt: Date | null;
  /** Whether one of those attempts was rejected. A voided attempt does not count. */
  wasRejectedBefore: boolean;
};

/**
 * Every bukti transfer on one competition, or on one cabang of it when a cabang id is given,
 * newest first, for the institution that owns it.
 *
 * Returns an empty list, never throws, when the competition is not this institution's. A refusal
 * would confirm the competition exists; an empty queue is indistinguishable from a competition with
 * no proofs, which is what an organiser with no business here should observe.
 */
export const loadOrganiserPaymentQueue = async (
  institutionId: string,
  competitionId: string,
  db: Database = getDb(),
  categoryId?: string,
): Promise<OrganiserProofRow[]> => {
  const senderUser = alias(users, "proof_sender_user");
  const senderProfile = alias(candidateProfiles, "proof_sender_profile");

  const conditions: SQL[] = [eq(financeManualPaymentProofs.competitionId, competitionId)];
  if (categoryId) {
    const registrationsOfCabang = db
      .select({ id: competitionRegistrations.id })
      .from(competitionRegistrations)
      .where(
        and(
          eq(competitionRegistrations.competitionId, competitionId),
          eq(competitionRegistrations.categoryId, categoryId),
        ),
      );
    conditions.push(inArray(financePayments.competitionRegistrationId, registrationsOfCabang));
  }

  const rows = await db
    .select({
      proofId: financeManualPaymentProofs.id,
      paymentId: financeManualPaymentProofs.paymentId,
      status: financeManualPaymentProofs.status,
      submittedAt: financeManualPaymentProofs.submittedAt,
      originalFileName: financeManualPaymentProofs.originalFileName,
      r2Key: financeManualPaymentProofs.r2Key,
      fileSizeBytes: financeManualPaymentProofs.fileSizeBytes,
      contentType: financeManualPaymentProofs.contentType,
      resubmissionCount: financeManualPaymentProofs.resubmissionCount,
      resubmissionAllowed: financeManualPaymentProofs.resubmissionAllowed,
      rejectionReason: financeManualPaymentProofs.rejectionReason,
      reviewedAt: financeManualPaymentProofs.reviewedAt,
      owedAmount: paymentOwedAmountSql,
      currency: financePayments.currency,
      dueAt: financePayments.dueAt,
      payerUserId: financePayments.payerUserId,
      username: users.username,
      fullName: candidateProfiles.fullName,
      senderUserId: financeManualPaymentProofs.submittedByUserId,
      senderUsername: senderUser.username,
      senderFullName: senderProfile.fullName,
    })
    .from(financeManualPaymentProofs)
    // THE TENANT SCOPE. Joined and filtered here rather than checked afterwards: a post-filter is a
    // filter someone can forget to apply at the next call site, and this query is the one that
    // reaches candidate rows.
    .innerJoin(
      competitions,
      and(
        eq(competitions.id, financeManualPaymentProofs.competitionId),
        eq(competitions.institutionId, institutionId),
      ),
    )
    .innerJoin(financePayments, eq(financePayments.id, financeManualPaymentProofs.paymentId))
    .innerJoin(users, eq(users.id, financePayments.payerUserId))
    .leftJoin(candidateProfiles, eq(candidateProfiles.userId, financePayments.payerUserId))
    .innerJoin(senderUser, eq(senderUser.id, financeManualPaymentProofs.submittedByUserId))
    .leftJoin(senderProfile, eq(senderProfile.userId, financeManualPaymentProofs.submittedByUserId))
    .where(and(...conditions))
    .orderBy(desc(financeManualPaymentProofs.submittedAt), asc(financeManualPaymentProofs.id));

  if (rows.length === 0) return [];

  const earlierAttemptsByProof = await readEarlierAttemptSummaries(
    rows.map((row) => row.proofId),
    db,
  );

  return rows.map((row) => ({
    proofId: row.proofId,
    paymentId: row.paymentId,
    status: row.status,
    submittedAt: row.submittedAt,
    originalFileName: row.originalFileName,
    r2Key: row.r2Key,
    fileSizeBytes: row.fileSizeBytes,
    contentType: row.contentType,
    resubmissionCount: row.resubmissionCount,
    resubmissionAllowed: row.resubmissionAllowed,
    rejectionReason: row.rejectionReason,
    reviewedAt: row.reviewedAt,
    owedAmount: row.owedAmount,
    currency: row.currency,
    dueAt: row.dueAt,
    payer: {
      userId: row.payerUserId,
      // The email is deliberately absent from this shape. An organiser reviewing a transfer needs
      // to know whose it is, not how to contact them outside the platform.
      displayName: row.fullName ?? row.username,
    },
    // The member who sent the live proof; any member of a team may, so it need not be the payer.
    sentBy: {
      userId: row.senderUserId,
      displayName: row.senderFullName ?? row.senderUsername,
    },
    priorAttempts: earlierAttemptsByProof.get(row.proofId)?.count ?? 0,
    firstProofSubmittedAt: earlierAttemptsByProof.get(row.proofId)?.firstSubmittedAt ?? null,
    wasRejectedBefore: earlierAttemptsByProof.get(row.proofId)?.hasRejection ?? false,
  }));
};

type EarlierAttemptSummary = {
  count: number;
  firstSubmittedAt: Date;
  hasRejection: boolean;
};

/**
 * What each proof closed BEFORE the attempt on screen: how many attempts, when the first was sent
 * and whether one was rejected. A proof with no earlier attempt has no entry.
 *
 * Surfaced because it changes what a reviewer is looking at: a third receipt for one payment is a
 * different situation from a first, and the live row alone cannot say so. `resubmission_count` is
 * the same number as the count but reads as an implementation detail, while "2 percobaan
 * sebelumnya" is the fact the reviewer needs.
 *
 * BOUNDED BY `resubmission_count`, WHICH IS THE INDEX OF THE ATTEMPT ON SCREEN. A verdict files the
 * attempt on screen in this table too, so without the bound a first-ever proof counts its own
 * verdict as an earlier one.
 */
const readEarlierAttemptSummaries = async (
  proofIds: string[],
  db: Database,
): Promise<Map<string, EarlierAttemptSummary>> => {
  const rows = await db
    .select({
      proofId: financeManualPaymentProofAttempts.proofId,
      submittedAt: financeManualPaymentProofAttempts.submittedAt,
      verdict: financeManualPaymentProofAttempts.verdict,
    })
    .from(financeManualPaymentProofAttempts)
    .innerJoin(
      financeManualPaymentProofs,
      eq(financeManualPaymentProofs.id, financeManualPaymentProofAttempts.proofId),
    )
    .where(
      and(
        inArray(financeManualPaymentProofAttempts.proofId, proofIds),
        lt(
          financeManualPaymentProofAttempts.attemptNumber,
          financeManualPaymentProofs.resubmissionCount,
        ),
      ),
    )
    .orderBy(asc(financeManualPaymentProofAttempts.submittedAt));

  const summaries = new Map<string, EarlierAttemptSummary>();
  for (const row of rows) {
    const summary = summaries.get(row.proofId) ?? {
      count: 0,
      firstSubmittedAt: row.submittedAt,
      hasRejection: false,
    };
    summaries.set(row.proofId, {
      count: summary.count + 1,
      firstSubmittedAt: summary.firstSubmittedAt,
      hasRejection: summary.hasRejection || row.verdict === "rejected",
    });
  }
  return summaries;
};
