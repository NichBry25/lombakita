"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useWords } from "@/components/language/use-words";
import { SearchSuggest, useFetchedSuggestions, type SearchSuggestion } from "@/components/ui";
import { PAYMENT_HOLD_WORDS } from "@/lib/language/words/payment-hold-words";
import { heldPaymentsHref, type ChosenRows } from "./held-payments-href";

const suggestionsOf = (body: unknown): SearchSuggestion[] =>
  (body as { suggestions: { kind: string; label: string; detail: string }[] }).suggestions.map(
    (suggestion) => ({ ...suggestion, id: `${suggestion.kind}:${suggestion.label}` }),
  );

const suggestionsUrlFor = (query: string): string =>
  `/api/finance-ops/payment-proofs/search-suggestions?${new URLSearchParams({ q: query })}`;

/** Finds held payments by competition, institution or payer, and opens both lists at page 1 with their rows kept. */
export function OpsPaymentSearch({ query, chosenRows }: { query: string; chosenRows: ChosenRows }) {
  const router = useRouter();
  const [typed, setTyped] = useState(query);
  const { suggestions, isLoading } = useFetchedSuggestions(typed, suggestionsUrlFor, suggestionsOf);
  const words = useWords(PAYMENT_HOLD_WORDS).search;
  const kindNames: Partial<Record<string, string>> = words.suggestionKinds;
  const shownSuggestions = suggestions.map((suggestion) => ({
    ...suggestion,
    kind: kindNames[suggestion.kind] ?? suggestion.kind,
  }));

  const searchFor = (text: string) => router.push(heldPaymentsHref(text, chosenRows));

  return (
    <SearchSuggest
      label={words.label}
      placeholder={words.placeholder}
      value={typed}
      onValueChange={setTyped}
      suggestions={shownSuggestions}
      suggestionsLoading={isLoading}
      onSearch={searchFor}
      onPick={(suggestion) => {
        setTyped(suggestion.label);
        searchFor(suggestion.label);
      }}
      onClear={() => {
        setTyped("");
        searchFor("");
      }}
    />
  );
}
