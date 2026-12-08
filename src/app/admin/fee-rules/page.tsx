import { EmptyState, FormActionBar, IconButtonLink, PageHeader } from "@/components/ui";
import { Table, type TableColumn, type TableRowData } from "@/components/ui/table";
import { PageSection } from "@/components/ui/card";
import { LocalDate } from "@/components/ui/local-date";
import { listFeeRules } from "@/server/finance/fee-rule-service";
import type { FeeRuleListEntry } from "@/server/finance/fee-rule-service";
import { selectActiveFeeRules } from "./active-fee-rules";
import { NewFeeRuleButton } from "./new-fee-rule-button";
import { formatBasisPoints, formatMinorUnits } from "./fee-rule-display";
import { requireRolePage } from "@/server/auth/page-guard";

const RULE_COLUMNS: readonly TableColumn[] = [
  { key: "scope", header: "Cakupan", kind: "name" },
  { key: "rate", header: "Tarif", kind: "number" },
  { key: "flatAmount", header: "Biaya tetap", kind: "number" },
  { key: "minimum", header: "Minimum", kind: "number" },
  { key: "maximum", header: "Maksimum", kind: "number" },
  { key: "from", header: "Mulai", kind: "date" },
  { key: "to", header: "Sampai", kind: "date" },
];

const toRuleRow = (rule: FeeRuleListEntry): TableRowData => ({
  key: rule.id,
  cells: {
    scope: rule.institutionId === null ? "Global" : (rule.institutionSlug ?? rule.institutionId),
    rate: formatBasisPoints(rule.basisPoints),
    flatAmount: formatMinorUnits(rule.flatAmount, rule.currency),
    minimum:
      rule.minimumFeeAmount === null
        ? null
        : formatMinorUnits(rule.minimumFeeAmount, rule.currency),
    maximum:
      rule.maximumFeeAmount === null
        ? null
        : formatMinorUnits(rule.maximumFeeAmount, rule.currency),
    from: <LocalDate value={rule.effectiveFrom} format="shortDate" />,
    to:
      rule.effectiveTo === null ? null : <LocalDate value={rule.effectiveTo} format="shortDate" />,
  },
});

const MISSING_GLOBAL_ROW: TableRowData = {
  key: "no-global-rule",
  cells: {
    scope: "Global",
    rate: "Belum ada aturan global",
    flatAmount: null,
    minimum: null,
    maximum: null,
    from: null,
    to: null,
  },
};

export default async function AdminFeeRulesPage() {
  await requireRolePage("platform_ops", { callbackPath: "/admin/fee-rules" });

  const rules = await listFeeRules();
  const active = selectActiveFeeRules(rules, new Date());

  const ruleRows = rules.map(toRuleRow);
  const activeRows = [
    active.global === null ? MISSING_GLOBAL_ROW : toRuleRow(active.global),
    ...active.institutions.map(toRuleRow),
  ];

  return (
    <main className="page-shell app-page admin-page">
      <PageHeader
        title="Aturan biaya platform"
        description="Tarif komisi platform, berlaku per tanggal. Tarif baru dicatat sebagai aturan baru yang menggantikan aturan lama sejak tanggal berlakunya."
      />

      <PageSection title="Aturan aktif" action={<NewFeeRuleButton />}>
        <Table label="Aturan aktif" columns={RULE_COLUMNS} rows={activeRows} />
      </PageSection>

      <PageSection title="Aturan tersimpan">
        {rules.length === 0 && (
          <EmptyState
            kind="nothing-yet"
            size="compact"
            title="Belum ada aturan biaya"
            description="Pendaftaran berbayar tidak bisa diaktifkan sampai satu aturan berlaku."
          />
        )}

        {rules.length > 0 && (
          <Table label="Aturan tersimpan" columns={RULE_COLUMNS} rows={ruleRows} />
        )}
      </PageSection>

      <FormActionBar>
        <IconButtonLink
          href="/admin"
          variant="plain"
          size="back"
          icon="arrow-left"
          label="Kembali ke Panel Platform Operations"
        />
      </FormActionBar>
    </main>
  );
}
