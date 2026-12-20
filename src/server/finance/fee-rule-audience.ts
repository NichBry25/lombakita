import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/finance/fee-rule-audience");

import { and, asc, count, eq, gt, inArray, isNull, lt, or } from "drizzle-orm";
import { getDb, type Database } from "@/server/db/client";
import {
  competitions,
  financeFeeRuleConsents,
  financeFeeRules,
  type FinanceFeeRuleRecord,
} from "@/server/db/schema";
import { listOpenPaidLombas, openPaidLombaWhere } from "@/server/finance/fee-rule-consent";
import { resolveFeeRule } from "@/server/finance/fee-rule-service";

// WHICH INSTITUTIONS A FEE RULE ASKS (FINANCE-D56).
//
// Only reads. An institution is asked by a rule when the rule is the one in force for it at the
// rule's start and it has a lomba that can still take a paid registration then.

export type AskedInstitution = { feeRuleId: string; institutionId: string };

export const isInstitutionAskedByRule = async (
  rule: FinanceFeeRuleRecord,
  institutionId: string,
  db: Database = getDb(),
): Promise<boolean> => {
  if (!rule.asksConsent) return false;

  const ruleInForceAtStart = await resolveFeeRule(institutionId, rule.effectiveFrom, db);
  if (ruleInForceAtStart?.id !== rule.id) return false;

  const lombas = await listOpenPaidLombas(institutionId, rule.effectiveFrom, db);
  return lombas.length > 0;
};

const candidateInstitutionIdsOf = async (
  rule: FinanceFeeRuleRecord,
  db: Database,
): Promise<string[]> => {
  if (rule.institutionId !== null) return [rule.institutionId];

  const rows = await db
    .selectDistinct({ institutionId: competitions.institutionId })
    .from(competitions)
    .where(openPaidLombaWhere(rule.effectiveFrom));
  return rows.map((row) => row.institutionId);
};

export const listInstitutionsAskedByRule = async (
  rule: FinanceFeeRuleRecord,
  db: Database = getDb(),
): Promise<string[]> => {
  const candidates = await candidateInstitutionIdsOf(rule, db);
  const asked: string[] = [];

  for (const institutionId of candidates) {
    if (await isInstitutionAskedByRule(rule, institutionId, db)) {
      asked.push(institutionId);
    }
  }

  return asked.sort();
};

export const countFeeRuleConsents = async (
  feeRuleId: string,
  institutionIds: string[],
  db: Database = getDb(),
): Promise<number> => {
  if (institutionIds.length === 0) return 0;

  const [row] = await db
    .select({ consents: count() })
    .from(financeFeeRuleConsents)
    .where(
      and(
        eq(financeFeeRuleConsents.feeRuleId, feeRuleId),
        inArray(financeFeeRuleConsents.institutionId, institutionIds),
      ),
    );
  return row?.consents ?? 0;
};

const hasConsentRow = async (
  feeRuleId: string,
  institutionId: string,
  db: Database,
): Promise<boolean> => {
  const consents = await countFeeRuleConsents(feeRuleId, [institutionId], db);
  return consents > 0;
};

// Read after the cancellation is written, so resolving the rules inside it no longer sees the
// cancelled rule. A global rule takes over from a cancelled institution rule when it asks, starts
// later than `now` and no earlier than the cancelled rule, is the rule in force for the institution
// at its own start, and the institution has not consented. A rule of the same institution takes over
// on the same terms only when it starts at the same instant and loses the tie to the cancelled rule
// in the order of resolveFeeRule (saved earlier, or saved at the same instant with a smaller id): the
// cancelled rule was the one in force at that start. A same-start rule that wins the tie, and a later
// rule of the same institution, are in force at their own start whether the cancelled rule exists or
// not, so the cancel exposes nothing of them.
export const findRulesExposedByCancel = async (
  cancelled: FinanceFeeRuleRecord,
  now: Date,
  db: Database = getDb(),
): Promise<AskedInstitution[]> => {
  if (cancelled.institutionId === null) return [];
  const institutionId = cancelled.institutionId;

  const laterRules = await db
    .select()
    .from(financeFeeRules)
    .where(
      and(
        eq(financeFeeRules.asksConsent, true),
        gt(financeFeeRules.effectiveFrom, now),
        or(
          isNull(financeFeeRules.institutionId),
          and(
            eq(financeFeeRules.institutionId, institutionId),
            eq(financeFeeRules.effectiveFrom, cancelled.effectiveFrom),
            or(
              lt(financeFeeRules.createdAt, cancelled.createdAt),
              and(
                eq(financeFeeRules.createdAt, cancelled.createdAt),
                lt(financeFeeRules.id, cancelled.id),
              ),
            ),
          ),
        ),
      ),
    )
    .orderBy(asc(financeFeeRules.effectiveFrom), asc(financeFeeRules.createdAt));

  const exposed: AskedInstitution[] = [];
  for (const laterRule of laterRules) {
    if (laterRule.effectiveFrom < cancelled.effectiveFrom) continue;
    if (!(await isInstitutionAskedByRule(laterRule, institutionId, db))) continue;
    if (await hasConsentRow(laterRule.id, institutionId, db)) continue;
    exposed.push({ feeRuleId: laterRule.id, institutionId });
  }

  return exposed;
};
