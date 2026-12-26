// @vitest-environment node

import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { LanguageProvider } from "@/components/language/language-context";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import type { AppLanguage } from "@/lib/language/app-languages";
import { readRequestLanguage } from "@/server/language/request-language";

const { mockListPublicCompetitions, mockRedirect, mockFilterBarListing, mockSearchFormListing } =
  vi.hoisted(() => ({
    mockListPublicCompetitions: vi.fn(),
    mockRedirect: vi.fn((href: string) => {
      throw new Error(`redirected to ${href}`);
    }),
    mockFilterBarListing: vi.fn(),
    mockSearchFormListing: vi.fn(),
  }));

// The two controls are drawn for real. Each only notes the listing it was handed.
vi.mock("./competition-filter-bar", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./competition-filter-bar")>();
  return {
    CompetitionFilterBar: (props: Parameters<typeof actual.CompetitionFilterBar>[0]) => {
      mockFilterBarListing(props.listing);
      return <actual.CompetitionFilterBar {...props} />;
    },
  };
});
vi.mock("./competition-search-form", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./competition-search-form")>();
  return {
    CompetitionSearchForm: (props: Parameters<typeof actual.CompetitionSearchForm>[0]) => {
      mockSearchFormListing(props.listing);
      return <actual.CompetitionSearchForm {...props} />;
    },
  };
});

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
vi.mock("@/server/competitions/competition-public-service", () => ({
  listPublicCompetitions: mockListPublicCompetitions,
  PUBLIC_LISTING_PAGE_SIZE: 20,
}));
vi.mock("./remember-listing-address", () => ({
  RememberListingAddress: ({ href }: { href: string }) => <i data-remembered={href} />,
}));

import PublicCompetitionsPage, { generateMetadata } from "./page";

const competitionItemOf = () => ({
  id: "comp_1",
  slug: "lomba-uji",
  title: "Lomba Uji",
  institutionSlug: "acme",
  institutionName: "Acme",
  institutionVerified: false,
  institutionLogoUrl: null,
  topics: [],
  mode: "individual",
  status: "published",
  registrationEndAt: null,
});

const renderPage = async () => {
  mockListPublicCompetitions.mockResolvedValue({
    data: [],
    meta: { total: 0, page: 1, totalPages: 1 },
  });
  const page = await PublicCompetitionsPage({ searchParams: Promise.resolve({}) });
  return renderToStaticMarkup(<UIPrimitivesProvider>{page}</UIPrimitivesProvider>);
};

describe("the competition list page", () => {
  afterEach(() => vi.clearAllMocks());

  it("shows one visible h1, Lomba, inside the listing hero band", async () => {
    const html = await renderPage();

    const heroAt = html.indexOf('<section class="brand-band listing-hero">');
    const headingAt = html.indexOf('<h1 class="display-title">Lomba</h1>');
    const searchAt = html.indexOf("listing-search");

    expect(html.split('<h1 class="display-title">Lomba</h1>').length - 1).toBe(1);
    expect(html).not.toContain('<h1 class="sr-only"');
    expect(html.split("<h1").length - 1).toBe(1);
    expect(heroAt).toBeGreaterThan(-1);
    expect(headingAt).toBeGreaterThan(heroAt);
    expect(searchAt).toBeGreaterThan(headingAt);
    expect(html).not.toContain("Temukan lomba yang layak Anda kejar");
    expect(html).not.toContain("Cari berdasarkan judul, lalu saring arena");
  });

  it("offers a Tambah lomba link to the add competition page in the listing hero", async () => {
    const html = await renderPage();

    const heroEnd = html.indexOf("</section>");
    const hero = html.slice(0, heroEnd);
    const anchors = hero.match(/<a\b[^>]*>[\s\S]*?<\/a>/g) ?? [];
    const addLink = anchors.find((anchor) => anchor.includes("Tambah lomba"));
    expect(addLink).toContain('href="/tambah-lomba"');
    expect(hero.indexOf("listing-search")).toBeLessThan(hero.indexOf("Tambah lomba"));
  });

  it("puts the result count on its own line above the filter row", async () => {
    const html = await renderPage();

    const countAt = html.indexOf("0 lomba ditemukan");
    const rowAt = html.indexOf("filter-toolbar-filters");

    expect(countAt).toBeGreaterThan(-1);
    expect(rowAt).toBeGreaterThan(countAt);
  });

  describe("paging", () => {
    const renderPagedPage = async (
      searchParams: Record<string, string | string[]>,
      meta: { total: number; page: number; limit: number; totalPages: number },
    ): Promise<string> => {
      mockListPublicCompetitions.mockResolvedValue({
        data: meta.total === 0 ? [] : [competitionItemOf()],
        meta,
      });
      const page = await PublicCompetitionsPage({ searchParams: Promise.resolve(searchParams) });
      return renderToStaticMarkup(<UIPrimitivesProvider>{page}</UIPrimitivesProvider>);
    };

    it("shows the range pill, the arrows and the rows choice, and the next page keeps the filters and the rows", async () => {
      const html = await renderPagedPage(
        { q: "robot", topic: ["sains", "seni"], baris: "10" },
        { total: 25, page: 1, limit: 10, totalPages: 3 },
      );

      expect(html).toContain("1–1 dari 25");
      expect(html).toContain("Halaman 1 dari 3");
      expect(html).toContain("10 baris");
      expect(html).toContain(
        'href="/competitions?q=robot&amp;topic=sains&amp;topic=seni&amp;baris=10&amp;page=2"',
      );
    });

    it("reads the rows the address names, and 20 for a number that is not one of the four choices", async () => {
      await renderPagedPage({ baris: "5" }, { total: 25, page: 1, limit: 5, totalPages: 5 });
      await renderPagedPage({ baris: "100000" }, { total: 25, page: 1, limit: 20, totalPages: 2 });

      expect(mockListPublicCompetitions.mock.calls.map((call) => call[0].limit)).toEqual([5, 20]);
    });

    it("shows no paging when the list has no rows", async () => {
      const html = await renderPagedPage({}, { total: 0, page: 1, limit: 20, totalPages: 0 });

      expect(html).not.toContain("Baris per halaman");
    });

    it("remembers the address of the page with the filters, the page and the rows, for the back arrow of a competition", async () => {
      const html = await renderPagedPage(
        { q: "robot", baris: "5", page: "2" },
        { total: 25, page: 2, limit: 5, totalPages: 5 },
      );

      expect(html).toContain('data-remembered="/competitions?q=robot&amp;page=2&amp;baris=5"');
    });

    it("sends a page past the end to the last page with the filters and the rows kept", async () => {
      await expect(
        renderPagedPage(
          { q: "robot", baris: "5", page: "9" },
          { total: 12, page: 9, limit: 5, totalPages: 3 },
        ),
      ).rejects.toThrow("redirected to /competitions?q=robot&baris=5&page=3");
    });

    it("does not redirect a page that is the last page, nor an empty list", async () => {
      await renderPagedPage(
        { baris: "5", page: "3" },
        { total: 12, page: 3, limit: 5, totalPages: 3 },
      );
      await renderPagedPage({ page: "4" }, { total: 0, page: 4, limit: 20, totalPages: 0 });

      expect(mockRedirect).not.toHaveBeenCalled();
    });

    it("clears the search and the filters from the empty state, keeps the rows and opens page 1", async () => {
      const html = await renderPagedPage(
        { q: "tidak ada", topic: ["sains"], status: "open", baris: "5", page: "2" },
        { total: 0, page: 2, limit: 5, totalPages: 0 },
      );

      const anchors = html.match(/<a\b[^>]*>[\s\S]*?<\/a>/g) ?? [];
      const clearLink = anchors.find((anchor) => anchor.includes("Bersihkan filter"));
      expect(clearLink).toContain('href="/competitions?baris=5"');
    });

    it("clears to the bare listing when the address names no rows", async () => {
      const html = await renderPagedPage(
        { q: "tidak ada" },
        { total: 0, page: 1, limit: 20, totalPages: 0 },
      );

      const anchors = html.match(/<a\b[^>]*>[\s\S]*?<\/a>/g) ?? [];
      const clearLink = anchors.find((anchor) => anchor.includes("Bersihkan filter"));
      expect(clearLink).toContain('href="/competitions"');
    });
  });
});

describe("the competition list in English", () => {
  afterEach(() => vi.clearAllMocks());

  const renderEnglishPage = async (
    total: number,
    searchParams: Record<string, string> = {},
    paging: { page?: number; limit?: number; totalPages?: number } = {},
  ): Promise<string> => {
    vi.mocked(readRequestLanguage).mockResolvedValueOnce("en");
    mockListPublicCompetitions.mockResolvedValue({
      data: total === 0 ? [] : [competitionItemOf()],
      meta: { total, page: 1, limit: 20, totalPages: total === 0 ? 0 : 1, ...paging },
    });
    const page = await PublicCompetitionsPage({ searchParams: Promise.resolve(searchParams) });
    return renderToStaticMarkup(
      <LanguageProvider language="en">
        <UIPrimitivesProvider>{page}</UIPrimitivesProvider>
      </LanguageProvider>,
    );
  };

  it("shows the heading and the count of 3 results", async () => {
    const html = await renderEnglishPage(3);

    expect(html).toContain('<h1 class="display-title">Competitions</h1>');
    expect(html).toContain('<span role="status">3 competitions found</span>');
  });

  it("counts 1 result in the singular", async () => {
    const html = await renderEnglishPage(1);

    expect(html).toContain('<span role="status">1 competition found</span>');
  });

  it("says nothing matches and offers to clear the filters", async () => {
    const html = await renderEnglishPage(0);

    const anchors = html.match(/<a\b[^>]*>[\s\S]*?<\/a>/g) ?? [];
    const linkTexts = anchors.map((anchor) => anchor.replace(/<[^>]+>/g, ""));
    expect(html).toContain(">No matching results yet<");
    expect(linkTexts).toContain("Clear filters");
  });

  const clearLinkOf = (html: string): string | undefined => {
    const anchors = html.match(/<a\b[^>]*>[\s\S]*?<\/a>/g) ?? [];
    return anchors.find((anchor) => anchor.includes("Clear filters"));
  };

  it("links page 2 at the English address of the list, with the search and the rows kept", async () => {
    const html = await renderEnglishPage(
      25,
      { q: "robot", baris: "10" },
      { limit: 10, totalPages: 3 },
    );

    expect(html).toContain('href="/en/competitions?q=robot&amp;baris=10&amp;page=2"');
  });

  it("clears the filters to the English address of the list and keeps the rows", async () => {
    const html = await renderEnglishPage(0, { q: "tidak ada", baris: "5" }, { limit: 5 });

    expect(clearLinkOf(html)).toContain('href="/en/competitions?baris=5"');
  });

  it("clears to the bare English listing when the address names no rows", async () => {
    const html = await renderEnglishPage(0, { q: "tidak ada" });

    expect(clearLinkOf(html)).toContain('href="/en/competitions"');
  });

  it("sends its search form to the English address of the list", async () => {
    const html = await renderEnglishPage(1);

    expect(html.match(/<form\b[^>]*action="([^"]*)"/)?.[1]).toBe("/en/competitions");
  });

  it("hands its filter bar and its search form the English address of the list", async () => {
    await renderEnglishPage(1);

    expect(mockFilterBarListing).toHaveBeenCalledWith({ path: "/en/competitions" });
    expect(mockSearchFormListing).toHaveBeenCalledWith({ path: "/en/competitions" });
  });

  it("stores the plain address for the back arrow of a competition", async () => {
    const html = await renderEnglishPage(
      25,
      { q: "robot", baris: "5", page: "2" },
      { page: 2, limit: 5, totalPages: 5 },
    );

    expect(html).toContain('data-remembered="/competitions?q=robot&amp;page=2&amp;baris=5"');
  });
});

describe("the competition list's addresses for search engines", () => {
  afterEach(() => vi.unstubAllEnvs());

  const metadataIn = async (language: AppLanguage, appEnv: string) => {
    vi.stubEnv("APP_ENV", appEnv);
    vi.mocked(readRequestLanguage).mockResolvedValueOnce(language);
    return generateMetadata();
  };

  const languages = { id: "/competitions", en: "/en/competitions", "x-default": "/competitions" };

  it("names its English address as canonical in English, with all three languages", async () => {
    const metadata = await metadataIn("en", "preview");

    expect(metadata.alternates).toStrictEqual({ canonical: "/en/competitions", languages });
    expect(metadata.openGraph?.url).toBe("/en/competitions");
    expect(metadata.title).toBe("Competitions · Lombakita");
    expect(metadata.description).toBe(
      "Browse competitions that are open in Indonesia. Filter by topic, status and team size.",
    );
    expect(metadata.openGraph).toMatchObject({
      title: "Competitions · Lombakita",
      description:
        "Browse competitions that are open in Indonesia. Filter by topic, status and team size.",
    });
  });

  it("names its plain address as canonical in Indonesian, with the same languages", async () => {
    const metadata = await metadataIn("id", "preview");

    expect(metadata.alternates).toStrictEqual({ canonical: "/competitions", languages });
    expect(metadata.openGraph?.url).toBe("/competitions");
  });

  it("names its plain address alone with English closed", async () => {
    const metadata = await metadataIn("id", "production");

    expect(metadata.alternates).toStrictEqual({ canonical: "/competitions" });
    expect(metadata.openGraph?.url).toBe("/competitions");
  });
});
