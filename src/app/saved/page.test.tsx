// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { drizzle } from "drizzle-orm/pg-proxy";
import type { Database } from "@/server/db/client";
import { formatWib } from "@/lib/dates/date-format";

const {
  mockRequireSelfServicePage,
  mockListSavedCompetitions,
  mockListSavedCompetitionNames,
  mockRedirect,
  mockRouterPush,
  mockResolveInstitutionMediaUrl,
} = vi.hoisted(() => ({
  mockRequireSelfServicePage: vi.fn(),
  mockListSavedCompetitions: vi.fn(),
  mockListSavedCompetitionNames: vi.fn(),
  mockRedirect: vi.fn(),
  mockRouterPush: vi.fn(),
  mockResolveInstitutionMediaUrl: vi.fn(),
}));

// Render a real <a> so renderToStaticMarkup does not need a router context.
vi.mock("next/link", () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const React = require("react");
  return {
    default: ({ children, href, ...rest }: { children: unknown; href: string }) =>
      React.createElement("a", { href, ...rest }, children),
    useLinkStatus: () => ({ pending: false }),
  };
});
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: mockRouterPush }),
  redirect: mockRedirect,
}));
vi.mock("@/server/auth/page-guard", () => ({
  requireSelfServicePage: mockRequireSelfServicePage,
}));
// This file draws the page in a browser environment. One test reads through the real saved
// service, whose modules refuse to load beside a window.
vi.mock("@/server/runtime/assert-server-only", () => ({
  assertServerOnly: () => {},
}));
vi.mock("@/server/saved-competitions/saved-competition-service", () => ({
  listSavedCompetitions: mockListSavedCompetitions,
  listSavedCompetitionNames: mockListSavedCompetitionNames,
  SAVED_PAGE_SIZE: 20,
}));
vi.mock("@/server/institution-workspace/institution-media-urls", () => ({
  resolveInstitutionMediaUrl: mockResolveInstitutionMediaUrl,
}));
vi.mock("./saved-controls", () => ({
  SavedControls: () => null,
}));

import SavedCompetitionsPage from "./page";
import { LanguageProvider } from "@/components/language/language-context";
import { readRequestLanguage } from "@/server/language/request-language";

const DAY_MS = 24 * 60 * 60 * 1000;

const savedItemOf = (registrationEndAt: Date | null) => ({
  competitionId: "comp_1",
  slug: "lomba-uji",
  title: "Lomba Uji",
  institutionSlug: "acme",
  institutionName: "Acme",
  topics: [],
  mode: "individual",
  registrationEndAt,
  savedAt: new Date("2026-11-01T00:00:00.000Z"),
  savedStatus: "available",
  institutionLogoR2Key: null,
});

const renderSavedPageWith = async (registrationEndAt: Date | null): Promise<string> => {
  mockRequireSelfServicePage.mockResolvedValue({ user: { id: "user_1" } });
  mockListSavedCompetitions.mockResolvedValue({
    data: [savedItemOf(registrationEndAt)],
    meta: { total: 1, page: 1, limit: 20, totalPages: 1 },
  });
  mockListSavedCompetitionNames.mockResolvedValue({ titles: ["Lomba Uji"], organizers: ["Acme"] });
  const page = await SavedCompetitionsPage({ searchParams: Promise.resolve({}) });
  return renderToStaticMarkup(page);
};

describe("the saved list page", () => {
  afterEach(() => vi.clearAllMocks());

  it("shows the close date in the short format of the dashboard", async () => {
    const closesAt = new Date(Date.now() + 5 * DAY_MS);

    const html = await renderSavedPageWith(closesAt);

    expect(html).toContain(formatWib(closesAt, "shortDate"));
    expect(html).not.toContain(formatWib(closesAt, "longDate"));
  });

  it("shows each competition as the shared saved card, with its logo and its days left", async () => {
    mockResolveInstitutionMediaUrl.mockResolvedValue("https://logo.test/acme.png");
    mockRequireSelfServicePage.mockResolvedValue({ user: { id: "user_1" } });
    mockListSavedCompetitions.mockResolvedValue({
      data: [
        {
          ...savedItemOf(new Date(Date.now() + 5 * DAY_MS)),
          institutionLogoR2Key: "logos/acme.png",
        },
      ],
      meta: { total: 1, page: 1, limit: 20, totalPages: 1 },
    });
    mockListSavedCompetitionNames.mockResolvedValue({ titles: ["Lomba Uji"], organizers: [] });

    const html = renderToStaticMarkup(
      await SavedCompetitionsPage({ searchParams: Promise.resolve({}) }),
    );

    expect(mockResolveInstitutionMediaUrl).toHaveBeenCalledWith("logos/acme.png");
    expect(html).toContain('class="ui-card saved-card saved-card-link"');
    expect(html).toContain('src="https://logo.test/acme.png"');
    expect(html).toContain('<span class="saved-card-title">Lomba Uji</span>');
    expect(html).toContain("saved-card-countdown");
    expect(html).not.toContain("saved-card-icon");
  });

  it("marks a passed registration close with the closed badge", async () => {
    const html = await renderSavedPageWith(new Date(Date.now() - DAY_MS));

    expect(html).toContain('data-status="closed"');
    expect(html).toContain("Pendaftaran ditutup");
  });

  it("shows no closed badge while registration is still open", async () => {
    const html = await renderSavedPageWith(new Date(Date.now() + DAY_MS));

    expect(html).not.toContain("Pendaftaran ditutup");
  });

  it("shows no closed badge for a lomba with no close date", async () => {
    const html = await renderSavedPageWith(null);

    expect(html).not.toContain("Pendaftaran ditutup");
    expect(html).toContain("Tanpa tenggat aktif");
    expect(html).not.toContain("Batas pendaftaran");
  });

  it("offers Bersihkan filter on a search with no result, back to the list without the search and the status", async () => {
    mockRequireSelfServicePage.mockResolvedValue({ user: { id: "user_1" } });
    mockListSavedCompetitions.mockResolvedValue({
      data: [],
      meta: { total: 0, page: 1, limit: 10, totalPages: 0 },
    });
    mockListSavedCompetitionNames.mockResolvedValue({ titles: ["Lomba Uji"], organizers: [] });
    const page = await SavedCompetitionsPage({
      searchParams: Promise.resolve({ q: "tidak ada", status: "open", baris: "10" }),
    });

    const html = renderToStaticMarkup(page);

    expect(html).toMatch(/<a href="\/saved\?baris=10"[^>]*><span>Bersihkan filter<\/span><\/a>/);
  });

  describe("paging", () => {
    const renderPagedSavedPage = async (
      searchParams: Record<string, string>,
      meta: { total: number; page: number; limit: number; totalPages: number },
    ): Promise<string> => {
      mockRequireSelfServicePage.mockResolvedValue({ user: { id: "user_1" } });
      mockListSavedCompetitions.mockResolvedValue({
        data: meta.total === 0 ? [] : [savedItemOf(null)],
        meta,
      });
      mockListSavedCompetitionNames.mockResolvedValue({ titles: ["Lomba Uji"], organizers: [] });
      const page = await SavedCompetitionsPage({ searchParams: Promise.resolve(searchParams) });
      return renderToStaticMarkup(page);
    };

    it("shows the range pill, the arrows and the rows choice, and the next page keeps the rows", async () => {
      const html = await renderPagedSavedPage(
        { q: "uji", baris: "10" },
        { total: 25, page: 1, limit: 10, totalPages: 3 },
      );

      expect(html).toContain("1–1 dari 25");
      expect(html).toContain("Halaman 1 dari 3");
      expect(html).toContain("10 baris");
      expect(html).toContain('href="/saved?q=uji&amp;baris=10&amp;page=2"');
    });

    it("reads the rows the address names, and 20 for a number that is not one of the four choices", async () => {
      await renderPagedSavedPage({ baris: "5" }, { total: 25, page: 1, limit: 5, totalPages: 5 });
      await renderPagedSavedPage(
        { baris: "100000" },
        { total: 25, page: 1, limit: 20, totalPages: 2 },
      );

      expect(mockListSavedCompetitions.mock.calls.map((call) => call[1].limit)).toEqual([5, 20]);
    });

    it("shows no paging when the list has no rows", async () => {
      const html = await renderPagedSavedPage({}, { total: 0, page: 1, limit: 20, totalPages: 0 });

      expect(html).not.toContain("Baris per halaman");
    });

    it("sends a page past the end to the last page with the filters and the rows kept", async () => {
      await renderPagedSavedPage(
        { q: "uji", baris: "5", page: "9" },
        { total: 12, page: 9, limit: 5, totalPages: 3 },
      );

      expect(mockRedirect).toHaveBeenCalledWith("/saved?q=uji&baris=5&page=3");
    });

    it("does not redirect the last page, nor an empty list", async () => {
      await renderPagedSavedPage(
        { baris: "5", page: "3" },
        { total: 12, page: 3, limit: 5, totalPages: 3 },
      );
      await renderPagedSavedPage({ page: "4" }, { total: 0, page: 4, limit: 20, totalPages: 0 });

      expect(mockRedirect).not.toHaveBeenCalled();
    });

    it("opens page 1 for a page number of twenty digits", async () => {
      await renderPagedSavedPage(
        { page: "12345678901234567890" },
        { total: 25, page: 1, limit: 20, totalPages: 2 },
      );

      expect(mockListSavedCompetitions.mock.calls[0]?.[1].page).toBe(1);
    });
  });
});

describe("the saved list in English", () => {
  afterEach(() => vi.clearAllMocks());

  const renderInEnglish = async (
    data: unknown[],
    searchParams: Record<string, string> = {},
    total = data.length,
  ): Promise<string> => {
    mockRequireSelfServicePage.mockResolvedValue({ user: { id: "user_1" } });
    mockListSavedCompetitions.mockResolvedValue({
      data,
      meta: { total, page: 1, limit: 20, totalPages: Math.ceil(total / 20) },
    });
    mockListSavedCompetitionNames.mockResolvedValue({ titles: ["Lomba Uji"], organizers: [] });
    vi.mocked(readRequestLanguage).mockResolvedValueOnce("en");
    const page = await SavedCompetitionsPage({ searchParams: Promise.resolve(searchParams) });
    return renderToStaticMarkup(<LanguageProvider language="en">{page}</LanguageProvider>);
  };

  it("names the page and hands the language to each card", async () => {
    const html = await renderInEnglish([savedItemOf(new Date(Date.now() + 5 * DAY_MS))]);

    expect(html).toContain("Saved competitions");
    expect(html).toContain('href="/en/competitions/acme/lomba-uji"');
    expect(html).toContain("Closes <time");
  });

  it("names the paging of a list of two pages", async () => {
    const html = await renderInEnglish([savedItemOf(null)], {}, 25);

    expect(html).toContain('aria-label="Saved competition pages"');
  });

  it("sends an empty list to the English competition list", async () => {
    const html = await renderInEnglish([]);

    expect(html).toContain("No saved competitions yet");
    expect(html).toContain("Use the save button on a competition page to fill this list.");
    expect(html).toMatch(
      /<a href="\/en\/competitions"[^>]*><span>Explore competitions<\/span><\/a>/,
    );
  });

  it("offers Clear filters on a search with no result", async () => {
    const html = await renderInEnglish([], { q: "none" });

    expect(html).toContain("No competitions match");
    expect(html).toContain("Try another keyword or choose another status.");
    expect(html).toMatch(/<a href="\/saved"[^>]*><span>Clear filters<\/span><\/a>/);
  });

  it.each([
    [1, "1 competition matches"],
    [2, "2 competitions match"],
  ])("counts %i matches above the list", async (matchCount, matchLine) => {
    const { SavedControls } =
      await vi.importActual<typeof import("./saved-controls")>("./saved-controls");

    const html = renderToStaticMarkup(
      <LanguageProvider language="en">
        <SavedControls
          filters={{ q: "uji", status: "open", pageSize: 20, defaultPageSize: 20 }}
          names={{ titles: ["Lomba Uji"], organizers: [] }}
          matchCount={matchCount}
        />
      </LanguageProvider>,
    );

    expect(html).toContain(matchLine);
    expect(html).toContain("Show all");
    expect(html).toContain("Competition title or organizer");
    expect(html).toContain(">Open<");
  });

  it("tags each suggestion of the search field in English", async () => {
    const { SavedControls } =
      await vi.importActual<typeof import("./saved-controls")>("./saved-controls");
    const suggestionOf = (kind: string, label: string): string =>
      `<span class="search-suggest-kind">${kind}</span><span class="search-suggest-text">` +
      `<span class="search-suggest-label">${label}</span>`;

    const html = renderToStaticMarkup(
      <LanguageProvider language="en">
        <SavedControls
          filters={{ q: "uji", status: "", pageSize: 20, defaultPageSize: 20 }}
          names={{ titles: ["Lomba Uji"], organizers: ["Lembaga Uji"] }}
          matchCount={1}
        />
      </LanguageProvider>,
    );

    expect(html).toContain(suggestionOf("Competition", "Lomba Uji"));
    expect(html).toContain(suggestionOf("Organizer", "Lembaga Uji"));
  });
});

describe("the status choices of the saved list in each language", () => {
  it.each([
    ["id", "", "Semua"],
    ["id", "open", "Dibuka"],
    ["id", "closing", "Segera ditutup"],
    ["id", "closed", "Ditutup"],
    ["en", "", "All"],
    ["en", "open", "Open"],
    ["en", "closing", "Closing soon"],
    ["en", "closed", "Closed"],
  ] as const)("in %s names the status %j", async (language, status, label) => {
    const { SavedControls } =
      await vi.importActual<typeof import("./saved-controls")>("./saved-controls");

    const html = renderToStaticMarkup(
      <LanguageProvider language={language}>
        <SavedControls
          filters={{ q: "", status, pageSize: 20, defaultPageSize: 20 }}
          names={{ titles: [], organizers: [] }}
          matchCount={0}
        />
      </LanguageProvider>,
    );

    expect(html).toContain(`>${label}<`);
  });
});

describe("a deleted institution among the organizers of the saved list", () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  const showSearchField = async (language: "id" | "en"): Promise<HTMLInputElement> => {
    const { SavedControls } =
      await vi.importActual<typeof import("./saved-controls")>("./saved-controls");
    render(
      <LanguageProvider language={language}>
        <SavedControls
          filters={{ q: "Institusi dihapus", status: "", pageSize: 20, defaultPageSize: 20 }}
          names={{ titles: [], organizers: ["Institusi dihapus"] }}
          matchCount={1}
        />
      </LanguageProvider>,
    );
    const searchForm = screen.getByRole("search");
    return within(searchForm).getByRole("combobox") as HTMLInputElement;
  };

  it.each([
    ["id", "Institusi dihapus"],
    ["en", "Deleted institution"],
  ] as const)("fills the search field by the shown name in %s", async (language, shownName) => {
    const field = await showSearchField(language);

    expect(field.value).toBe(shownName);
  });

  it.each([
    ["id", "Institusi dihapus"],
    ["en", "Deleted institution"],
  ] as const)(
    "is suggested by the shown name and searched by the stored one in %s",
    async (language, shownName) => {
      const field = await showSearchField(language);

      fireEvent.change(field, { target: { value: shownName.slice(0, 6) } });
      const option = screen.getByRole("option", { name: new RegExp(shownName) });
      expect(option.querySelector(".search-suggest-label")?.textContent).toBe(shownName);
      fireEvent.click(option);

      expect(mockRouterPush).toHaveBeenCalledWith("/saved?q=Institusi+dihapus");
    },
  );

  it.each(["id", "en"] as const)(
    "searches the filled field by the stored name in %s",
    async (language) => {
      await showSearchField(language);

      fireEvent.submit(screen.getByRole("search"));

      expect(mockRouterPush).toHaveBeenCalledWith("/saved?q=Institusi+dihapus");
    },
  );

  it.each(["id", "en"] as const)("searches any other text as typed in %s", async (language) => {
    const field = await showSearchField(language);
    fireEvent.change(field, { target: { value: "Lembaga Uji" } });

    fireEvent.submit(screen.getByRole("search"));

    expect(mockRouterPush).toHaveBeenCalledWith("/saved?q=Lembaga+Uji");
  });
});

describe("the search text the saved page sends to the database", () => {
  afterEach(() => vi.clearAllMocks());

  // The page reads through the real service, on a database that records what it is sent.
  const valuesSentFor = async (q: string): Promise<unknown[]> => {
    const actual = await vi.importActual<
      typeof import("@/server/saved-competitions/saved-competition-service")
    >("@/server/saved-competitions/saved-competition-service");
    const sent: unknown[] = [];
    const recordingDb = drizzle(async (_query, params) => {
      sent.push(...params);
      return { rows: [] };
    }) as unknown as Database;
    mockRequireSelfServicePage.mockResolvedValue({ user: { id: "user_1" } });
    mockListSavedCompetitions.mockImplementation((userId, opts) =>
      actual.listSavedCompetitions(userId, opts, recordingDb),
    );
    mockListSavedCompetitionNames.mockResolvedValue({ titles: ["Lomba Uji"], organizers: [] });
    renderToStaticMarkup(await SavedCompetitionsPage({ searchParams: Promise.resolve({ q }) }));
    return sent;
  };

  it("carries a NUL of the address as a space", async () => {
    const sent = await valuesSentFor("kopi\u0000susu");

    expect(sent).toContain("%kopi susu%");
  });

  it("is cut to 100 characters", async () => {
    const sent = await valuesSentFor("k".repeat(150));

    expect(sent).toContain(`%${"k".repeat(100)}%`);
  });

  it("is limited to 100 characters in the search field", async () => {
    const { SavedControls } =
      await vi.importActual<typeof import("./saved-controls")>("./saved-controls");

    const html = renderToStaticMarkup(
      <LanguageProvider language="id">
        <SavedControls
          filters={{ q: "", status: "", pageSize: 20, defaultPageSize: 20 }}
          names={{ titles: [], organizers: [] }}
          matchCount={0}
        />
      </LanguageProvider>,
    );

    expect(html).toContain('maxLength="100"');
  });
});
