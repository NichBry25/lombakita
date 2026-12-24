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
): SearchSuggestion[] => {
  const needle = typed.trim().toLowerCase();
  const matches = (option: SelectFieldOption) => option.label.toLowerCase().includes(needle);
  return [
    ...events.filter(matches).map((option) => ({
      id: `peristiwa:${option.value}`,
      label: option.label,
      kind: "Peristiwa",
    })),
    ...actors.filter(matches).map((option) => ({
      id: `aktor:${option.value}`,
      label: option.label,
      kind: "Aktor",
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
          label="Cari"
          placeholder="Nama peristiwa atau aktor"
          value={typed}
          onValueChange={setTyped}
          suggestions={suggestionsFor(typed, events, actors)}
          onSearch={(query) => apply({ q: query })}
          onPick={pick}
          onClear={() => {
            setTyped("");
            apply({ q: "" });
          }}
          searching={isLoading}
        />
        <div className="form-field admin-list-select">
          <FormLabel htmlFor="audit-log-event">Peristiwa</FormLabel>
          <SelectField
            id="audit-log-event"
            label="Peristiwa"
            value={filters.event}
            onChange={(value) => apply({ event: value })}
            options={[{ value: ALL, label: "Semua" }, ...events]}
          />
        </div>
      </div>
      {hasAuditLogFilters(filters) ? (
        <p className="search-result-line" role="status">
          {`${matchCount} entri cocok`}
          <Button variant="link" size="sm" onClick={clearAll}>
            Tampilkan semua
          </Button>
        </p>
      ) : null}
    </div>
  );
}
