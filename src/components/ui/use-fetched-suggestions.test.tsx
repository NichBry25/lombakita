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

  it("waits the given time and needs the given letters", async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn<(url: string) => Promise<Response>>(
      async () => new Response(JSON.stringify({ names: [] }), { status: 200 }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const options = { minLetters: 3, waitMs: 250 };
    const { rerender } = renderHook(
      ({ typed }) => useFetchedSuggestions(typed, urlFor, suggestionsOf, options),
      { initialProps: { typed: "bu" } },
    );

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    const requestsWithTwoLetters = fetchMock.mock.calls.length;
    rerender({ typed: "bud" });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(249);
    });
    const requestsBeforeTheWait = fetchMock.mock.calls.length;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });

    expect({
      requestsWithTwoLetters,
      requestsBeforeTheWait,
      reads: fetchMock.mock.calls.map(([url]) => url),
    }).toEqual({
      requestsWithTwoLetters: 0,
      requestsBeforeTheWait: 0,
      reads: ["/cari?q=bud"],
    });
  });

  it("drops its suggestions when the text falls under the letters", async () => {
    vi.useFakeTimers();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ names: ["Budi"] }), { status: 200 })),
    );
    const options = { minLetters: 3, waitMs: 250 };
    const { result, rerender } = renderHook(
      ({ typed }) => useFetchedSuggestions(typed, urlFor, suggestionsOf, options),
      { initialProps: { typed: "bud" } },
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(250);
    });
    const answered = result.current.suggestions.length;

    rerender({ typed: "bu" });

    expect({ answered, after: result.current }).toEqual({
      answered: 1,
      after: { isLoading: false, suggestions: [] },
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
