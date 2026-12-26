"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import {
  Button,
  FormLabel,
  SearchSuggest,
  SelectField,
  type SearchSuggestion,
  type SelectFieldOption,
} from "@/components/ui";
import { useWords } from "@/components/language/use-words";
import { AUDIT_LOG_WORDS } from "@/lib/language/words/audit-log-words";
import {
  auditLogHref,
  hasAuditLogFilters,
  withoutAuditLogFilters,
  type AuditLogFilters,
} from "./audit-log-filters";

const ALL = "";

const suggestionsFor = (
  typed: string,
  events: readonly SelectFieldOption[],
  actors: readonly SelectFieldOption[],
  kindNames: { event: string; actor: string },
): SearchSuggestion[] => {
  const needle = typed.trim().toLowerCase();
  const matches = (option: SelectFieldOption) => option.label.toLowerCase().includes(needle);
  return [
    ...events.filter(matches).map((option) => ({
      id: `peristiwa:${option.value}`,
      label: option.label,
      kind: kindNames.event,
    })),
    ...actors.filter(matches).map((option) => ({
      id: `aktor:${option.value}`,
      label: option.label,
      kind: kindNames.actor,
    })),
  ];
};

/**
 * Cari and Peristiwa over the log. Aktor and the date range are filters in their table columns.
 * Each change loads the first page of the log under the new filters; picking a suggestion sets its
 * Peristiwa or Aktor filter.
 */
export function AuditLogControls({
  path,
  filters,
  events,
  actors,
  matchCount,
}: {
  path: string;
  filters: AuditLogFilters;
  events: readonly SelectFieldOption[];
  actors: readonly SelectFieldOption[];
  matchCount: number;
}) {
  const router = useRouter();
  const words = useWords(AUDIT_LOG_WORDS);
  const [isLoading, startLoading] = useTransition();
  const [typed, setTyped] = useState(filters.q);

  const apply = (change: Partial<AuditLogFilters>) =>
    startLoading(() => router.push(auditLogHref(path, { ...filters, ...change })));

  const pick = (suggestion: SearchSuggestion) => {
    const separatorAt = suggestion.id.indexOf(":");
    const kind = suggestion.id.slice(0, separatorAt);
    const value = suggestion.id.slice(separatorAt + 1);
    setTyped("");
    apply(kind === "aktor" ? { q: "", actor: value } : { q: "", event: value });
  };

  const clearAll = () => {
    setTyped("");
    startLoading(() => router.push(auditLogHref(path, withoutAuditLogFilters(filters))));
  };

  return (
    <div className="stack-md">
      <div className="admin-list-controls">
        <SearchSuggest
          label={words.searchLabel}
          placeholder={words.searchPlaceholder}
          value={typed}
          onValueChange={setTyped}
          suggestions={suggestionsFor(typed, events, actors, words.columns)}
          onSearch={(query) => apply({ q: query })}
          onPick={pick}
          onClear={() => {
            setTyped("");
            apply({ q: "" });
          }}
          searching={isLoading}
        />
        <div className="form-field admin-list-select">
          <FormLabel htmlFor="audit-log-event">{words.columns.event}</FormLabel>
          <SelectField
            id="audit-log-event"
            label={words.columns.event}
            value={filters.event}
            onChange={(value) => apply({ event: value })}
            options={[{ value: ALL, label: words.allEvents }, ...events]}
          />
        </div>
      </div>
      {hasAuditLogFilters(filters) ? (
        <p className="search-result-line" role="status">
          {words.matchCount(matchCount)}
          <Button variant="link" size="sm" onClick={clearAll}>
            {words.showAll}
          </Button>
        </p>
      ) : null}
    </div>
  );
}
