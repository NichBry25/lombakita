import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/finance/payment-owed-amount");

import { eq, sql } from "drizzle-orm";
import type { Database } from "@/server/db/client";
import { financePaymentEvents, financePayments } from "@/server/db/schema";

/**
 * What a payment owes: the amount of its latest repriced event, else the price it was created
 * with. Correlated to the outer finance_payments row through the literal `finance_payments.id`,
 * so a select that names only that table nests it in another sql template.
 */
export const paymentOwedAmountSql = sql<number>`coalesce((
  select ${financePaymentEvents.amount}
  from ${financePaymentEvents}
  where ${financePaymentEvents.paymentId} = finance_payments.id
    and ${financePaymentEvents.eventType} = 'repriced'
  order by ${financePaymentEvents.occurredAt} desc, ${financePaymentEvents.recordedAt} desc, ${financePaymentEvents.id} desc
  limit 1
), ${financePayments.grossAmount})`.mapWith(financePayments.grossAmount);

/** The owed amount of one payment, or null when the payment does not exist. */
export const loadPaymentOwedAmount = async (
  db: Pick<Database, "select">,
  paymentId: string,
): Promise<number | null> => {
  const [row] = await db
    .select({ owedAmount: sql`${paymentOwedAmountSql}`.mapWith(financePayments.grossAmount) })
    .from(financePayments)
    .where(eq(financePayments.id, paymentId))
    .limit(1);
  return row?.owedAmount ?? null;
};
