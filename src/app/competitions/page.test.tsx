// @vitest-environment node

import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { UIPrimitivesProvider } from "@/components/ui/primitives";

const { mockListPublicCompetitions } = vi.hoisted(() => ({
  mockListPublicCompetitions: vi.fn(),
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
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/server/competitions/competition-public-service", () => ({
  listPublicCompetitions: mockListPublicCompetitions,
}));

import PublicCompetitionsPage from "./page";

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
});
