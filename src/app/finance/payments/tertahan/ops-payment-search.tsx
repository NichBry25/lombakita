"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { SearchSuggest, useFetchedSuggestions, type SearchSuggestion } from "@/components/ui";

const PAGE_PATH = "/finance/payments/tertahan";

const suggestionsOf = (body: unknown): SearchSuggestion[] =>
  (body as { suggestions: { kind: string; label: string; detail: string }[] }).suggestions.map(
    (suggestion) => ({ ...suggestion, id: `${suggestion.kind}:${suggestion.label}` }),
  );

const suggestionsUrlFor = (query: string): string =>
  `/api/finance-ops/payment-proofs/search-suggestions?${new URLSearchParams({ q: query })}`;

const pathForQuery = (query: string, chosenRows: ChosenRows): string => {
  const params = new URLSearchParams(query === "" ? [] : [["q", query]]);
  for (const [key, value] of chosenRows) params.append(key, value);
  const text = params.toString();
  return text ? `${PAGE_PATH}?${text}` : PAGE_PATH;
};

// The rows each of the two lists shows, as address pairs. Only a choice the address holds is in it.
type ChosenRows = readonly (readonly [string, string])[];

/** Finds held payments by competition, institution or payer, and opens both lists at page 1 with their rows kept. */
export function OpsPaymentSearch({ query, chosenRows }: { query: string; chosenRows: ChosenRows }) {
  const router = useRouter();
  const [typed, setTyped] = useState(query);
  const { suggestions, isLoading } = useFetchedSuggestions(typed, suggestionsUrlFor, suggestionsOf);

  const searchFor = (text: string) => router.push(pathForQuery(text, chosenRows));

  return (
    <SearchSuggest
      label="Cari pembayaran tertahan"
      placeholder="Lomba, institusi, atau nama peserta"
      value={typed}
      onValueChange={setTyped}
      suggestions={suggestions}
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
