import { FormActionBar, IconButtonLink, PageHeader } from "@/components/ui";
import { listFeeRules } from "@/server/finance/fee-rule-service";
import type { FeeRuleListEntry } from "@/server/finance/fee-rule-service";
import { selectActiveFeeRules } from "./active-fee-rules";
import { FeeRuleTables, type FeeRuleRow } from "./fee-rule-tables";
import { requireRolePage } from "@/server/auth/page-guard";

const toFeeRuleRow = (rule: FeeRuleListEntry): FeeRuleRow => ({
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

export default async function FinanceFeeRulesPage() {
  await requireRolePage("finance_ops", { callbackPath: "/finance/fee-rules" });

  const rules = await listFeeRules();
  const active = selectActiveFeeRules(rules, new Date());
  const activeRules = [...(active.global === null ? [] : [active.global]), ...active.institutions];

  return (
    <main className="page-shell app-page admin-page">
      <PageHeader
        title="Aturan biaya platform"
        description="Tarif komisi platform, berlaku per tanggal. Tarif baru dicatat sebagai aturan baru yang menggantikan aturan lama sejak tanggal berlakunya."
      />

      <FeeRuleTables
        rules={rules.map(toFeeRuleRow)}
        activeRuleIds={activeRules.map((rule) => rule.id)}
        hasActiveGlobal={active.global !== null}
      />

      <FormActionBar>
        <IconButtonLink
          href="/finance"
          variant="plain"
          size="back"
          icon="arrow-left"
          label="Kembali ke Finance Operations"
        />
      </FormActionBar>
    </main>
  );
}
