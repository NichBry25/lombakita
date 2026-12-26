// @vitest-environment jsdom
//
// The branches of a repost, on an English page.

import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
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
});
