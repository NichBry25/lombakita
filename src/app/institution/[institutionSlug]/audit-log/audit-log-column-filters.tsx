"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import {
  Button,
  ColumnFilter,
  FormInput,
  FormLabel,
  type SelectFieldOption,
} from "@/components/ui";
import { auditLogHref, type AuditLogFilters } from "./audit-log-filters";

function useApplyFilters(path: string, filters: AuditLogFilters) {
  const router = useRouter();
  const [isLoading, startLoading] = useTransition();
  const apply = (change: Partial<AuditLogFilters>) =>
    startLoading(() =>
      router.push(auditLogHref(path, { ...filters, ...change }), { scroll: false }),
    );
  return { isLoading, apply };
}

// An end before the start would match nothing, so Terapkan waits until the order is right.
const isChronological = (from: string, to: string): boolean => !from || !to || from <= to;

/** The Waktu column's filter: a Dari and a Sampai day, applied together. */
export function AuditTimeFilter({ path, filters }: { path: string; filters: AuditLogFilters }) {
  const { isLoading, apply } = useApplyFilters(path, filters);
  const [from, setFrom] = useState(filters.from);
  const [to, setTo] = useState(filters.to);
  const isActive = filters.from !== "" || filters.to !== "";

  return (
    <ColumnFilter label="Saring waktu" isActive={isActive} loading={isLoading}>
      {(close) => (
        <>
          <div className="form-field">
            <FormLabel htmlFor="audit-log-from">Dari</FormLabel>
            <FormInput
              id="audit-log-from"
              type="date"
              value={from}
              max={to || undefined}
              onChange={(event) => setFrom(event.target.value)}
            />
          </div>
          <div className="form-field">
            <FormLabel htmlFor="audit-log-to">Sampai</FormLabel>
            <FormInput
              id="audit-log-to"
              type="date"
              value={to}
              min={from || undefined}
              onChange={(event) => setTo(event.target.value)}
            />
          </div>
          <div className="column-filter-actions">
            <Button
              type="button"
              variant="link"
              size="sm"
              onClick={() => {
                close();
                apply({ from: "", to: "" });
              }}
            >
              Hapus
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={!isChronological(from, to)}
              onClick={() => {
                close();
                apply({ from, to });
              }}
            >
              Terapkan
            </Button>
          </div>
        </>
      )}
    </ColumnFilter>
  );
}

/** The Aktor column's filter: a search over the actors, then one press picks one. */
export function AuditActorFilter({
  path,
  filters,
  actors,
}: {
  path: string;
  filters: AuditLogFilters;
  actors: readonly SelectFieldOption[];
}) {
  const { isLoading, apply } = useApplyFilters(path, filters);
  const [query, setQuery] = useState("");
  const needle = query.trim().toLowerCase();
  const shown = actors.filter((actor) => actor.label.toLowerCase().includes(needle));
  const pick = (close: () => void, actor: string) => {
    close();
    apply({ actor });
  };

  return (
    <ColumnFilter label="Saring aktor" isActive={filters.actor !== ""} loading={isLoading}>
      {(close) => (
        <>
          <div className="form-field">
            <FormLabel htmlFor="audit-log-actor-search">Cari aktor</FormLabel>
            <FormInput
              id="audit-log-actor-search"
              type="search"
              value={query}
              autoFocus
              onChange={(event) => setQuery(event.target.value)}
            />
          </div>
          <ul className="column-filter-options">
            <li>
              <button
                type="button"
                className="column-filter-option"
                aria-pressed={filters.actor === ""}
                onClick={() => pick(close, "")}
              >
                Semua aktor
              </button>
            </li>
            {shown.map((actor) => (
              <li key={actor.value}>
                <button
                  type="button"
                  className="column-filter-option"
                  aria-pressed={filters.actor === actor.value}
                  onClick={() => pick(close, actor.value)}
                >
                  {actor.label}
                </button>
              </li>
            ))}
          </ul>
          {shown.length === 0 ? <p className="form-help">Tidak ada aktor yang cocok.</p> : null}
        </>
      )}
    </ColumnFilter>
  );
}
