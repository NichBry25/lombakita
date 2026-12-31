"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { SEARCH_TEXT_MAX_LENGTH } from "@/app/competitions/search-params";
import { useLanguage } from "@/components/language/language-context";
import { useWords } from "@/components/language/use-words";
import {
  Button,
  FormLabel,
  SearchSuggest,
  SelectField,
  type SearchSuggestion,
} from "@/components/ui";
import { shownStoredText, storedTextShownAs } from "@/lib/accounts/shown-stored-text";
import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { COMPETITION_LIST_WORDS } from "@/lib/language/words/competition-list-words";
import { SAVED_WORDS } from "@/lib/language/words/saved-words";
import { hasSavedFilters, savedHref, type SavedFilters } from "./saved-filters";

const statusOptionsIn = (language: AppLanguage) => {
  const savedWords = wordsIn(SAVED_WORDS, language).list;
  const listWords = wordsIn(COMPETITION_LIST_WORDS, language);
  return [
    { value: "", label: savedWords.allStatuses },
    { value: "open", label: listWords.statusOpen },
    { value: "closing", label: listWords.statusClosingSoon },
    { value: "closed", label: listWords.statusClosed },
  ];
};

const suggestionsFor = (
  typed: string,
  names: { titles: readonly string[]; organizers: readonly string[] },
  language: AppLanguage,
): SearchSuggestion[] => {
  const words = wordsIn(SAVED_WORDS, language).list;
  const needle = typed.trim().toLowerCase();
  const matches = (name: string) => name.toLowerCase().includes(needle);
  return [
    ...names.titles
      .filter(matches)
      .map((title) => ({ id: `title:${title}`, label: title, kind: words.competitionKind })),
    ...names.organizers
      .map((organizer) => ({
        id: `organizer:${organizer}`,
        label: shownStoredText(organizer, language),
        kind: words.organizerKind,
      }))
      .filter((suggestion) => matches(suggestion.label)),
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
  const language = useLanguage();
  const words = useWords(SAVED_WORDS).list;
  const [isLoading, startLoading] = useTransition();
  const [typed, setTyped] = useState(() => shownStoredText(filters.q, language));

  const apply = (change: Partial<SavedFilters>) =>
    startLoading(() => router.push(savedHref({ ...filters, ...change })));

  // The server searches the stored names, so a shown organizer name goes back as it is stored.
  const searchFor = (query: string) =>
    apply({ q: storedTextShownAs(query, names.organizers, language) });

  return (
    <div className="stack-md">
      <div className="admin-list-controls">
        <SearchSuggest
          label={words.searchName}
          placeholder={words.searchPlaceholder}
          value={typed}
          onValueChange={setTyped}
          suggestions={suggestionsFor(typed, names, language)}
          onSearch={searchFor}
          onPick={(suggestion) => {
            setTyped(suggestion.label);
            searchFor(suggestion.label);
          }}
          onClear={() => {
            setTyped("");
            apply({ q: "" });
          }}
          searching={isLoading}
          maxLength={SEARCH_TEXT_MAX_LENGTH}
        />
        <div className="form-field admin-list-select">
          <FormLabel htmlFor="saved-status">{words.statusName}</FormLabel>
          <SelectField
            id="saved-status"
            label={words.statusName}
            value={filters.status}
            onChange={(value) => apply({ status: value as SavedFilters["status"] })}
            options={statusOptionsIn(language)}
          />
        </div>
      </div>
      {hasSavedFilters(filters) ? (
        <p className="search-result-line" role="status">
          {words.matchCount(matchCount)}
          <Button
            variant="link"
            size="sm"
            onClick={() => {
              setTyped("");
              apply({ q: "", status: "" });
            }}
          >
            {words.showAllButton}
          </Button>
        </p>
      ) : null}
    </div>
  );
}
