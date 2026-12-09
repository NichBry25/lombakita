// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { useFetchedSuggestions } from "./use-fetched-suggestions";
import type { SearchSuggestion } from "./search-suggest";

const suggestionsOf = (body: unknown): SearchSuggestion[] =>
  (body as { names: string[] }).names.map((name) => ({ id: name, kind: "Institusi", label: name }));
const urlFor = (query: string) => `/cari?q=${query}`;

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const settle = async () => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(250);
  });
};

describe("useFetchedSuggestions", () => {
  it("waits for a pause, reads once for the latest words, and loads nothing under two letters", async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn(async (url: string) => {
      const names = url.endsWith("q=see") ? ["Seed Academy"] : [];
      return new Response(JSON.stringify({ names }), { status: 200 });
    });
    vi.stubGlobal("fetch", fetchMock);
    const { result, rerender } = renderHook(
      ({ typed }) => useFetchedSuggestions(typed, urlFor, suggestionsOf),
      { initialProps: { typed: "s" } },
    );
    const underTwoLetters = result.current.isLoading;

    rerender({ typed: "se" });
    rerender({ typed: "see" });
    const whileWaiting = result.current.isLoading;
    await settle();

    expect({
      underTwoLetters,
      whileWaiting,
      reads: fetchMock.mock.calls.map(([url]) => url),
      after: result.current,
    }).toEqual({
      underTwoLetters: false,
      whileWaiting: true,
      reads: ["/cari?q=see"],
      after: {
        isLoading: false,
        suggestions: [{ id: "Seed Academy", kind: "Institusi", label: "Seed Academy" }],
      },
    });
  });

  it("stops loading and keeps the last suggestions when a read fails", async () => {
    vi.useFakeTimers();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("{}", { status: 500 })),
    );
    const { result } = renderHook(() => useFetchedSuggestions("seed", urlFor, suggestionsOf));

    await settle();

    expect(result.current).toEqual({ isLoading: false, suggestions: [] });
  });
});
