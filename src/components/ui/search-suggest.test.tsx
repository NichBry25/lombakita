// @vitest-environment jsdom

import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { LanguageProvider } from "@/components/language/language-context";
import { SearchSuggest, type SearchSuggestion } from "./search-suggest";

afterEach(cleanup);

const SUGGESTIONS: SearchSuggestion[] = Array.from({ length: 10 }, (_, index) => ({
  id: `s${index}`,
  kind: "Institusi",
  label: `Universitas ${index}`,
}));

function Harness({
  onSearch = () => {},
  onPick = () => {},
}: {
  onSearch?: (query: string) => void;
  onPick?: (suggestion: SearchSuggestion) => void;
}) {
  const [value, setValue] = useState("");
  return (
    <SearchSuggest
      label="Cari institusi"
      value={value}
      onValueChange={setValue}
      suggestions={SUGGESTIONS}
      onSearch={onSearch}
      onPick={onPick}
      onClear={() => setValue("")}
    />
  );
}

const field = () => screen.getByRole("combobox", { name: "Cari institusi" });
const list = () => screen.getByRole("listbox", { hidden: true });

describe("SearchSuggest", () => {
  it("opens the list from two letters and shows at most eight suggestions", () => {
    render(<Harness />);

    fireEvent.change(field(), { target: { value: "u" } });
    const hiddenAtOneLetter = list().hidden;
    fireEvent.change(field(), { target: { value: "un" } });

    expect({
      hiddenAtOneLetter,
      hiddenAtTwo: list().hidden,
      expanded: field().getAttribute("aria-expanded"),
      shown: within(list()).getAllByRole("option").length,
    }).toEqual({ hiddenAtOneLetter: true, hiddenAtTwo: false, expanded: "true", shown: 8 });
  });

  it("opens from the given letters and shows at most the given suggestions", () => {
    const twelve: SearchSuggestion[] = Array.from({ length: 12 }, (_, index) => ({
      id: `a${index}`,
      kind: "Akun",
      label: `akun${index}@example.test`,
    }));
    render(
      <SearchSuggest
        label="Cari akun"
        value="bu"
        onValueChange={() => {}}
        suggestions={twelve}
        onSearch={() => {}}
        onPick={() => {}}
        onClear={() => {}}
        minLetters={3}
        maxSuggestions={10}
      />,
    );
    const input = screen.getByRole("combobox", { name: "Cari akun" });
    const listbox = () => screen.getByRole("listbox", { hidden: true });

    fireEvent.focus(input);
    const hiddenAtTwo = listbox().hidden;
    cleanup();
    render(
      <SearchSuggest
        label="Cari akun"
        value="bud"
        onValueChange={() => {}}
        suggestions={twelve}
        onSearch={() => {}}
        onPick={() => {}}
        onClear={() => {}}
        minLetters={3}
        maxSuggestions={10}
      />,
    );
    fireEvent.focus(screen.getByRole("combobox", { name: "Cari akun" }));

    expect({
      hiddenAtTwo,
      hiddenAtThree: listbox().hidden,
      shown: within(listbox()).getAllByRole("option").length,
    }).toEqual({ hiddenAtTwo: true, hiddenAtThree: false, shown: 10 });
  });

  it("picks the suggestion chosen with the arrow keys on Enter, and searches the text otherwise", () => {
    const onPick = vi.fn();
    const onSearch = vi.fn();
    render(<Harness onPick={onPick} onSearch={onSearch} />);

    fireEvent.change(field(), { target: { value: "univ " } });
    fireEvent.submit(field().closest("form") as HTMLFormElement);
    fireEvent.change(field(), { target: { value: "univ" } });
    fireEvent.keyDown(field(), { key: "ArrowDown" });
    fireEvent.keyDown(field(), { key: "ArrowDown" });
    const activeWasSecond =
      field().getAttribute("aria-activedescendant") ===
      within(list()).getAllByRole("option")[1]?.id;
    fireEvent.keyDown(field(), { key: "Enter" });

    expect({
      searched: onSearch.mock.calls,
      picked: onPick.mock.calls.map(([suggestion]) => suggestion.id),
      activeWasSecond,
    }).toEqual({ searched: [["univ"]], picked: ["s1"], activeWasSecond: true });
  });

  it("closes the list on Escape and empties the field with Hapus pencarian", () => {
    render(<Harness />);
    fireEvent.change(field(), { target: { value: "univ" } });

    fireEvent.keyDown(field(), { key: "Escape" });
    const hiddenAfterEscape = list().hidden;
    fireEvent.click(screen.getByRole("button", { name: "Hapus pencarian" }));

    expect({ hiddenAfterEscape, value: (field() as HTMLInputElement).value }).toEqual({
      hiddenAfterEscape: true,
      value: "",
    });
  });
});

describe("SearchSuggest in English", () => {
  it("names its clear and search buttons and says nothing matches", () => {
    render(
      <LanguageProvider language="en">
        <SearchSuggest
          label="Search institutions"
          value="un"
          onValueChange={() => {}}
          suggestions={[]}
          onSearch={() => {}}
          onPick={() => {}}
          onClear={() => {}}
        />
      </LanguageProvider>,
    );
    fireEvent.focus(screen.getByRole("combobox", { name: "Search institutions" }));

    expect(screen.getByRole("button", { name: "Clear search" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Search" })).toBeTruthy();
    expect(screen.getByText("No matches.")).toBeTruthy();
  });
});
