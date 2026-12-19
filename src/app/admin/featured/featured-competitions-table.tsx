"use client";

import { useMemo, useState } from "react";
import {
  Button,
  SearchSuggest,
  Table,
  type SearchSuggestion,
  type TableColumn,
  type TableRowData,
} from "@/components/ui";
import { fieldsMatchQuery } from "@/lib/text/search-match";
import { FeaturedRowForm } from "./featured-row-form";

export type FeaturedCompetitionRow = {
  id: string;
  title: string;
  isFeatured: boolean;
  featuredOrder: number | null;
  institutionSlug: string;
  institutionName: string;
};

// What a search keeps: one institution, one competition, or every row whose words match.
type FeaturedSearch =
  | { kind: "all" }
  | { kind: "text"; query: string }
  | { kind: "institution"; slug: string; name: string }
  | { kind: "competition"; id: string; title: string };

const FEATURED_COLUMNS: readonly TableColumn[] = [
  { key: "title", header: "Judul", kind: "name" },
  { key: "institution", header: "Institusi", kind: "text" },
  { key: "order", header: "Urutan", kind: "number" },
  { key: "actions", header: "Tindakan", kind: "control", hideHeader: true },
];

const INSTITUTION_PREFIX = "institusi:";
const COMPETITION_PREFIX = "lomba:";

const institutionFields = (row: FeaturedCompetitionRow) => [
  row.institutionName,
  row.institutionSlug,
];

// Institutions first, one per institution, then the competitions whose title matches.
const suggestionsFor = (
  rows: readonly FeaturedCompetitionRow[],
  query: string,
): SearchSuggestion[] => {
  const institutions = new Map<string, SearchSuggestion>();
  for (const row of rows) {
    if (institutions.has(row.institutionSlug)) continue;
    if (!fieldsMatchQuery(institutionFields(row), query)) continue;
    institutions.set(row.institutionSlug, {
      id: `${INSTITUTION_PREFIX}${row.institutionSlug}`,
      kind: "Institusi",
      label: row.institutionName,
      detail: row.institutionSlug,
    });
  }
  const competitions = rows
    .filter((row) => fieldsMatchQuery([row.title, ...institutionFields(row)], query))
    .map((row) => ({
      id: `${COMPETITION_PREFIX}${row.id}`,
      kind: "Lomba",
      label: row.title,
      detail: row.institutionName,
    }));
  return [...institutions.values(), ...competitions];
};

const searchOfSuggestion = (
  rows: readonly FeaturedCompetitionRow[],
  suggestion: SearchSuggestion,
): FeaturedSearch => {
  if (suggestion.id.startsWith(INSTITUTION_PREFIX)) {
    return {
      kind: "institution",
      slug: suggestion.id.slice(INSTITUTION_PREFIX.length),
      name: suggestion.label,
    };
  }
  const id = suggestion.id.slice(COMPETITION_PREFIX.length);
  const row = rows.find((entry) => entry.id === id);
  return { kind: "competition", id, title: row?.title ?? suggestion.label };
};

const rowIsKept = (row: FeaturedCompetitionRow, search: FeaturedSearch): boolean => {
  if (search.kind === "all") return true;
  if (search.kind === "institution") return row.institutionSlug === search.slug;
  if (search.kind === "competition") return row.id === search.id;
  return fieldsMatchQuery([row.title, ...institutionFields(row)], search.query);
};

const searchedForText = (search: FeaturedSearch): string | null => {
  if (search.kind === "all") return null;
  if (search.kind === "institution") return search.name;
  if (search.kind === "competition") return search.title;
  return search.query;
};

const tableRowOf = (row: FeaturedCompetitionRow): TableRowData => ({
  key: row.id,
  cells: {
    title: row.title,
    institution: (
      <>
        {row.institutionName}
        <span className="ui-table-sub data-text">{row.institutionSlug}</span>
      </>
    ),
    order: row.featuredOrder,
    actions: (
      <FeaturedRowForm
        competitionId={row.id}
        initialIsFeatured={row.isFeatured}
        initialFeaturedOrder={row.featuredOrder}
      />
    ),
  },
});

/** The published competitions, searchable by title and by institution name or slug. */
export function FeaturedCompetitionsTable({ rows }: { rows: FeaturedCompetitionRow[] }) {
  const [typed, setTyped] = useState("");
  const [search, setSearch] = useState<FeaturedSearch>({ kind: "all" });
  const suggestions = useMemo(() => suggestionsFor(rows, typed), [rows, typed]);
  const keptRows = rows.filter((row) => rowIsKept(row, search));
  const searchedFor = searchedForText(search);

  const showAll = () => {
    setTyped("");
    setSearch({ kind: "all" });
  };

  return (
    <div className="stack-md">
      <SearchSuggest
        label="Cari lomba atau institusi"
        placeholder="Judul lomba, nama institusi, atau keduanya"
        value={typed}
        onValueChange={setTyped}
        suggestions={suggestions}
        onSearch={(query) => setSearch(query === "" ? { kind: "all" } : { kind: "text", query })}
        onPick={(suggestion) => {
          setTyped(suggestion.label);
          setSearch(searchOfSuggestion(rows, suggestion));
        }}
        onClear={showAll}
      />
      {searchedFor === null ? null : (
        <p className="search-result-line" role="status">
          {`${keptRows.length} dari ${rows.length} lomba untuk “${searchedFor}”`}
          <Button variant="link" size="sm" onClick={showAll}>
            Tampilkan semua
          </Button>
        </p>
      )}
      {keptRows.length > 0 ? (
        <Table
          label="Lomba unggulan"
          columns={FEATURED_COLUMNS}
          rows={keptRows.map(tableRowOf)}
          stacked
        />
      ) : (
        <p className="muted-copy">Tidak ada lomba yang cocok dengan pencarian ini.</p>
      )}
    </div>
  );
}
