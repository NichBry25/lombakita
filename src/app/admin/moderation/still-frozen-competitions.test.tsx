// @vitest-environment jsdom

import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import { LanguageProvider } from "@/components/language/language-context";
import type { AppLanguage } from "@/lib/language/app-languages";
import type { StillFrozenCompetition } from "@/server/competitions/competition-report-service";
import { StillFrozenCompetitions } from "./still-frozen-competitions";

afterEach(cleanup);

const competitionFixture = (
  overrides: Partial<StillFrozenCompetition> = {},
): StillFrozenCompetition => ({
  competitionId: "comp_1",
  title: "Lomba Esai Nasional",
  institutionSlug: "komunitas-pena",
  institutionDisplayName: "Komunitas Pena",
  frozenAt: new Date("2027-05-05T03:00:00.000Z"),
  ...overrides,
});

const renderList = (language: AppLanguage, competitions: StillFrozenCompetition[]) =>
  render(
    <LanguageProvider language={language}>
      <StillFrozenCompetitions competitions={competitions} language={language} />
    </LanguageProvider>,
  );

describe("the list of competitions still frozen", () => {
  it.each(["id", "en"] as const)("shows nothing without an entry, %s page", (language) => {
    const { container } = renderList(language, []);

    expect(container.innerHTML).toBe("");
  });

  it.each([
    ["id", "Dibekukan 5 Mei 2027", "Institusi dihapus"],
    ["en", "Frozen 5 May 2027", "Deleted institution"],
  ] as const)(
    "writes the date and the name of a deleted institution in the language of the %s page",
    (language, frozenLine, institutionName) => {
      renderList(language, [competitionFixture({ institutionDisplayName: "Institusi dihapus" })]);

      const row = within(screen.getByRole("listitem"));
      expect(row.getByText(institutionName)).toBeTruthy();
      expect(row.getByText((_, element) => element?.textContent === frozenLine)).toBeTruthy();
    },
  );
});
