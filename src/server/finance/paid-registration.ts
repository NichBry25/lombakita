import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/finance/paid-registration");

import { and, eq, gt, inArray, ne, sql } from "drizzle-orm";
import { getDb, type Database } from "@/server/db/client";
import {
  competitionRegistrations,
  financeManualPaymentProofAttempts,
  financeManualPaymentProofs,
  financePaymentEvents,
  financePayments,
  teamMemberships,
} from "@/server/db/schema";
import { IN_FLIGHT_PROOF_STATUSES } from "@/lib/finance/payment-model";
import { foldPaymentEvents } from "@/lib/finance/payment-state";

type TransactionClient = Parameters<Parameters<Database["transaction"]>[0]>[0];

// THE PAID PREDICATES. They are different questions with different answers, and they are
// kept apart here because the rules they drive are kept apart:
//
//   CONFIRMED PAID:      money is known to have arrived. Drives the non-refundable-on-candidate-
//                        initiative rule. Answering yes commits the platform to the position that a
//                        candidate has parted with money.
//   PAYMENT IN FLIGHT:   someone has claimed to have sent money and nobody has said otherwise.
//                        Drives the unpublish block. Fires EARLIER than confirmed-paid, on purpose:
//                        the window where a candidate has transferred real rupiah but the organiser
//                        has not verified it yet is exactly the window in which unpublishing would
//                        strand them.
//   PROOF SUBMITTED:     the candidate has asserted they sent money, whatever came of it. Drives
//                        whether the cancel affordance is OFFERED. Fires earliest and, unlike the
//                        others, NEVER GOES BACK TO FALSE. A rejected or voided proof
//                        still counts, because the platform cannot establish that no money moved.
//   AWAITING REVIEW:     a proof is sent and the organiser has not decided it yet. Drives only
//                        the hold on extending a published close (the close-date path in
//                        competition-service.ts). Narrower than
//                        in flight: a verified transfer is settled and holds nothing back.
//
// Collapsing any pair into one "is this paid" helper would pick one of those moments and get the
// others wrong. In flight but not confirmed is the common case, not an edge case; submitted but not
// in flight is what a rejected proof is.
//
// ROW EXISTENCE IS NOT THE PREDICATE. `finance_payments` accepts `gross_amount = 0`, so a FREE
// registration can legitimately carry a payment row, and there is no status column to read. FOLDED
// from the event stream (DEC-0133). "A finance_payments row exists" is therefore true of free
// competitions and of failed attempts alike, and any predicate written that way reports paid for
// both.

/**
 * Every registration row that shares this one's payment: the rows sharing its `team_id`, or the row
 * itself when `team_id` is null.
 *
 * A team registration is ONE ROW PER MEMBER (submitTeamRegistration maps memberUserIds into N
 * inserts) but a team PAYS ONCE, anchored on the captain's row. So "has this person paid" cannot be
 * asked of their own row alone. Three of the four members would answer no about a competition
 * their team has fully paid for.
 *
 * The branch here is on `team_id` being null, which is the definition of the group restated. It is
 * deliberately NOT a branch on `registration_type`: that column is a second copy of the same fact
 * (a CHECK keeps the two in agreement), and reading the copy is how one mode ends up with a code
 * path the other never exercises.
 */
export const resolvePaymentGroupRegistrationIds = async (
  registrationId: string,
  db: Database = getDb(),
): Promise<string[]> => {
  const [self] = await db
    .select({ id: competitionRegistrations.id, teamId: competitionRegistrations.teamId })
    .from(competitionRegistrations)
    .where(eq(competitionRegistrations.id, registrationId))
    .limit(1);

  if (!self) return [];
  if (self.teamId === null) return [self.id];

  const rows = await db
    .select({ id: competitionRegistrations.id })
    .from(competitionRegistrations)
    .where(eq(competitionRegistrations.teamId, self.teamId));

  return rows.map((row) => row.id);
};

/**
 * Any registration row of the team, a cancelled row of an earlier registration included. It is not
 * the payment anchor: lockPaymentGroupAnchorRow returns the confirmed row that carries the current
 * payment.
 */
export const findAnyTeamRegistrationRow = async (
  teamId: string,
  db: Database = getDb(),
): Promise<string | null> => {
  const [row] = await db
    .select({ id: competitionRegistrations.id })
    .from(competitionRegistrations)
    .where(eq(competitionRegistrations.teamId, teamId))
    .limit(1);

  return row?.id ?? null;
};

/**
 * Locks one registration row FOR UPDATE inside the caller's transaction and returns its status, or
 * null when no such row exists. A payment's writers serialize on the row the payment is anchored
 * on, and this takes that lock.
 */
export const lockRegistrationRow = async (
  registrationId: string,
  tx: TransactionClient,
): Promise<{ status: string } | null> => {
  const rows = await tx.execute(
    sql`select status from competition_registrations where id = ${registrationId} for update`,
  );
  const [row] = [...rows] as { status: string }[];
  return row ?? null;
};

/**
 * Locks the registration row that the current payment of this registration's payment group is
 * anchored on, and returns its id, or null when no confirmed row of the group carries a payment. A
 * proof cannot land on a payment whose anchor row is cancelled, because the upload refuses it, so
 * null needs no lock.
 *
 * The proof upload and the payment's expiry lock this same row before they read or write. A cancel
 * that takes it first and reads the proof after it sees every proof committed before it, and an
 * upload that waits behind it reads the row as the cancel left it. The caller's proof read takes
 * the id returned here, so it cannot run before the lock.
 *
 * A group's confirmed rows carry one payment at most: a team registers again only after every
 * earlier row was cancelled, and a teammate who joins later pays nothing.
 *
 * A caller that takes both locks takes the competition participation lock first and this row lock
 * second, because a writer that takes the anchor first can deadlock the cancels (FINANCE-D50).
 */
export const lockPaymentGroupAnchorRow = async (
  registrationId: string,
  tx: TransactionClient,
): Promise<string | null> => {
  const groupIds = await resolvePaymentGroupRegistrationIds(registrationId, tx);
  if (groupIds.length === 0) return null;

  const [anchor] = await tx
    .select({ id: competitionRegistrations.id })
    .from(competitionRegistrations)
    .innerJoin(
      financePayments,
      eq(financePayments.competitionRegistrationId, competitionRegistrations.id),
    )
    .where(
      and(
        inArray(competitionRegistrations.id, groupIds),
        eq(competitionRegistrations.status, "confirmed"),
      ),
    )
    .limit(1);

  if (!anchor) return null;

  await lockRegistrationRow(anchor.id, tx);
  return anchor.id;
};

/**
 * Everyone whose money may be with the organiser: the payer and the sender of every proof of each
 * priced manual-lane payment on this competition, and for a team's payment every member of the team.
 *
 * The set a cancellation notice needs in order to say anything about refunds. A team's payment
 * belongs to the whole team and any member may have been the one who transferred, so the sentence
 * goes to the group and not to the payer alone. A registrant of a free competition is told nothing
 * about a refund, because for them it would be an invented transfer.
 *
 * Manual lane only. A gateway payment is refunded through the gateway, and pointing its payer at
 * the organiser's bank account would send them somewhere the money never was.
 *
 * Given a cabang, only the payments anchored on a registration of that cabang count, which is the
 * group a cabang cancel tells about a refund.
 */
export const loadCompetitionPaymentGroupUserIds = async (
  competitionId: string,
  db: Database = getDb(),
  categoryId?: string,
): Promise<Set<string>> => {
  const payments = await db
    .select({
      id: financePayments.id,
      payerUserId: financePayments.payerUserId,
      anchorTeamId: competitionRegistrations.teamId,
    })
    .from(financePayments)
    .innerJoin(
      competitionRegistrations,
      eq(competitionRegistrations.id, financePayments.competitionRegistrationId),
    )
    .where(
      and(
        eq(competitionRegistrations.competitionId, competitionId),
        categoryId === undefined ? undefined : eq(competitionRegistrations.categoryId, categoryId),
        gt(financePayments.grossAmount, 0),
        eq(financePayments.origin, "manual_transfer"),
      ),
    );

  const userIds = new Set(payments.map((payment) => payment.payerUserId));
  const paymentIds = payments.map((payment) => payment.id);
  const teamIds = payments.flatMap((payment) =>
    payment.anchorTeamId === null ? [] : [payment.anchorTeamId],
  );

  for (const senderUserId of await loadProofSenderUserIds(paymentIds, db)) {
    userIds.add(senderUserId);
  }
  for (const memberUserId of await loadTeamMemberUserIds(teamIds, db)) {
    userIds.add(memberUserId);
  }
  return userIds;
};

// Any member of the team may send the proof, so the person whose money it was is the sender of a
// proof or of an earlier attempt, not only the payer the payment names.
export const loadProofSenderUserIds = async (
  paymentIds: string[],
  db: Database | TransactionClient,
): Promise<string[]> => {
  if (paymentIds.length === 0) return [];

  const proofSenders = await db
    .select({ userId: financeManualPaymentProofs.submittedByUserId })
    .from(financeManualPaymentProofs)
    .where(inArray(financeManualPaymentProofs.paymentId, paymentIds));
  const attemptSenders = await db
    .select({ userId: financeManualPaymentProofAttempts.submittedByUserId })
    .from(financeManualPaymentProofAttempts)
    .where(inArray(financeManualPaymentProofAttempts.paymentId, paymentIds));

  return [...proofSenders, ...attemptSenders].map((sender) => sender.userId);
};

// A team that went back to forming keeps its cancelled rows, and a member who joined it since holds a
// membership and no row, so the memberships are read as well as the rows. A competition cancelled or a team disbanded leaves the
// memberships removed and the rows cancelled, so neither status is filtered here: the notice's own
// recipient list is what bounds who is told.
const loadTeamMemberUserIds = async (teamIds: string[], db: Database): Promise<string[]> => {
  if (teamIds.length === 0) return [];

  const rows = await db
    .select({ userId: competitionRegistrations.studentId })
    .from(competitionRegistrations)
    .where(inArray(competitionRegistrations.teamId, teamIds));
  const members = await db
    .select({ userId: teamMemberships.userId })
    .from(teamMemberships)
    .where(inArray(teamMemberships.teamId, teamIds));

  return [...rows, ...members].map((member) => member.userId);
};

/**
 * Every candidate whose registration shares this payment: the whole team, or the single payer.
 *
 * R13's verdict rule in one place: a team pays ONCE, anchored on the captain's row, but a verdict
 * on that payment ends or confirms the participation of every member. Notifying the captain alone
 * leaves three people to discover from the competition page that their team is no longer entered.
 *
 * Built on `resolvePaymentGroupRegistrationIds` rather than re-deriving the group.
 */
export const resolvePaymentGroupMemberUserIds = async (
  registrationId: string,
  db: Database = getDb(),
): Promise<string[]> => {
  const groupIds = await resolvePaymentGroupRegistrationIds(registrationId, db);
  if (groupIds.length === 0) return [];

  const rows = await db
    .select({ studentId: competitionRegistrations.studentId })
    .from(competitionRegistrations)
    .where(inArray(competitionRegistrations.id, groupIds));

  // Deduplicated: nothing stops one account holding two rows in a group, and a duplicate here is a
  // duplicate email.
  return [...new Set(rows.map((row) => row.studentId))];
};

/**
 * Every candidate a verdict on this payment is true for: the single payer, or the team's rows that
 * are not cancelled at the moment of the call.
 *
 * Meant to be called inside the verdict's own transaction. Rows can be cancelled between the
 * verdict and the delivery of its notice, by the organiser's unpublish, an ops cancellation, the
 * expiry sweep or an insufficient-participation decision, so "active at the verdict" can only be
 * read at the verdict. A member whose row was cancelled earlier is not told a verdict or a
 * rejection reason that was never theirs.
 *
 * An individual payment keeps its single payer whatever the row's status, so an individual's
 * notice never changes. The team's rows need no registration-time bound: a team that ever sent a
 * proof cannot register again, so every row of the team that is not cancelled belongs to this
 * payment.
 */
export const resolveActivePaymentGroupMemberUserIds = async (
  registrationId: string,
  tx: TransactionClient,
): Promise<string[]> => {
  const [self] = await tx
    .select({
      teamId: competitionRegistrations.teamId,
      studentId: competitionRegistrations.studentId,
    })
    .from(competitionRegistrations)
    .where(eq(competitionRegistrations.id, registrationId))
    .limit(1);

  if (!self) return [];
  if (self.teamId === null) return [self.studentId];

  const rows = await tx
    .select({ studentId: competitionRegistrations.studentId })
    .from(competitionRegistrations)
    .where(
      and(
        eq(competitionRegistrations.teamId, self.teamId),
        ne(competitionRegistrations.status, "cancelled"),
      ),
    );

  return [...new Set(rows.map((row) => row.studentId))];
};

/**
 * The same read as `resolveActivePaymentGroupMemberUserIds`, started from a payment: the verdict
 * transactions hold a payment id and not its registration. A payment with no registration has no
 * recipients.
 */
export const resolveActivePaymentGroupMemberUserIdsByPaymentId = async (
  paymentId: string,
  tx: TransactionClient,
): Promise<string[]> => {
  const [payment] = await tx
    .select({ registrationId: financePayments.competitionRegistrationId })
    .from(financePayments)
    .where(eq(financePayments.id, paymentId))
    .limit(1);

  if (!payment?.registrationId) return [];

  return resolveActivePaymentGroupMemberUserIds(payment.registrationId, tx);
};

/** The priced payments anchored anywhere on this registration's payment group. */
const loadChargeablePaymentIds = async (
  registrationId: string,
  db: Database,
): Promise<string[]> => {
  const groupIds = await resolvePaymentGroupRegistrationIds(registrationId, db);
  if (groupIds.length === 0) return [];

  const rows = await db
    .select({ id: financePayments.id })
    .from(financePayments)
    .where(
      and(
        inArray(financePayments.competitionRegistrationId, groupIds),
        // The whole reason row existence is not the predicate: a zero-gross row is a free
        // registration that happens to have been recorded, not a payment.
        gt(financePayments.grossAmount, 0),
      ),
    );

  return rows.map((row) => row.id);
};

/**
 * CONFIRMED PAID: a priced payment on this registration's payment group has FOLDED to `succeeded`.
 *
 * The fold is what makes this trustworthy: a payment with an `initiated` event and a later `failed`
 * one has rows in the ledger and has not been paid, and a payment that succeeded and was then
 * refunded folds to `refunded` rather than `succeeded`. Reading a status column would answer all
 * three the same way, which is why there is no status column to read.
 */
export const isRegistrationConfirmedPaid = async (
  registrationId: string,
  db: Database = getDb(),
): Promise<boolean> => {
  const paymentIds = await loadChargeablePaymentIds(registrationId, db);
  if (paymentIds.length === 0) return false;

  const events = await db
    .select()
    .from(financePaymentEvents)
    .where(inArray(financePaymentEvents.paymentId, paymentIds));

  // Folded PER PAYMENT. Folding the union would let an `initiated` on one payment and a
  // `succeeded` on another combine into a success neither of them had.
  for (const paymentId of paymentIds) {
    const own = events.filter((event) => event.paymentId === paymentId);
    if (foldPaymentEvents(own).status === "succeeded") return true;
  }

  return false;
};

/**
 * PAYMENT IN FLIGHT: a bukti transfer has been submitted on this registration's payment group and
 * has not been rejected or voided.
 *
 * `verified` counts as in flight. It is not a contradiction: a verified proof means the organiser
 * accepted the transfer, which is the strongest possible reason not to unpublish out from under the
 * payer. The predicate this feeds asks "would withdrawing now strand someone who sent money",
 * and the answer for a verified proof is emphatically yes.
 */
export const isRegistrationPaymentInFlight = async (
  registrationId: string,
  db: Database = getDb(),
): Promise<boolean> => {
  const paymentIds = await loadChargeablePaymentIds(registrationId, db);
  if (paymentIds.length === 0) return false;

  const [row] = await db
    .select({ id: financeManualPaymentProofs.id })
    .from(financeManualPaymentProofs)
    .where(
      and(
        inArray(financeManualPaymentProofs.paymentId, paymentIds),
        inArray(financeManualPaymentProofs.status, [...IN_FLIGHT_PROOF_STATUSES]),
      ),
    )
    .limit(1);

  return row !== undefined;
};

/**
 * HAS THE CANDIDATE ASSERTED THEY SENT MONEY: a proof row exists on this registration's payment
 * group in ANY status, including `rejected` and `voided`.
 *
 * THE THIRD CONDITION, and deliberately neither of the two above. Confirmed-paid asks whether money
 * is known to have arrived; payment-in-flight asks whether an unresolved claim is outstanding. This
 * asks a question neither of them can: has the candidate ever put their hand up and said they paid.
 * Once they have, the answer here never goes back to false.
 *
 * It governs whether the CANCEL AFFORDANCE IS OFFERED AT ALL. Not whether a cancellation is
 * refused, whether it is offered. A control that appears and then refuses teaches a candidate that
 * the platform is broken; a control that is absent, next to a sentence explaining why, teaches
 * them the rule.
 *
 * WHY A REJECTED OR VOIDED PROOF STILL COUNTS, which is the part that looks wrong and is not: the
 * platform never touches this money. It has no bank feed, no gateway record, no independent way to
 * establish whether a transfer happened. A rejected proof means the ORGANISER was not satisfied by
 * the evidence. It does not mean no money moved, and the platform is in no position to rule that
 * it did not. Withholding the affordance on a rejected proof is the conservative side of a mistake
 * the platform cannot detect, let alone correct: cancelling a registration whose payer really did
 * transfer would destroy the only record connecting them to it.
 *
 * Status is not filtered here, and that absence is the predicate. Any filter added to this query
 * turns it into one of the other two.
 */
export const hasSubmittedPaymentProof = async (
  registrationId: string,
  db: Database = getDb(),
): Promise<boolean> => {
  const paymentIds = await loadChargeablePaymentIds(registrationId, db);
  if (paymentIds.length === 0) return false;

  const [row] = await db
    .select({ id: financeManualPaymentProofs.id })
    .from(financeManualPaymentProofs)
    .where(inArray(financeManualPaymentProofs.paymentId, paymentIds))
    .limit(1);

  return row !== undefined;
};

/**
 * AWAITING REVIEW, asked of one place: a bukti transfer of this registration's payment group is
 * sent and the organiser has not decided it yet. The per-place form of
 * `hasCompetitionTransferAwaitingReview`, for a write that ends one place and must not strand a
 * transfer on it.
 */
export const hasTransferAwaitingReviewOnPlace = async (
  registrationId: string,
  db: Database = getDb(),
): Promise<boolean> => {
  const paymentIds = await loadChargeablePaymentIds(registrationId, db);
  if (paymentIds.length === 0) return false;

  const [row] = await db
    .select({ id: financeManualPaymentProofs.id })
    .from(financeManualPaymentProofs)
    .where(
      and(
        inArray(financeManualPaymentProofs.paymentId, paymentIds),
        eq(financeManualPaymentProofs.status, "pending_review"),
      ),
    )
    .limit(1);

  return row !== undefined;
};

/**
 * Whether this registration's payment group carries a priced payment that has not folded to
 * `succeeded`. A group with no priced payment, a free place, has nothing unverified.
 */
export const hasUnverifiedChargeablePayment = async (
  registrationId: string,
  db: Database = getDb(),
): Promise<boolean> => {
  const paymentIds = await loadChargeablePaymentIds(registrationId, db);
  if (paymentIds.length === 0) return false;

  return !(await isRegistrationConfirmedPaid(registrationId, db));
};

/**
 * Whether ANY payment is in flight anywhere on this competition: the DEC-0132 unpublish question.
 *
 * Scoped by `competition_id` on the proof row rather than by walking registrations, so it is one
 * indexed read regardless of how many people have registered, and so a registration row cancelled
 * in the same transaction cannot make an outstanding proof invisible to the guard that runs before
 * it.
 *
 * THE PRICED JOIN IS THE PREDICATE, not the proof row's existence. A proof attached to a zero-gross
 * payment is a receipt for nothing, and counting it would let one stray row block the unpublish of
 * a free competition forever, with no surface anywhere to clear it.
 */
export const hasCompetitionPaymentInFlight = async (
  competitionId: string,
  db: Database = getDb(),
): Promise<boolean> => {
  const [row] = await db
    .select({ id: financeManualPaymentProofs.id })
    .from(financeManualPaymentProofs)
    .innerJoin(financePayments, eq(financePayments.id, financeManualPaymentProofs.paymentId))
    .where(
      and(
        eq(financeManualPaymentProofs.competitionId, competitionId),
        inArray(financeManualPaymentProofs.status, [...IN_FLIGHT_PROOF_STATUSES]),
        gt(financePayments.grossAmount, 0),
      ),
    )
    .limit(1);

  return row !== undefined;
};

/**
 * Whether a bukti transfer awaits the organiser's verification anywhere on this competition.
 *
 * Narrower than `hasCompetitionPaymentInFlight`: a verified transfer is settled and holds nothing
 * back, so only `pending_review` counts. Priced and scoped by `competition_id` for the same reasons.
 */
export const hasCompetitionTransferAwaitingReview = async (
  competitionId: string,
  db: Database = getDb(),
): Promise<boolean> => {
  const [row] = await db
    .select({ id: financeManualPaymentProofs.id })
    .from(financeManualPaymentProofs)
    .innerJoin(financePayments, eq(financePayments.id, financeManualPaymentProofs.paymentId))
    .where(
      and(
        eq(financeManualPaymentProofs.competitionId, competitionId),
        eq(financeManualPaymentProofs.status, "pending_review"),
        gt(financePayments.grossAmount, 0),
      ),
    )
    .limit(1);

  return row !== undefined;
};

/** The same question for one cabang: a proof awaiting review on a registration filed under it. */
export const hasCategoryTransferAwaitingReview = async (
  competitionId: string,
  categoryId: string,
  db: Database = getDb(),
): Promise<boolean> => {
  const [row] = await db
    .select({ id: financeManualPaymentProofs.id })
    .from(financeManualPaymentProofs)
    .innerJoin(financePayments, eq(financePayments.id, financeManualPaymentProofs.paymentId))
    .innerJoin(
      competitionRegistrations,
      eq(competitionRegistrations.id, financePayments.competitionRegistrationId),
    )
    .where(
      and(
        eq(financeManualPaymentProofs.competitionId, competitionId),
        eq(competitionRegistrations.competitionId, competitionId),
        eq(competitionRegistrations.categoryId, categoryId),
        eq(financeManualPaymentProofs.status, "pending_review"),
        gt(financePayments.grossAmount, 0),
      ),
    )
    .limit(1);

  return row !== undefined;
};

/**
 * Whether this institution receives a priced payment that is still open: no outcome folded from its
 * events, and its deadline not passed.
 *
 * The payer of an open payment may still transfer and send a proof, so the institution still needs
 * an organizer. A payment past its deadline is not counted: the expiry sweep closes it and cancels
 * its registration. Folded per payment, as the confirmed-paid question is, because a payment has no
 * status column to read.
 */
export const hasInstitutionOpenPricedPayment = async (
  institutionId: string,
  now: Date,
  db: Database = getDb(),
): Promise<boolean> => {
  const payments = await db
    .select({ id: financePayments.id })
    .from(financePayments)
    .where(
      and(
        eq(financePayments.receivingInstitutionId, institutionId),
        gt(financePayments.grossAmount, 0),
        gt(financePayments.dueAt, now),
      ),
    );

  if (payments.length === 0) return false;

  const paymentIds = payments.map((payment) => payment.id);
  const events = await db
    .select()
    .from(financePaymentEvents)
    .where(inArray(financePaymentEvents.paymentId, paymentIds));

  return paymentIds.some((paymentId) => {
    const own = events.filter((event) => event.paymentId === paymentId);
    return foldPaymentEvents(own).status === "pending";
  });
};

/**
 * Whether anyone holds a non-cancelled registration on this competition that carries no price.
 *
 * DERIVED PER PAYMENT GROUP, not per row, for the reason `resolvePaymentGroupRegistrationIds`
 * exists: a four-member team holds four rows and pays once, so three of them carry no payment of
 * their own and a per-row reading would report a fully-paid team as three free registrations.
 */
export const hasActiveFreeRegistrations = async (
  competitionId: string,
  db: Database = getDb(),
): Promise<boolean> => {
  const rows = await db
    .select({
      id: competitionRegistrations.id,
      teamId: competitionRegistrations.teamId,
      pricedPaymentId: financePayments.id,
    })
    .from(competitionRegistrations)
    .leftJoin(
      financePayments,
      and(
        eq(financePayments.competitionRegistrationId, competitionRegistrations.id),
        gt(financePayments.grossAmount, 0),
      ),
    )
    .where(
      and(
        eq(competitionRegistrations.competitionId, competitionId),
        ne(competitionRegistrations.status, "cancelled"),
      ),
    );

  const groups = new Set<string>();
  const pricedGroups = new Set<string>();

  for (const row of rows) {
    const group = row.teamId ?? row.id;
    groups.add(group);
    if (row.pricedPaymentId !== null) pricedGroups.add(group);
  }

  return [...groups].some((group) => !pricedGroups.has(group));
};
