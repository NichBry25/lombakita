"use client";

import { useEffect, useState } from "react";
import type { SearchSuggestion } from "./search-suggest";

const DEFAULT_WAIT_AFTER_TYPING_MS = 200;
const DEFAULT_MIN_LETTERS = 2;

/**
 * The suggestions a route gives for the typed words, and whether the ones for the latest words are
 * still on their way. They are read after a short pause in typing so a
 * fast typist sends one request, not one per letter. Under minLetters typed letters nothing is read
 * and there are no suggestions. A failed read keeps the last suggestions, and the typed search
 * still works through Enter or Cari. Pass a suggestionsOf defined outside the component, so it
 * stays the same function between renders.
 */
export function useFetchedSuggestions(
  typed: string,
  urlFor: (query: string) => string,
  suggestionsOf: (body: unknown) => SearchSuggestion[],
  {
    minLetters = DEFAULT_MIN_LETTERS,
    waitMs = DEFAULT_WAIT_AFTER_TYPING_MS,
  }: { minLetters?: number; waitMs?: number } = {},
): { suggestions: SearchSuggestion[]; isLoading: boolean } {
  const [answered, setAnswered] = useState<{ url: string | null; suggestions: SearchSuggestion[] }>(
    { url: null, suggestions: [] },
  );
  const query = typed.trim();
  const url = query.length >= minLetters ? urlFor(query) : null;

  useEffect(() => {
    if (url === null) return;
    const controller = new AbortController();
    const keepLastSuggestions = () => {
      if (controller.signal.aborted) return;
      setAnswered((last) => ({ url, suggestions: last.suggestions }));
    };
    const timer = setTimeout(async () => {
      try {
        const response = await fetch(url, { signal: controller.signal });
        if (!response.ok) return keepLastSuggestions();
        setAnswered({ url, suggestions: suggestionsOf(await response.json()) });
      } catch {
        keepLastSuggestions();
      }
    }, waitMs);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [url, suggestionsOf, waitMs]);

  return {
    suggestions: url === null ? [] : answered.suggestions,
    isLoading: url !== null && answered.url !== url,
  };
}
