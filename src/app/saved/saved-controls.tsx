"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import {
  Button,
  FormLabel,
  SearchSuggest,
  SelectField,
  type SearchSuggestion,
} from "@/components/ui";
import {
  DEFAULT_SAVED_PAGE_SIZE,
  SAVED_PAGE_SIZES,
  hasSavedFilters,
  savedHref,
  type SavedFilters,
} from "./saved-filters";

const STATUS_OPTIONS = [
  { value: "", label: "Semua" },
  { value: "open", label: "Dibuka" },
  { value: "closing", label: "Segera ditutup" },
  { value: "closed", label: "Ditutup" },
];

const suggestionsFor = (
  typed: string,
  names: { titles: readonly string[]; organizers: readonly string[] },
): SearchSuggestion[] => {
  const needle = typed.trim().toLowerCase();
  const matches = (name: string) => name.toLowerCase().includes(needle);
  return [
    ...names.titles
      .filter(matches)
      .map((title) => ({ id: `title:${title}`, label: title, kind: "Kompetisi" })),
    ...names.organizers.filter(matches).map((organizer) => ({
      id: `organizer:${organizer}`,
      label: organizer,
      kind: "Penyelenggara",
    })),
  ];
};

/** Cari and Status over the saved list. Each change loads the first page under the new filters. */
export function SavedControls({
  filters,
  names,
  matchCount,
}: {
  filters: SavedFilters;
  names: { titles: readonly string[]; organizers: readonly string[] };
  matchCount: number;
}) {
  const router = useRouter();
  const [isLoading, startLoading] = useTransition();
  const [typed, setTyped] = useState(filters.q);

  const apply = (change: Partial<SavedFilters>) =>
    startLoading(() => router.push(savedHref({ ...filters, ...change })));

  return (
    <div className="stack-md">
      <div className="admin-list-controls">
        <SearchSuggest
          label="Cari"
          placeholder="Judul kompetisi atau penyelenggara"
          value={typed}
          onValueChange={setTyped}
          suggestions={suggestionsFor(typed, names)}
          onSearch={(query) => apply({ q: query })}
          onPick={(suggestion) => {
            setTyped(suggestion.label);
            apply({ q: suggestion.label });
          }}
          onClear={() => {
            setTyped("");
            apply({ q: "" });
          }}
          searching={isLoading}
        />
        <div className="form-field admin-list-select">
          <FormLabel htmlFor="saved-status">Status</FormLabel>
          <SelectField
            id="saved-status"
            label="Status"
            value={filters.status}
            onChange={(value) => apply({ status: value as SavedFilters["status"] })}
            options={STATUS_OPTIONS}
          />
        </div>
      </div>
      {hasSavedFilters(filters) ? (
        <p className="search-result-line" role="status">
          {`${matchCount} kompetisi cocok`}
          <Button
            variant="link"
            size="sm"
            onClick={() => {
              setTyped("");
              apply({ q: "", status: "" });
            }}
          >
            Tampilkan semua
          </Button>
        </p>
      ) : null}
    </div>
  );
}

/** How many saved competitions a page holds, as on the dashboard's registration table. */
export function SavedPageSize({ filters }: { filters: SavedFilters }) {
  const router = useRouter();
  return (
    <SelectField
      className="registration-table-page-size"
      label="Baris per halaman"
      options={SAVED_PAGE_SIZES.map((size) => ({ value: String(size), label: `${size} baris` }))}
      value={String(filters.pageSize ?? DEFAULT_SAVED_PAGE_SIZE)}
      onChange={(value) => router.push(savedHref({ ...filters, pageSize: Number(value) }))}
    />
  );
}
