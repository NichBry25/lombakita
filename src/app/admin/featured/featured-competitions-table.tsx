"use client";

import { useMemo, useState } from "react";
import { useLanguage } from "@/components/language/language-context";
import { useWords } from "@/components/language/use-words";
import {
  Button,
  SearchSuggest,
  Table,
  type SearchSuggestion,
  type TableColumn,
  type TableRowData,
} from "@/components/ui";
import { shownStoredText } from "@/lib/accounts/shown-stored-text";
import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { FEATURED_WORDS } from "@/lib/language/words/featured-words";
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

type TableWords = (typeof FEATURED_WORDS)["id"]["table"];

const featuredColumnsOf = ({ columns }: TableWords): readonly TableColumn[] => [
  { key: "title", header: columns.title, kind: "name" },
  { key: "institution", header: columns.institution, kind: "text" },
  { key: "order", header: columns.order, kind: "number" },
  { key: "actions", header: columns.actions, kind: "control", hideHeader: true },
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
  language: AppLanguage,
): SearchSuggestion[] => {
  const kinds = wordsIn(FEATURED_WORDS, language).table.suggestionKinds;
  const institutions = new Map<string, SearchSuggestion>();
  for (const row of rows) {
    if (institutions.has(row.institutionSlug)) continue;
    if (!fieldsMatchQuery(institutionFields(row), query)) continue;
    institutions.set(row.institutionSlug, {
      id: `${INSTITUTION_PREFIX}${row.institutionSlug}`,
      kind: kinds.institution,
      label: row.institutionName,
      detail: row.institutionSlug,
    });
  }
  const competitions = rows
    .filter((row) => fieldsMatchQuery([row.title, ...institutionFields(row)], query))
    .map((row) => ({
      id: `${COMPETITION_PREFIX}${row.id}`,
      kind: kinds.competition,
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
  const language = useLanguage();
  const words = useWords(FEATURED_WORDS).table;
  const [typed, setTyped] = useState("");
  const [search, setSearch] = useState<FeaturedSearch>({ kind: "all" });
  // Search and table both read these, so what is searched is what is shown.
  const shownRows = useMemo(
    () =>
      rows.map((row) => ({
        ...row,
        institutionName: shownStoredText(row.institutionName, language),
      })),
    [rows, language],
  );
  const suggestions = useMemo(
    () => suggestionsFor(shownRows, typed, language),
    [shownRows, typed, language],
  );
  const keptRows = shownRows.filter((row) => rowIsKept(row, search));
  const searchedFor = searchedForText(search);

  const showAll = () => {
    setTyped("");
    setSearch({ kind: "all" });
  };

  return (
    <div className="stack-md">
      <SearchSuggest
        label={words.searchLabel}
        placeholder={words.searchPlaceholder}
        value={typed}
        onValueChange={setTyped}
        suggestions={suggestions}
        onSearch={(query) => setSearch(query === "" ? { kind: "all" } : { kind: "text", query })}
        onPick={(suggestion) => {
          setTyped(suggestion.label);
          setSearch(searchOfSuggestion(shownRows, suggestion));
        }}
        onClear={showAll}
      />
      {searchedFor === null ? null : (
        <p className="search-result-line" role="status">
          {words.countLine(keptRows.length, rows.length, searchedFor)}
          <Button variant="link" size="sm" onClick={showAll}>
            {words.showAll}
          </Button>
        </p>
      )}
      {keptRows.length > 0 ? (
        <Table
          label={words.name}
          columns={featuredColumnsOf(words)}
          rows={keptRows.map(tableRowOf)}
          stacked
        />
      ) : (
        <p className="muted-copy">{words.noMatch}</p>
      )}
    </div>
  );
}
