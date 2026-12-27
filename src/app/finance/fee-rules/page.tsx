import { PageHeader } from "@/components/ui";
import { wordsIn } from "@/lib/language/words";
import { FEE_RULE_WORDS } from "@/lib/language/words/fee-rule-words";
import {
  countFeeRuleConsents,
  listInstitutionsAskedByRule,
} from "@/server/finance/fee-rule-audience";
import { listFeeRules } from "@/server/finance/fee-rule-service";
import type { FeeRuleListEntry } from "@/server/finance/fee-rule-service";
import { feeRuleStatusOf, selectActiveFeeRules, type FeeRuleStatus } from "./active-fee-rules";
import { FeeRuleTables, type FeeRuleRow } from "./fee-rule-tables";
import { requireRolePage } from "@/server/auth/page-guard";
import { readRequestLanguage } from "@/server/language/request-language";

const HOUR_MS = 60 * 60 * 1000;

// How many of the institutions a scheduled rule asks have consented. Null for a rule that asks
// nobody to consent.
const consentCountOf = async (
  rule: FeeRuleListEntry,
  status: FeeRuleStatus | null,
): Promise<FeeRuleRow["consentCount"]> => {
  if (status !== "scheduled" || !rule.asksConsent) return null;

  const asked = await listInstitutionsAskedByRule(rule);
  const consented = await countFeeRuleConsents(rule.id, asked);
  return { consented, asked: asked.length };
};

const toRuleFields = (
  rule: FeeRuleListEntry,
): Omit<FeeRuleRow, "status" | "consentCount" | "canCancel"> => ({
  id: rule.id,
  scope: rule.institutionId === null ? "Global" : (rule.institutionSlug ?? rule.institutionId),
  institutionName: rule.institutionName,
  isGlobal: rule.institutionId === null,
  basisPoints: rule.basisPoints,
  flatAmount: rule.flatAmount,
  minimumFeeAmount: rule.minimumFeeAmount,
  maximumFeeAmount: rule.maximumFeeAmount,
  currency: rule.currency,
  effectiveFrom: rule.effectiveFrom.toISOString(),
  effectiveTo: rule.effectiveTo === null ? null : rule.effectiveTo.toISOString(),
});

const toFeeRuleRow = async (
  rule: FeeRuleListEntry,
  rules: FeeRuleListEntry[],
  now: Date,
): Promise<FeeRuleRow> => {
  const status = feeRuleStatusOf(rule, rules, now);

  return {
    ...toRuleFields(rule),
    status,
    consentCount: await consentCountOf(rule, status),
    canCancel: status === "scheduled" && rule.effectiveFrom.getTime() > now.getTime() + HOUR_MS,
  };
};

export default async function FinanceFeeRulesPage() {
  await requireRolePage("finance_ops", { callbackPath: "/finance/fee-rules" });

  const language = await readRequestLanguage();
  const words = wordsIn(FEE_RULE_WORDS, language).page;
  const rules = await listFeeRules();
  const now = new Date();
  const rows = await Promise.all(rules.map((rule) => toFeeRuleRow(rule, rules, now)));
  const active = selectActiveFeeRules(rules, now);
  const activeRules = [...(active.global === null ? [] : [active.global]), ...active.institutions];

  return (
    <main className="page-shell app-page admin-page">
      <PageHeader title={words.title} description={words.description} />

      <FeeRuleTables
        rules={rows}
        activeRuleIds={activeRules.map((rule) => rule.id)}
        hasActiveGlobal={active.global !== null}
      />
    </main>
  );
}
