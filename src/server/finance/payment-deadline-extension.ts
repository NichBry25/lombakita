import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/finance/payment-deadline-extension");

import { and, eq, gt, inArray, sql } from "drizzle-orm";
import { type Database } from "@/server/db/client";
import {
  competitionRegistrations,
  financePaymentEvents,
  financePayments,
} from "@/server/db/schema";
import { foldPaymentEvents } from "@/lib/finance/payment-state";

type TransactionClient = Parameters<Parameters<Database["transaction"]>[0]>[0];

const SETTLED_STATUSES = ["succeeded", "refunded", "expired"];

const MINIMUM_TIME_AFTER_VOID_MS = 24 * 60 * 60 * 1000;

// An exception to the append-only ledger (DEC-0133): the lift of a freeze gives a payer who was
// told not to transfer the days the freeze took. A deadline already passed at the freeze is not
// moved, and only this one column of a payment of the lifted competition is written. Returns the ids
// of the payments it moved, from the rows the update returned.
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

  const moved = await tx.execute<{ id: string }>(
    sql`update finance_payments set due_at = due_at + (${liftedAt.toISOString()}::timestamptz - ${frozenAt.toISOString()}::timestamptz) where ${inArray(financePayments.id, runningPaymentIds)} and due_at > ${frozenAt.toISOString()}::timestamptz returning id`,
  );
  return [...moved].map((row) => row.id);
};

export type MovedPaymentDeadline = { previousDueAt: Date; dueAt: Date };

const readDueAtUnderRowLock = async (tx: TransactionClient, paymentId: string): Promise<Date> => {
  const [payment] = await tx
    .select({ dueAt: financePayments.dueAt })
    .from(financePayments)
    .where(eq(financePayments.id, paymentId))
    .for("no key update");
  // A payment with a proof is on the manual lane, where the table requires a deadline.
  return payment!.dueAt!;
};

// The other exception: a payer whose proof finance voided has at least 24 hours to send a new one.
// A later deadline stays, and nothing moves on a settled payment or a canceled registration. The
// caller holds the lock of the payment's registration row, so neither changes before the write.
// Returns both deadlines when it moved the deadline, and null when it did not.
export const extendManualPaymentDeadlineAfterVoid = async (
  tx: TransactionClient,
  paymentId: string,
  voidedAt: Date,
): Promise<MovedPaymentDeadline | null> => {
  const [registration] = await tx
    .select({ status: competitionRegistrations.status })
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
  const earliestDueAt = new Date(voidedAt.getTime() + MINIMUM_TIME_AFTER_VOID_MS);
  await tx.execute(
    sql`update finance_payments set due_at = greatest(due_at, ${earliestDueAt.toISOString()}::timestamptz) where ${eq(financePayments.id, paymentId)}`,
  );
  const dueAt = await readDueAtUnderRowLock(tx, paymentId);

  if (dueAt.getTime() === previousDueAt.getTime()) return null;
  return { previousDueAt, dueAt };
};
