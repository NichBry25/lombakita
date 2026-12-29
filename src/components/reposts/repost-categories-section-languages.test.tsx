// @vitest-environment jsdom
//
// The branches of a repost, on an English page.

import { describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { LanguageProvider } from "@/components/language/language-context";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import { RepostCategoriesSection } from "./repost-categories-section";
import { emptyRepostCabang, type RepostCabangValues } from "./repost-form-values";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn() }),
  usePathname: () => "/repost/baru",
  useSearchParams: () => new URLSearchParams(),
}));

const PASSED = "2020-01-01";

const renderSection = (categories: RepostCabangValues[], isPublished = false) =>
  render(
    <LanguageProvider language="en">
      <UIPrimitivesProvider>
        <RepostCategoriesSection
          categories={categories}
          errors={{}}
          checkNotes={{}}
          today="2027-01-01"
          lombaTitle=""
          isPublished={isPublished}
          onStructureChange={vi.fn()}
          onCategoryChange={vi.fn()}
        />
      </UIPrimitivesProvider>
    </LanguageProvider>,
  );

const twoBranches = () => [emptyRepostCabang("Satu"), emptyRepostCabang("Dua")];

describe("the branches of a repost in English", () => {
  it("names the schedule of the only branch and warns about a close that has passed", () => {
    renderSection([{ ...emptyRepostCabang(), registrationEndDate: PASSED }]);

    expect(screen.getByText("Schedule")).toBeTruthy();
    expect(screen.getByLabelText("Closing time")).toBeTruthy();
    expect(screen.getByRole("combobox", { name: /^Individual or team/ })).toBeTruthy();
    expect(
      screen.getByText(
        "The registration closing date has passed. Check whether this post still applies.",
      ),
    ).toBeTruthy();
  });

  it("names the schedule, the moves and the limit of several branches", () => {
    const [first, second] = twoBranches();
    renderSection([{ ...first!, registrationEndDate: PASSED }, second!]);

    expect(screen.getAllByText("Branch schedule").length).toBeGreaterThan(0);
    expect(screen.getByRole("button", { name: "Move branch left" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Move branch right" })).toBeTruthy();
    expect(document.body.textContent).toContain(
      "One branch for each competition that the post names, up to 20.",
    );
    expect(
      screen.getByText(
        "The closing date of this branch has passed. Check whether this post still applies.",
      ),
    ).toBeTruthy();
  });

  it.each([
    ["a draft", false, "Everything filled in for this branch is deleted as well."],
    ["a live repost", true, "This branch disappears from the public page after you press Save."],
  ])("asks before it removes a branch of %s", (_state, isPublished, body) => {
    renderSection(twoBranches(), isPublished);

    fireEvent.click(screen.getByRole("button", { name: "Delete branch 1" }));

    const popUp = within(screen.getByRole("alertdialog"));
    expect(popUp.getByText("Delete branch 1?")).toBeTruthy();
    expect(popUp.getByText(body)).toBeTruthy();
    expect(popUp.getByRole("button", { name: "Go back" })).toBeTruthy();
    expect(popUp.getByRole("button", { name: "Delete branch" })).toBeTruthy();
  });

  it("names the rows of a branch in order", () => {
    renderSection([emptyRepostCabang()]);

    const rowTitles = [...document.querySelectorAll(".cabang-row-title")].map((title) =>
      title.textContent?.replace(/ \*.*$/, ""),
    );
    expect(rowTitles).toEqual([
      "Registration link",
      "Registration steps and terms",
      "Schedule",
      "Place",
      "Participants",
      "Registration fee",
      "Topics",
      "Prizes",
      "Branch description",
    ]);
  });

  it("names every date, the two times and their hint", () => {
    renderSection([emptyRepostCabang()]);

    for (const label of [
      "Registration opens",
      /^Registration closes/,
      "Submission deadline",
      "Event start",
      "Event end",
      "Results announcement",
    ]) {
      expect(screen.getByLabelText(label).getAttribute("type")).toBe("date");
    }
    for (const label of ["Closing time", "Submission time"]) {
      expect(screen.getByLabelText(label).getAttribute("type")).toBe("time");
    }
    expect(screen.getByText("Date")).toBeTruthy();
    expect(screen.getByText("Time")).toBeTruthy();
    expect(document.body.textContent?.replace(/\u00a0/g, " ")).toContain(
      "Leave this empty if only a date is stated. The time is then 23:59 WIB.",
    );
  });

  it("names the places and the city", () => {
    renderSection([{ ...emptyRepostCabang(), location: "offline" }]);

    expect(screen.getByLabelText(/^City/)).toBeTruthy();
    fireEvent.click(screen.getByRole("combobox", { name: /^Location/ }));
    const places = screen.getAllByRole("option").map((option) => option.textContent);
    expect(places).toEqual(["Online", "Offline", "Hybrid"]);

    cleanup();
    renderSection([{ ...emptyRepostCabang(), location: "online" }]);

    expect(screen.queryByLabelText(/^City/)).toBeNull();
  });

  it("says what a branch needs and what empty topics become", () => {
    renderSection([emptyRepostCabang()]);

    expect(
      screen.getByText(
        "Before it goes live, each branch needs a registration link or registration steps and terms.",
      ),
    ).toBeTruthy();
    expect(
      screen.getByText("Topics are still empty and will be saved as Not stated."),
    ).toBeTruthy();
    expect(
      screen.getByText(
        'Write the conditions before registering and any other way to register. Example: follow the organizer\'s account, then comment "Ikut" on this post.',
      ),
    ).toBeTruthy();
    const instructions = screen.getByLabelText("Registration steps and terms");
    expect(instructions.getAttribute("maxlength")).toBe("1000");
  });

  it("names the prize rows and their limit", () => {
    const rowsOf = (count: number) =>
      Array.from({ length: count }, () => ({ title: "", description: "" }));
    renderSection([{ ...emptyRepostCabang(), prizes: rowsOf(2) }]);

    expect(screen.getByLabelText(/^Prize name 2/)).toBeTruthy();
    expect(screen.getByLabelText(/^Prize 2/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Add prize" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Delete prize 2" })).toBeTruthy();

    cleanup();
    renderSection([{ ...emptyRepostCabang(), prizes: rowsOf(10) }]);

    const addButton = screen.getByRole("button", { name: "Add prize" }) as HTMLButtonElement;
    expect(screen.getByText("10/10")).toBeTruthy();
    expect(addButton.disabled).toBe(true);
    expect(addButton.getAttribute("data-tooltip")).toBe("Up to 10 prize rows");
  });
});
