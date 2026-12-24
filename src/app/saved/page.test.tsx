// @vitest-environment node

import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { formatWib } from "@/lib/dates/date-format";

const {
  mockRequireSelfServicePage,
  mockListSavedCompetitions,
  mockListSavedCompetitionNames,
  mockRedirect,
  mockResolveInstitutionMediaUrl,
} = vi.hoisted(() => ({
  mockRequireSelfServicePage: vi.fn(),
  mockListSavedCompetitions: vi.fn(),
  mockListSavedCompetitionNames: vi.fn(),
  mockRedirect: vi.fn(),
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
  useRouter: () => ({ push: vi.fn() }),
  redirect: mockRedirect,
}));
vi.mock("@/server/auth/page-guard", () => ({
  requireSelfServicePage: mockRequireSelfServicePage,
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
