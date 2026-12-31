// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import { LanguageProvider } from "@/components/language/language-context";
import type { AppLanguage } from "@/lib/language/app-languages";
import type { StillFrozenCompetition } from "@/server/competitions/competition-report-service";
import AdminModerationPage from "./page";

const mocks = vi.hoisted(() => ({
  guard: vi.fn(),
  staffSession: vi.fn(),
  language: vi.fn(),
  listStillFrozen: vi.fn(),
}));

vi.mock("@/server/auth/page-guard", () => ({ requireRolePage: mocks.guard }));
vi.mock("@/server/auth/session", () => ({ requireSessionRole: mocks.staffSession }));
vi.mock("@/server/language/request-language", () => ({ readRequestLanguage: mocks.language }));
vi.mock("@/server/competitions/competition-report-service", () => ({
  listStillFrozenCompetitions: mocks.listStillFrozen,
}));
vi.mock("./moderation-console", () => ({ ModerationConsole: () => <div>Console stub</div> }));

const ESSAY: StillFrozenCompetition = {
  competitionId: "comp_1",
  title: "Lomba Esai Nasional",
  institutionSlug: "komunitas-pena",
  institutionDisplayName: "Komunitas Pena",
  frozenAt: new Date("2027-05-05T03:00:00.000Z"),
};

const DEBATE: StillFrozenCompetition = {
  competitionId: "comp_2",
  title: "Lomba Debat Kampus",
  institutionSlug: "universitas-contoh",
  institutionDisplayName: "Universitas Contoh",
  frozenAt: new Date("2027-05-06T03:00:00.000Z"),
};

const WORDS = {
  id: {
    heading: "Lomba yang masih beku",
    sentence:
      "Institusinya sudah dipulihkan, tetapi lomba ini tetap beku sampai staf membukanya satu per satu.",
    essayDate: "Dibekukan 5 Mei 2027",
    debateDate: "Dibekukan 6 Mei 2027",
  },
  en: {
    heading: "Competitions still frozen",
    sentence:
      "Their institution is restored, but these competitions stay frozen until staff lift each one.",
    essayDate: "Frozen 5 May 2027",
    debateDate: "Frozen 6 May 2027",
  },
} as const;

const renderPage = async (language: AppLanguage, competitions: StillFrozenCompetition[]) => {
  mocks.language.mockResolvedValue(language);
  mocks.listStillFrozen.mockResolvedValue(competitions);
  const page = await AdminModerationPage({});
  return render(<LanguageProvider language={language}>{page}</LanguageProvider>);
};

const rowsOf = (section: HTMLElement) =>
  within(section)
    .getAllByRole("listitem")
    .map((row) => {
      const link = within(row).getByRole("link");
      return {
        title: link.textContent,
        href: link.getAttribute("href"),
        lines: Array.from(row.querySelectorAll(".record-meta")).map((line) => line.textContent),
      };
    });

beforeEach(() => {
  mocks.staffSession.mockResolvedValue({ user: { id: "ops_1" } });
});
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

describe.each(["id", "en"] as const)("the moderation page in %s", (language) => {
  const words = WORDS[language];

  it("has no section of frozen competitions without an entry", async () => {
    await renderPage(language, []);

    expect(screen.queryByRole("heading", { level: 2 })).toBeNull();
    expect(screen.queryByRole("list")).toBeNull();
    expect(screen.getByText("Console stub")).toBeTruthy();
  });

  it("shows one entry between the header and the search card", async () => {
    await renderPage(language, [ESSAY]);

    const section = screen.getByRole("region", { name: words.heading });
    expect(within(section).getByText(words.sentence)).toBeTruthy();
    expect(rowsOf(section)).toEqual([
      {
        title: "Lomba Esai Nasional",
        href: "/admin/host-checks/laporan/dibekukan?institusi=komunitas-pena",
        lines: ["Komunitas Pena", words.essayDate],
      },
    ]);
    const header = screen.getByRole("heading", { level: 1 }).closest("header");
    expect(section.previousElementSibling).toBe(header);
    expect(section.nextElementSibling).toBe(screen.getByText("Console stub"));
  });

  it("links each entry to the frozen list of its own institution", async () => {
    await renderPage(language, [ESSAY, DEBATE]);

    expect(rowsOf(screen.getByRole("region", { name: words.heading }))).toEqual([
      {
        title: "Lomba Esai Nasional",
        href: "/admin/host-checks/laporan/dibekukan?institusi=komunitas-pena",
        lines: ["Komunitas Pena", words.essayDate],
      },
      {
        title: "Lomba Debat Kampus",
        href: "/admin/host-checks/laporan/dibekukan?institusi=universitas-contoh",
        lines: ["Universitas Contoh", words.debateDate],
      },
    ]);
  });
});

describe("the read of the moderation page", () => {
  it("reads the list as the signed-in staff account", async () => {
    await renderPage("id", []);

    expect(mocks.guard).toHaveBeenCalledWith("platform_ops", {
      callbackPath: "/admin/moderation",
    });
    expect(mocks.listStillFrozen).toHaveBeenCalledExactlyOnceWith("ops_1");
  });
});
