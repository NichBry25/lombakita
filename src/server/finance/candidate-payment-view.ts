import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/finance/candidate-payment-view");

import { and, desc, eq, gt, inArray, sql } from "drizzle-orm";
import { getDb, type Database } from "@/server/db/client";
import {
  type CompetitionRegistrationStatus,
  competitionRegistrations,
  competitions,
  financeManualPaymentProofs,
  financePaymentEvents,
  financePaymentInstructionSnapshots,
  financePayments,
  userProfiles,
  users,
} from "@/server/db/schema";
import { foldPaymentEvents, type PaymentDerivedStatus } from "@/lib/finance/payment-state";
import { REMOVED_BY_HOST_CANCELLATION_REASON } from "@/lib/finance/registration-cancellation";
import type { ManualPaymentProofStatus } from "@/lib/finance/payment-model";
import { isExpirySuspendedByPendingProof } from "@/server/finance/payment-expiry-service";
import { signQrisImageLink } from "@/server/finance/candidate-payment-qris";
import { loadPaymentOwedAmount } from "@/server/finance/payment-owed-amount";
import { loadCabangPriceNow, type CabangPriceNow } from "@/server/competitions/cabang-wave-price";

// WHAT A CANDIDATE IS TOLD ABOUT MONEY THEY OWE.
//
// One read, assembled from four tables, because the page is one page: how much, to which account,
// by when, and what became of the evidence they already sent. Splitting it into four calls at the
// page would let three of them succeed and one fail, and a payment page missing its account number
// is worse than a payment page that failed.
//
// EVERY MEMBER OF A TEAM SEES THIS. A team pays once, anchored on one member's row, so a member who
// asks about their own registration and is told "no payment" would conclude their team owes
// nothing. The group is resolved first and the view is returned to anyone in it.
//
// EVERY ACTIVE MEMBER CAN ACT ON IT. A team's payment belongs to the whole team: any member may send
// the proof or resend a rejected one, and the proof records who did. `canSubmitProof` is computed
// here rather than at the page so the affordance can be WITHHELD rather than rendered and refused,
// the same posture DEC-0131 sets for the cancel control. Once a proof exists the others are told who
// sent it and are shown no account to transfer to, because a second transfer has no row and no record.
// A rejection that forbids a new proof shows the account to nobody, for the same reason.

/**
 * What the payer is shown of the organiser's QRIS. The bare storage key never appears here.
 *
 * - none: the snapshot holds no QRIS.
 * - hidden: it holds one, and this viewer must not scan it (a proof already sent by a teammate or
 *   barred from resending, or a closed lane).
 * - unavailable: this viewer may scan it, and no link could be made.
 * - shown: the link.
 */
export type CandidatePaymentQrisView =
  | { kind: "none" }
  | { kind: "hidden" }
  | { kind: "unavailable" }
  | { kind: "shown"; url: string };

export type CandidatePaymentInstructionsView = {
  bankName: string | null;
  accountNumber: string | null;
  accountHolderName: string | null;
  qris: CandidatePaymentQrisView;
  instructionsNote: string | null;
};

export type CandidatePaymentProofView = {
  id: string;
  status: ManualPaymentProofStatus;
  submittedAt: Date;
  originalFileName: string;
  rejectionReason: string | null;
  resubmissionAllowed: boolean;
  resubmissionCount: number;
};

export type CandidatePaymentView = {
  paymentId: string;
  competitionId: string;
  currency: string;
  /** What the payer owes now: the latest repriced amount, else the price at registration. */
  owedAmount: number;
  /**
   * The wave price in force at the page's now, and its next rise, while this viewer may send the
   * first proof and the payment's registration is in a cabang that charges. Null otherwise: a
   * resubmission keeps the amount owed.
   */
  priceNow: CabangPriceNow | null;
  dueAt: Date | null;
  /**
   * Whether the deadline above is currently held open by a proof awaiting a verdict.
   *
   * Resolved through the SAME predicate the expiry worker consults before cancelling anything, so
   * the countdown this candidate sees and the decision the worker makes cannot disagree. The
   * deadline governs SUBMISSION, never the organiser's verdict. A candidate waiting on a slow
   * review is not at risk, and the surface must not imply they are.
   */
  deadlineSuspended: boolean;
  status: PaymentDerivedStatus;
  /**
   * The viewer's own registration in the payment's group, with the reason it was cancelled.
   *
   * The payment status above is about the money and says nothing about who ended the registration,
   * so a panel that read only it could not tell a lapsed deadline from the person's own withdrawal.
   */
  registrationStatus: CompetitionRegistrationStatus;
  registrationCancellationReason: string | null;
  /**
   * Whether staff have frozen the competition this payment belongs to.
   *
   * While it is true no upload control is offered and `instructions` is null, so the bank account
   * never reaches a payer who was told not to transfer.
   */
  competitionUnderReview: boolean;
  /**
   * Where to send the money, as it stood when the payment was created.
   *
   * From the SNAPSHOT, never from the institution's live row (DEC-0169's reasoning applied to the
   * account rather than the deadline). An organiser who changes bank accounts must not silently
   * repoint a payer who is mid-transfer at an account the payer never agreed to.
   *
   * Null for a payment created before the snapshot existed (every priced manual payment written
   * from now on has one, because `createPayment` refuses without it), while the competition is
   * under review, and while it is hidden from this viewer.
   */
  instructions: CandidatePaymentInstructionsView | null;
  /**
   * True while a proof stands that this viewer neither sent nor may replace, and while a rejection
   * forbids a new one.
   */
  instructionsHiddenFromViewer: boolean;
  proof: CandidatePaymentProofView | null;
  /** The member who sent the standing proof, when one exists. */
  proofSender: { name: string; isViewer: boolean } | null;
  /** True for a team's payment: one transfer for the whole team. */
  isTeamPayment: boolean;
  isPayer: boolean;
  canSubmitProof: boolean;
  canResubmitProof: boolean;
};

/**
 * The newest chargeable payment anchored in this registration's group, or null for a free
 * competition. Newest is the payment whose own registration was made last, so a team that withdrew
 * and registered again is shown the payment it owes now.
 */
const loadGroupPayment = async (registrationId: string, db: Database) => {
  const [self] = await db
    .select({ id: competitionRegistrations.id, teamId: competitionRegistrations.teamId })
    .from(competitionRegistrations)
    .where(eq(competitionRegistrations.id, registrationId))
    .limit(1);

  if (!self) return null;

  const groupIds =
    self.teamId === null
      ? [self.id]
      : (
          await db
            .select({ id: competitionRegistrations.id })
            .from(competitionRegistrations)
            .where(eq(competitionRegistrations.teamId, self.teamId))
        ).map((row) => row.id);

  const [newest] = await db
    .select()
    .from(financePayments)
    .innerJoin(
      competitionRegistrations,
      eq(competitionRegistrations.id, financePayments.competitionRegistrationId),
    )
    .where(
      and(
        inArray(financePayments.competitionRegistrationId, groupIds),
        // A zero-gross row is a free registration that happens to have been recorded. There is
        // nothing to pay and therefore nothing to show.
        gt(financePayments.grossAmount, 0),
      ),
    )
    .orderBy(desc(competitionRegistrations.registeredAt), desc(financePayments.createdAt))
    .limit(1);

  return newest
    ? { payment: newest.finance_payments, groupIds, isTeamPayment: self.teamId !== null }
    : null;
};

/**
 * The QRIS this viewer is shown, from the payment's snapshot and never the institution's current
 * one.
 *
 * A signed link is made only for a viewer who can still send a proof. A member whose teammate's
 * proof is already with the organiser, and a sender barred from resending, must not be handed a
 * scannable code, because a second transfer has no row, no proof control and no record on the
 * platform.
 */
const resolveQrisView = async (
  snapshotQrisR2Key: string | null,
  receivingInstitutionId: string,
  viewerCanSendProof: boolean,
  paymentId: string,
): Promise<CandidatePaymentQrisView> => {
  if (snapshotQrisR2Key === null) return { kind: "none" };
  if (!viewerCanSendProof) return { kind: "hidden" };

  return signQrisImageLink(snapshotQrisR2Key, receivingInstitutionId, paymentId);
};

/**
 * Everything the candidate's payment page renders, or null when there is nothing to pay.
 *
 * Null covers three different situations on purpose: no such registration, a registration in
 * someone else's payment group, and a free competition. A candidate probing registration ids learns
 * the same thing about all three, which is nothing.
 */
export const loadCandidatePaymentView = async (
  registrationId: string,
  userId: string,
  db: Database = getDb(),
  now: Date = new Date(),
): Promise<CandidatePaymentView | null> => {
  const group = await loadGroupPayment(registrationId, db);
  if (!group) return null;

  const owedAmount = await loadPaymentOwedAmount(db, group.payment.id);
  if (owedAmount === null) return null;

  const { payment, groupIds } = group;

  // MEMBERSHIP IS THE ACCESS CHECK, and it is asked of the GROUP rather than of the registration
  // that was named. Scoping to `registrationId` alone would answer correctly for an individual and
  // wrongly for a team: a member could pass any teammate's registration id and be refused on their
  // own team's payment.
  // The person's newest row in the group decides whether the lane is open, so a row their team
  // withdrew does not close the lane of the registration that replaced it.
  const [membership] = await db
    .select({
      id: competitionRegistrations.id,
      status: competitionRegistrations.status,
      cancellationReason: competitionRegistrations.cancellationReason,
    })
    .from(competitionRegistrations)
    .where(
      and(
        inArray(competitionRegistrations.id, groupIds),
        eq(competitionRegistrations.studentId, userId),
      ),
    )
    .orderBy(desc(competitionRegistrations.registeredAt))
    .limit(1);

  if (!membership) return null;

  // A person the host removed has no payment to describe: the amount, the proof and who sent it
  // are the team's or the organizer's to settle, and the removal notice already told them so.
  if (
    membership.status === "cancelled" &&
    membership.cancellationReason === REMOVED_BY_HOST_CANCELLATION_REASON
  ) {
    return null;
  }

  const [snapshot] = await db
    .select()
    .from(financePaymentInstructionSnapshots)
    .where(eq(financePaymentInstructionSnapshots.paymentId, payment.id))
    .limit(1);

  const events = await db
    .select()
    .from(financePaymentEvents)
    .where(eq(financePaymentEvents.paymentId, payment.id));

  const [proof] = await db
    .select()
    .from(financeManualPaymentProofs)
    .where(eq(financeManualPaymentProofs.paymentId, payment.id))
    .limit(1);

  const [anchor] = await db
    .select({
      competitionId: competitionRegistrations.competitionId,
      categoryId: competitionRegistrations.categoryId,
      status: competitionRegistrations.status,
      competitionFrozenAt: competitions.frozenAt,
    })
    .from(competitionRegistrations)
    .innerJoin(competitions, eq(competitions.id, competitionRegistrations.competitionId))
    .where(eq(competitionRegistrations.id, payment.competitionRegistrationId ?? ""))
    .limit(1);

  const status = foldPaymentEvents(events).status;
  const isPayer = payment.payerUserId === userId;
  const competitionUnderReview = anchor !== undefined && anchor.competitionFrozenAt !== null;

  // A settled payment, the person's cancelled registration, a cancelled registration of the payment
  // itself and a frozen competition each close the lane. The server refuses a proof in each case,
  // and a control that appears and then refuses is what DEC-0131 rules out, so the control is
  // simply not offered.
  const laneOpen =
    membership.status !== "cancelled" &&
    anchor?.status !== "cancelled" &&
    !competitionUnderReview &&
    status !== "succeeded" &&
    status !== "refunded" &&
    status !== "expired";

  const canSubmitProof = laneOpen && proof === undefined;

  // The two reopenable arms, restated from the CAS they must agree with: a rejection the organiser
  // left open, or a void. A void ignores the organiser's bar deliberately. It is finance_ops
  // correcting something the organiser's rejection was not about.
  const canResubmitProof =
    laneOpen &&
    proof !== undefined &&
    ((proof.status === "rejected" && proof.resubmissionAllowed) || proof.status === "voided");

  const viewerCanSendProof = canSubmitProof || canResubmitProof;
  const priceNow =
    canSubmitProof && anchor !== undefined && anchor.categoryId !== null
      ? await loadCabangPriceNow(db, anchor.competitionId, anchor.categoryId, now)
      : null;
  const proofSender = proof ? await loadProofSender(proof.submittedByUserId, userId, db) : null;
  const newProofForbidden = proof?.status === "rejected" && !proof.resubmissionAllowed;
  const instructionsAreForViewer =
    !newProofForbidden &&
    (proof === undefined || viewerCanSendProof || proofSender?.isViewer === true);
  const qris = await resolveQrisView(
    snapshot?.qrisR2Key ?? null,
    payment.receivingInstitutionId,
    viewerCanSendProof,
    payment.id,
  );

  return {
    paymentId: payment.id,
    competitionId: anchor?.competitionId ?? "",
    currency: payment.currency,
    owedAmount,
    priceNow,
    dueAt: payment.dueAt,
    deadlineSuspended: await isExpirySuspendedByPendingProof(payment.id, db),
    status,
    registrationStatus: membership.status,
    registrationCancellationReason: membership.cancellationReason,
    competitionUnderReview,
    instructions:
      snapshot && !competitionUnderReview && instructionsAreForViewer
        ? {
            bankName: snapshot.bankName,
            accountNumber: snapshot.accountNumber,
            accountHolderName: snapshot.accountHolderName,
            qris,
            instructionsNote: snapshot.instructionsNote,
          }
        : null,
    instructionsHiddenFromViewer: !instructionsAreForViewer,
    proof: proof
      ? {
          id: proof.id,
          status: proof.status,
          submittedAt: proof.submittedAt,
          originalFileName: proof.originalFileName,
          rejectionReason: proof.rejectionReason,
          resubmissionAllowed: proof.resubmissionAllowed,
          resubmissionCount: proof.resubmissionCount,
        }
      : null,
    proofSender,
    isTeamPayment: group.isTeamPayment,
    isPayer,
    canSubmitProof,
    canResubmitProof,
  };
};

const loadProofSender = async (
  senderUserId: string,
  viewerUserId: string,
  db: Database,
): Promise<{ name: string; isViewer: boolean }> => {
  const [sender] = await db
    .select({ name: sql<string>`coalesce(${userProfiles.displayName}, ${users.username})` })
    .from(users)
    .leftJoin(userProfiles, eq(userProfiles.userId, users.id))
    .where(eq(users.id, senderUserId))
    .limit(1);

  return { name: sender?.name ?? senderUserId, isViewer: senderUserId === viewerUserId };
};
