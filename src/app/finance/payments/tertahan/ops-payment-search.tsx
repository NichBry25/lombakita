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

const pathForQuery = (query: string): string =>
  query === "" ? PAGE_PATH : `${PAGE_PATH}?${new URLSearchParams({ q: query })}`;

/** Finds held payments by competition, institution or payer, and opens both lists at page 1. */
export function OpsPaymentSearch({ query }: { query: string }) {
  const router = useRouter();
  const [typed, setTyped] = useState(query);
  const { suggestions, isLoading } = useFetchedSuggestions(typed, suggestionsUrlFor, suggestionsOf);

  const searchFor = (text: string) => router.push(pathForQuery(text));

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
