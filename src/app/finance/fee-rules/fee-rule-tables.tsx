"use client";

import { useMemo, useState, type ReactNode } from "react";
import { useLanguage } from "@/components/language/language-context";
import {
  Button,
  EmptyState,
  FormInput,
  FormLabel,
  SearchSuggest,
  SelectField,
  type SearchSuggestion,
} from "@/components/ui";
import { PageSection } from "@/components/ui/card";
import { TablePagingFooter, usePagedRows } from "@/components/dashboard/table-parts";
import { Table, type TableColumn, type TableRowData } from "@/components/ui/table";
import { formatFeeRuleStartShort } from "@/lib/finance/fee-rule-start";
import { shownStoredText } from "@/lib/accounts/shown-stored-text";
import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { FEE_RULE_WORDS } from "@/lib/language/words/fee-rule-words";
import { fieldsMatchQuery } from "@/lib/text/search-match";
import type { FeeRuleStatus } from "./active-fee-rules";
import { CancelFeeRuleButton } from "./cancel-fee-rule-button";
import { formatBasisPoints, formatMinorUnits } from "./fee-rule-display";
import { NewFeeRuleButton } from "./new-fee-rule-button";

/** One fee rule as the tables show it. Dates are ISO strings. */
export type FeeRuleRow = {
  id: string;
  // "Global", or the slug of the institution the rule is for. The filter and the suggestions read it.
  scope: string;
  // The display name of that institution, null for a global rule. Names are not unique, so the
  // scope cell shows the slug under it.
  institutionName: string | null;
  isGlobal: boolean;
  basisPoints: number;
  flatAmount: number;
  minimumFeeAmount: number | null;
  maximumFeeAmount: number | null;
  currency: string;
  effectiveFrom: string;
  effectiveTo: string | null;
  // The state of a rule that has not started or was cancelled, null for one that has started.
  status: FeeRuleStatus | null;
  // For a scheduled rule that asks: the institutions it asks and how many of them consented.
  consentCount: { consented: number; asked: number } | null;
  canCancel: boolean;
};

type RuleSort = "newest" | "oldest" | "rateHigh" | "rateLow";

const sortOptionsOf = (language: AppLanguage): { value: RuleSort; label: string }[] => {
  const { sorts } = wordsIn(FEE_RULE_WORDS, language).tables;
  return [
    { value: "newest", label: sorts.newest },
    { value: "oldest", label: sorts.oldest },
    { value: "rateHigh", label: sorts.rateHigh },
    { value: "rateLow", label: sorts.rateLow },
  ];
};

// What the scope search keeps: every scope, one picked scope, or the scopes holding the typed words.
type ScopeSearch =
  | { kind: "all" }
  | { kind: "exact"; scope: string }
  | { kind: "text"; query: string };

type RuleFilters = {
  scope: ScopeSearch;
  // yyyy-mm-dd, or "" for no bound.
  from: string;
  to: string;
  // The rate in percent as typed, or "".
  rate: string;
};

const ruleColumnsOf = (language: AppLanguage): readonly TableColumn[] => {
  const headers = wordsIn(FEE_RULE_WORDS, language).tables.columns;
  return [
    { key: "scope", header: headers.scope, kind: "name" },
    { key: "rate", header: headers.rate, kind: "number" },
    { key: "flatAmount", header: headers.flatAmount, kind: "number" },
    { key: "minimum", header: headers.minimum, kind: "number" },
    { key: "maximum", header: headers.maximum, kind: "number" },
    { key: "from", header: headers.from, kind: "date" },
    { key: "to", header: headers.to, kind: "date" },
    { key: "status", header: headers.status, kind: "text" },
  ];
};

const missingGlobalRowOf = (language: AppLanguage): TableRowData => ({
  key: "no-global-rule",
  cells: {
    scope: "Global",
    rate: wordsIn(FEE_RULE_WORDS, language).tables.noGlobalRule,
    flatAmount: null,
    minimum: null,
    maximum: null,
    from: null,
    to: null,
    status: null,
  },
});

const scopeCellOf = (rule: FeeRuleRow, language: AppLanguage): ReactNode => {
  if (rule.isGlobal || rule.institutionName === null) return rule.scope;
  return (
    <>
      {shownStoredText(rule.institutionName, language)}
      <span className="ui-table-sub data-text fee-rule-scope-slug">{rule.scope}</span>
    </>
  );
};

const statusCellOf = (rule: FeeRuleRow, language: AppLanguage): ReactNode => {
  const words = wordsIn(FEE_RULE_WORDS, language).tables;
  if (rule.status === "cancelled") {
    return (
      <span className="status-badge" data-status="cancelled">
        {words.cancelledBadge}
      </span>
    );
  }
  if (rule.status === "replaced") {
    return (
      <span className="status-badge" data-status="closed">
        {words.replacedBadge}
      </span>
    );
  }
  if (rule.status === "scheduled") {
    return (
      <>
        <span className="status-badge" data-status="upcoming">
          {words.scheduledBadge}
        </span>
        {rule.consentCount === null ? null : (
          <span className="ui-table-sub data-text">
            {words.consentCount(rule.consentCount.consented, rule.consentCount.asked)}
          </span>
        )}
        {rule.canCancel ? <CancelFeeRuleButton ruleId={rule.id} /> : null}
      </>
    );
  }
  return null;
};

const feeRuleStartCellOf = (start: string, language: AppLanguage): ReactNode => (
  <time dateTime={start}>{formatFeeRuleStartShort(start, language)}</time>
);

const toTableRow = (rule: FeeRuleRow, language: AppLanguage): TableRowData => ({
  key: rule.id,
  cells: {
    scope: scopeCellOf(rule, language),
    rate: formatBasisPoints(rule.basisPoints, language),
    flatAmount: formatMinorUnits(rule.flatAmount, rule.currency, language),
    minimum:
      rule.minimumFeeAmount === null
        ? null
        : formatMinorUnits(rule.minimumFeeAmount, rule.currency, language),
    maximum:
      rule.maximumFeeAmount === null
        ? null
        : formatMinorUnits(rule.maximumFeeAmount, rule.currency, language),
    from: feeRuleStartCellOf(rule.effectiveFrom, language),
    to: rule.effectiveTo === null ? null : feeRuleStartCellOf(rule.effectiveTo, language),
    status: statusCellOf(rule, language),
  },
});

const scopeIsKept = (rule: FeeRuleRow, search: ScopeSearch): boolean => {
  if (search.kind === "all") return true;
  if (search.kind === "exact") return rule.scope === search.scope;
  return fieldsMatchQuery([rule.scope], search.query);
};

// A rule is kept when the days it is in force touch the chosen days, read as whole days in WIB.
const windowIsKept = (rule: FeeRuleRow, from: string, to: string): boolean => {
  const startsBeforeRangeEnds =
    to === "" || Date.parse(rule.effectiveFrom) <= Date.parse(`${to}T23:59:59.999+07:00`);
  const endsAfterRangeStarts =
    from === "" ||
    rule.effectiveTo === null ||
    Date.parse(rule.effectiveTo) > Date.parse(`${from}T00:00:00.000+07:00`);
  return startsBeforeRangeEnds && endsAfterRangeStarts;
};

// "2,5" and "2.5" both read as 2.5 percent, which is 250 basis points.
const basisPointsOfTyped = (typed: string): number | null => {
  const percent = Number(typed.trim().replace(",", "."));
  if (typed.trim() === "" || Number.isNaN(percent)) return null;
  return Math.round(percent * 100);
};

const ruleIsKept = (rule: FeeRuleRow, filters: RuleFilters): boolean => {
  const typedBasisPoints = basisPointsOfTyped(filters.rate);
  return (
    scopeIsKept(rule, filters.scope) &&
    windowIsKept(rule, filters.from, filters.to) &&
    (typedBasisPoints === null || rule.basisPoints === typedBasisPoints)
  );
};

const compareRules =
  (sort: RuleSort) =>
  (a: FeeRuleRow, b: FeeRuleRow): number => {
    if (sort === "rateHigh") return b.basisPoints - a.basisPoints;
    if (sort === "rateLow") return a.basisPoints - b.basisPoints;
    const byStart = a.effectiveFrom.localeCompare(b.effectiveFrom);
    return sort === "oldest" ? byStart : -byStart;
  };

const scopeSuggestionsFor = (
  rules: readonly FeeRuleRow[],
  typed: string,
  language: AppLanguage,
): SearchSuggestion[] => {
  const kinds = wordsIn(FEE_RULE_WORDS, language).tables.suggestionKinds;
  const scopes = [...new Set(rules.map((rule) => rule.scope))];
  return scopes
    .filter((scope) => fieldsMatchQuery([scope], typed))
    .map((scope) => ({
      id: scope,
      kind: scope === "Global" ? kinds.globalRule : kinds.institution,
      label: scope,
    }));
};

const hasAnyFilter = (filters: RuleFilters): boolean =>
  filters.scope.kind !== "all" || filters.from !== "" || filters.to !== "" || filters.rate !== "";

const NO_FILTERS: RuleFilters = { scope: { kind: "all" }, from: "", to: "", rate: "" };

/**
 * The rules in force and every saved rule, searchable by scope, by the days in force and by the
 * rate, and sorted. Both tables follow the same search and order.
 */
export function FeeRuleTables({
  rules,
  activeRuleIds,
  hasActiveGlobal,
}: {
  rules: FeeRuleRow[];
  activeRuleIds: string[];
  hasActiveGlobal: boolean;
}) {
  const [typed, setTyped] = useState("");
  const [filters, setFilters] = useState<RuleFilters>(NO_FILTERS);
  const [sort, setSort] = useState<RuleSort>("newest");
  const language = useLanguage();
  const words = wordsIn(FEE_RULE_WORDS, language).tables;
  const suggestions = useMemo(
    () => scopeSuggestionsFor(rules, typed, language),
    [rules, typed, language],
  );
  const isFiltered = hasAnyFilter(filters);

  const shownOf = (list: FeeRuleRow[]) =>
    list.filter((rule) => ruleIsKept(rule, filters)).sort(compareRules(sort));
  const activeIds = new Set(activeRuleIds);
  const shownActive = shownOf(rules.filter((rule) => activeIds.has(rule.id)));
  const shownSaved = shownOf(rules);
  const showsMissingGlobal = !hasActiveGlobal && !isFiltered;
  const activeRows = [
    ...(showsMissingGlobal ? [missingGlobalRowOf(language)] : []),
    ...shownActive.map((rule) => toTableRow(rule, language)),
  ];
  const savedRows = shownSaved.map((rule) => toTableRow(rule, language));
  const activePaging = usePagedRows(activeRows);
  const savedPaging = usePagedRows(savedRows);

  const returnBothTablesToFirstPage = () => {
    activePaging.returnToFirstPage();
    savedPaging.returnToFirstPage();
  };
  const changeFilters = (change: Partial<RuleFilters>) => {
    setFilters((current) => ({ ...current, ...change }));
    returnBothTablesToFirstPage();
  };
  const clearAll = () => {
    setTyped("");
    setFilters(NO_FILTERS);
    returnBothTablesToFirstPage();
  };

  return (
    <>
      <div className="admin-list-controls">
        <SearchSuggest
          label={words.searchLabel}
          placeholder={words.searchPlaceholder}
          value={typed}
          onValueChange={setTyped}
          suggestions={suggestions}
          onSearch={(query) =>
            changeFilters({ scope: query === "" ? { kind: "all" } : { kind: "text", query } })
          }
          onPick={(suggestion) => {
            setTyped(suggestion.label);
            changeFilters({ scope: { kind: "exact", scope: suggestion.label } });
          }}
          onClear={() => {
            setTyped("");
            changeFilters({ scope: { kind: "all" } });
          }}
        />
        <div className="form-field admin-list-select">
          <FormLabel htmlFor="fee-rule-sort">{words.sortLabel}</FormLabel>
          <SelectField
            id="fee-rule-sort"
            label={words.sortLabel}
            value={sort}
            onChange={(value) => setSort(value as RuleSort)}
            options={sortOptionsOf(language)}
          />
        </div>
      </div>

      <div className="fee-rule-filters">
        <div className="form-field">
          <FormLabel htmlFor="fee-rule-from">{words.fromLabel}</FormLabel>
          <FormInput
            id="fee-rule-from"
            type="date"
            value={filters.from}
            max={filters.to || undefined}
            onChange={(event) => changeFilters({ from: event.target.value })}
          />
        </div>
        <div className="form-field">
          <FormLabel htmlFor="fee-rule-to">{words.toLabel}</FormLabel>
          <FormInput
            id="fee-rule-to"
            type="date"
            value={filters.to}
            min={filters.from || undefined}
            onChange={(event) => changeFilters({ to: event.target.value })}
          />
        </div>
        <div className="form-field">
          <FormLabel htmlFor="fee-rule-rate">{words.rateFilterLabel}</FormLabel>
          <FormInput
            id="fee-rule-rate"
            inputMode="decimal"
            placeholder={words.rateFilterPlaceholder}
            value={filters.rate}
            onChange={(event) => changeFilters({ rate: event.target.value })}
          />
        </div>
      </div>

      {isFiltered ? (
        <p className="search-result-line" role="status">
          {words.matchLine(shownActive.length, shownSaved.length)}
          <Button variant="link" size="sm" onClick={clearAll}>
            {words.showAll}
          </Button>
        </p>
      ) : null}

      <PageSection title={words.activeTitle} action={<NewFeeRuleButton />}>
        {activeRows.length > 0 ? (
          <Table
            label={words.activeTitle}
            columns={ruleColumnsOf(language)}
            rows={activePaging.pageRows}
            stacked
            footer={
              <TablePagingFooter label={words.activePagingName} {...activePaging.pagingProps} />
            }
          />
        ) : (
          <p className="muted-copy">{words.noActiveMatch}</p>
        )}
      </PageSection>

      <PageSection title={words.savedTitle}>
        {rules.length === 0 ? (
          <EmptyState
            kind="nothing-yet"
            size="compact"
            title={words.emptyTitle}
            description={words.emptyDescription}
          />
        ) : null}
        {rules.length > 0 && shownSaved.length === 0 ? (
          <p className="muted-copy">{words.noSavedMatch}</p>
        ) : null}
        {shownSaved.length > 0 ? (
          <Table
            label={words.savedTitle}
            columns={ruleColumnsOf(language)}
            rows={savedPaging.pageRows}
            stacked
            footer={
              <TablePagingFooter label={words.savedPagingName} {...savedPaging.pagingProps} />
            }
          />
        ) : null}
      </PageSection>
    </>
  );
}
