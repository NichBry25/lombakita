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

// The one exception to the append-only ledger (DEC-0133): the lift of a freeze gives a payer who was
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
