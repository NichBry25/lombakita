import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/finance/payment-deadline-extension");

import { and, eq, gt, inArray, sql } from "drizzle-orm";
import { type Database } from "@/server/db/client";
import {
  competitionRegistrations,
  competitions,
  financePaymentEvents,
  financePayments,
} from "@/server/db/schema";
import { foldPaymentEvents } from "@/lib/finance/payment-state";

type TransactionClient = Parameters<Parameters<Database["transaction"]>[0]>[0];

const SETTLED_STATUSES = ["succeeded", "refunded", "expired"];

const TIME_FOR_A_NEW_PROOF_MS = 24 * 60 * 60 * 1000;

type CompetitionDeadlineFacts = {
  competitionFrozen: boolean;
  limitingEventStartAt: Date | null;
};

// The event start is the latest a deadline may be. The stored start of a competition that is
// frozen, or that waits for new dates, can be out of date, so it limits nothing then.
const readCompetitionDeadlineFacts = async (
  tx: TransactionClient,
  competitionId: string,
): Promise<CompetitionDeadlineFacts> => {
  const [competition] = await tx
    .select({
      eventStartAt: competitions.eventStartAt,
      frozenAt: competitions.frozenAt,
      dateCheckRequiredAt: competitions.dateCheckRequiredAt,
    })
    .from(competitions)
    .where(eq(competitions.id, competitionId))
    .limit(1);
  if (!competition) return { competitionFrozen: false, limitingEventStartAt: null };

  const competitionFrozen = competition.frozenAt !== null;
  const startCanBeOutOfDate = competitionFrozen || competition.dateCheckRequiredAt !== null;
  const limitingEventStartAt = startCanBeOutOfDate ? null : competition.eventStartAt;
  return { competitionFrozen, limitingEventStartAt };
};

// An exception to the append-only ledger (DEC-0133): the lift of a freeze gives a payer who was
// told not to transfer the days the freeze took, at the latest until the event starts. A deadline
// already passed at the freeze is not moved, and only this one column of a payment of the lifted
// competition is written. Returns the ids of the payments it wrote, from the rows the update
// returned. The caller clears the freeze before it calls, because the event start limits nothing
// while the competition is frozen.
export const extendRunningManualPaymentDeadlines = async (
  tx: TransactionClient,
  competitionId: string,
  frozenAt: Date,
  liftedAt: Date,
): Promise<string[]> => {
  const candidates = await tx
    .select({ id: financePayments.id })
    .from(financePayments)
    .innerJoin(
      competitionRegistrations,
      eq(competitionRegistrations.id, financePayments.competitionRegistrationId),
    )
    .where(
      and(
        eq(competitionRegistrations.competitionId, competitionId),
        eq(financePayments.origin, "manual_transfer"),
        gt(financePayments.grossAmount, 0),
        gt(financePayments.dueAt, frozenAt),
      ),
    );
  if (candidates.length === 0) return [];

  const candidateIds = candidates.map((candidate) => candidate.id);
  const events = await tx
    .select()
    .from(financePaymentEvents)
    .where(inArray(financePaymentEvents.paymentId, candidateIds));

  const runningPaymentIds = candidateIds.filter((paymentId) => {
    const paymentEvents = events.filter((event) => event.paymentId === paymentId);
    return !SETTLED_STATUSES.includes(foldPaymentEvents(paymentEvents).status);
  });
  if (runningPaymentIds.length === 0) return [];

  const { limitingEventStartAt: eventStartAt } = await readCompetitionDeadlineFacts(
    tx,
    competitionId,
  );
  // least() ignores a null, so a lift with no limit adds the whole length of the freeze.
  const moved = await tx.execute<{ id: string }>(
    sql`update finance_payments set due_at = least(due_at + (${liftedAt.toISOString()}::timestamptz - ${frozenAt.toISOString()}::timestamptz), ${eventStartAt?.toISOString() ?? null}::timestamptz) where ${inArray(financePayments.id, runningPaymentIds)} and due_at > ${frozenAt.toISOString()}::timestamptz returning id`,
  );
  return [...moved].map((row) => row.id);
};

export type MovedPaymentDeadline = {
  previousDueAt: Date;
  dueAt: Date;
  competitionFrozen: boolean;
};

const readDueAtUnderRowLock = async (tx: TransactionClient, paymentId: string): Promise<Date> => {
  const [payment] = await tx
    .select({ dueAt: financePayments.dueAt })
    .from(financePayments)
    .where(eq(financePayments.id, paymentId))
    .for("no key update");
  // A payment with a proof is on the manual lane, where the table requires a deadline.
  return payment!.dueAt!;
};

// The other exception: a payer whose proof was rejected or voided has 24 hours from that decision
// to send a new one, at the latest until the event starts. The new deadline replaces the old one,
// also a later one. Nothing is written on a settled payment or a canceled registration. The caller
// holds the lock of the payment's registration row, so neither changes before the write. Returns
// both deadlines and whether the competition was frozen at the write, or null when it wrote nothing.
export const restartManualPaymentDeadlineAfterClosedProof = async (
  tx: TransactionClient,
  paymentId: string,
  decidedAt: Date,
): Promise<MovedPaymentDeadline | null> => {
  const [registration] = await tx
    .select({
      status: competitionRegistrations.status,
      competitionId: competitionRegistrations.competitionId,
    })
    .from(financePayments)
    .innerJoin(
      competitionRegistrations,
      eq(competitionRegistrations.id, financePayments.competitionRegistrationId),
    )
    .where(eq(financePayments.id, paymentId))
    .limit(1);
  if (!registration || registration.status === "cancelled") return null;

  const events = await tx
    .select()
    .from(financePaymentEvents)
    .where(eq(financePaymentEvents.paymentId, paymentId));
  if (SETTLED_STATUSES.includes(foldPaymentEvents(events).status)) return null;

  const previousDueAt = await readDueAtUnderRowLock(tx, paymentId);
  // Read after the payment's row lock, so a lift that held this row has committed.
  const { competitionFrozen, limitingEventStartAt } = await readCompetitionDeadlineFacts(
    tx,
    registration.competitionId,
  );
  const dayAfterDecision = new Date(decidedAt.getTime() + TIME_FOR_A_NEW_PROOF_MS);
  const dueAt =
    limitingEventStartAt && limitingEventStartAt < dayAfterDecision
      ? limitingEventStartAt
      : dayAfterDecision;
  await tx.execute(
    sql`update finance_payments set due_at = ${dueAt.toISOString()}::timestamptz where ${eq(financePayments.id, paymentId)}`,
  );

  return { previousDueAt, dueAt, competitionFrozen };
};
