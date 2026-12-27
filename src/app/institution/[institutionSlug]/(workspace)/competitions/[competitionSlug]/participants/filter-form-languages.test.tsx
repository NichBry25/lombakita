// @vitest-environment jsdom

import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { LanguageProvider } from "@/components/language/language-context";
import { ParticipantsFilterForm } from "./filter-form";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));

const showForm = () =>
  render(
    <LanguageProvider language="en">
      <ParticipantsFilterForm
        path="/institution/i/competitions/c/participants"
        cabang={null}
        status="all"
        type="all"
        q=""
        payment="all"
        documents="all"
        reviewStatus="all"
        rows=""
        cabangIsPaid
        offersJudgingFilters
      />
    </LanguageProvider>,
  );

const optionsOf = (filterName: string): string[] => {
  const trigger = screen.getByRole("button", { name: new RegExp(`^${filterName}`) });
  fireEvent.click(trigger);
  const list = screen.getByRole("listbox");
  const names = within(list)
    .getAllByRole("option")
    .map((option) => option.textContent ?? "");
  fireEvent.click(trigger);
  return names;
};

describe("the participant filters in English", () => {
  it("names the search box and its button", () => {
    showForm();

    const search = screen.getByRole("searchbox", { name: "Search participants" });
    expect(search.getAttribute("placeholder")).toBe("Search participant or team name…");
    expect(screen.getByRole("button", { name: "Search" })).toBeTruthy();
  });

  it.each([
    ["Status", ["All", "Confirmed", "Canceled"]],
    ["Type", ["All", "Individual", "Team"]],
    ["Payment", ["All", "Paid", "Not paid"]],
    ["Documents", ["All", "Missing documents"]],
    ["Notes", ["All", "Waiting for review", "Under review", "Shortlisted", "Rejected"]],
  ])("names the choices of the %s filter", (filterName, choices) => {
    showForm();

    expect(optionsOf(filterName)).toEqual(choices);
  });
});
