import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/finance/fee-rule-consent");

import { and, asc, eq, sql, type SQL } from "drizzle-orm";
import { getDb, type Database } from "@/server/db/client";
import {
  competitionCategories,
  competitionCategoryFeeWaves,
  competitions,
  financeFeeDisclosureAcknowledgements,
  financeFeeRuleConsents,
  type FinanceFeeRuleRecord,
} from "@/server/db/schema";

// WHETHER AN INSTITUTION HAS AGREED TO A FEE RULE THAT ASKS (FINANCE-D56).
//
// Only reads. `createPayment` refuses a priced payment when this says no, and the charging
// readiness answer calls the same function, so a surface and the write path cannot disagree.

export type OpenPaidLomba = { id: string; slug: string; title: string };

/**
 * The condition on `competitions` of a lomba that can still take a paid registration at `at`.
 *
 * A repost is never matched: it takes no registration on this platform, so it takes no payment.
 */
export const openPaidLombaWhere = (at: Date): SQL => {
  // A raw Date inside a sql template is not serialized by the driver, so the instant goes in as text.
  const atInstant = at.toISOString();
  const hasOpenPaidCabang = sql`EXISTS (
    SELECT 1
    FROM ${competitionCategories}
    INNER JOIN ${competitionCategoryFeeWaves}
      ON ${competitionCategoryFeeWaves.categoryId} = ${competitionCategories.id}
    WHERE ${competitionCategories.competitionId} = ${competitions.id}
      AND ${competitionCategories.cancelledAt} IS NULL
      AND (${competitionCategories.registrationEndAt} IS NULL OR ${competitionCategories.registrationEndAt} > ${atInstant})
      AND ${competitionCategoryFeeWaves.amount} > 0
  )`;

  return sql`${and(
    eq(competitions.status, "published"),
    eq(competitions.channel, "hosted"),
    sql`${competitions.cancelledAt} IS NULL`,
    sql`${competitions.deletedAt} IS NULL`,
    hasOpenPaidCabang,
  )}`;
};

export const listOpenPaidLombas = async (
  institutionId: string,
  at: Date,
  db: Database = getDb(),
): Promise<OpenPaidLomba[]> => {
  return db
    .select({ id: competitions.id, slug: competitions.slug, title: competitions.title })
    .from(competitions)
    .where(and(eq(competitions.institutionId, institutionId), openPaidLombaWhere(at)))
    .orderBy(asc(competitions.title), asc(competitions.id));
};

type FeeRuleConsentQuestion = {
  rule: Pick<FinanceFeeRuleRecord, "id" | "asksConsent">;
  institutionId: string;
  competitionId: string;
};

/**
 * True when the institution has agreed to `rule` for this lomba: the rule does not ask, the
 * institution consented to the rule, or an acknowledgement of this lomba names the rule.
 */
export const isFeeRuleConsentHeld = async (
  input: FeeRuleConsentQuestion,
  db: Database = getDb(),
): Promise<boolean> => {
  if (!input.rule.asksConsent) return true;

  const [consent] = await db
    .select({ id: financeFeeRuleConsents.id })
    .from(financeFeeRuleConsents)
    .where(
      and(
        eq(financeFeeRuleConsents.institutionId, input.institutionId),
        eq(financeFeeRuleConsents.feeRuleId, input.rule.id),
      ),
    )
    .limit(1);

  if (consent) return true;

  const [acknowledgement] = await db
    .select({ id: financeFeeDisclosureAcknowledgements.id })
    .from(financeFeeDisclosureAcknowledgements)
    .where(
      and(
        eq(financeFeeDisclosureAcknowledgements.competitionId, input.competitionId),
        eq(financeFeeDisclosureAcknowledgements.feeRuleId, input.rule.id),
        eq(financeFeeDisclosureAcknowledgements.institutionId, input.institutionId),
      ),
    )
    .limit(1);

  return acknowledgement !== undefined;
};
