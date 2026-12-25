// @vitest-environment node

import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { readRequestLanguage } from "@/server/language/request-language";

const DB = { name: "the-database" };

const {
  mockGetCurrentSession,
  mockGetPublicCompetitionDetail,
  mockGetReviewSummary,
  mockListPage,
  mockReviewScore,
} = vi.hoisted(() => ({
  mockGetCurrentSession: vi.fn(),
  mockGetPublicCompetitionDetail: vi.fn(),
  mockGetReviewSummary: vi.fn(),
  mockListPage: vi.fn(),
  mockReviewScore: vi.fn((): ReactNode => null),
}));

vi.mock("next/navigation", () => ({
  notFound: vi.fn((): never => {
    throw new Error("NEXT_NOT_FOUND");
  }),
  redirect: vi.fn((): never => {
    throw new Error("NEXT_REDIRECT");
  }),
  useRouter: () => ({ push: vi.fn() }),
}));
// Render a real <a> so renderToStaticMarkup does not need a router context.
vi.mock("next/link", () => ({
  default: ({ children, href }: { children: ReactNode; href: string }) => (
    <a href={href}>{children}</a>
  ),
  useLinkStatus: () => ({ pending: false }),
}));
vi.mock("@/server/auth/session", () => ({ getCurrentSession: mockGetCurrentSession }));
vi.mock("@/server/db/client", () => ({ getDb: () => DB }));
vi.mock("@/server/competitions/competition-public-service", () => ({
  getPublicCompetitionDetail: mockGetPublicCompetitionDetail,
}));
vi.mock("@/server/competitions/competition-reviews-service", () => ({
  PUBLIC_REVIEWS_PAGE_SIZE: 20,
  getReviewSummary: mockGetReviewSummary,
  listPublicReviewsPage: mockListPage,
}));
vi.mock("../detail-reviews", () => ({
  ReviewItem: ({ review }: { review: { id: string } }) => <li>{review.id}</li>,
  ReviewScore: mockReviewScore,
  reviewsPagePathOf: (institutionSlug: string, slug: string) =>
    `/competitions/${institutionSlug}/${slug}/ulasan`,
}));
vi.mock("@/components/institution/competition-edit-frame", () => ({
  CompetitionTopicTile: () => null,
}));

import { redirect } from "next/navigation";
import CompetitionReviewsPage, { generateMetadata } from "./page";

const REVIEWS_PATH = "/competitions/acme/lomba-uji/ulasan";

const reviewOf = (index: number) => ({ id: `review-${index}` });

const renderPage = async (searchParams: Record<string, string> = {}): Promise<string> => {
  const page = await CompetitionReviewsPage({
    params: Promise.resolve({ institutionSlug: "acme", slug: "lomba-uji" }),
    searchParams: Promise.resolve(searchParams),
  });
  return renderToStaticMarkup(page);
};

const listsReviews = (shown: number, total: number) =>
  mockListPage.mockResolvedValue({
    reviews: Array.from({ length: shown }, (_, index) => reviewOf(index)),
    total,
  });

afterEach(() => vi.clearAllMocks());

describe("the public reviews page paging", () => {
  const setUp = () => {
    mockGetCurrentSession.mockResolvedValue(null);
    mockGetPublicCompetitionDetail.mockResolvedValue({
      id: "comp-1",
      title: "Lomba Uji",
      channel: "hosted",
      topics: [],
    });
    mockGetReviewSummary.mockResolvedValue({ count: 25, averageStars: 4 });
  };

  it("shows the range pill, the arrows and the rows choice, and the next page keeps the rows", async () => {
    setUp();
    listsReviews(5, 12);

    const html = await renderPage({ baris: "5" });

    expect(html).toContain("1–5 dari 12");
    expect(html).toContain("Halaman 1 dari 3");
    expect(html).toContain("5 baris");
    expect(html).toContain(`href="${REVIEWS_PATH}?baris=5&amp;page=2"`);
  });

  it("reads the rows the address names, 20 when it names none, and 20 for a number that is not one of the four choices", async () => {
    setUp();
    listsReviews(1, 1);

    await renderPage({ baris: "50" });
    await renderPage();
    await renderPage({ baris: "100000" });

    expect(mockListPage.mock.calls.map((call) => [call[2], call[3], call[4]])).toEqual([
      [1, DB, 50],
      [1, DB, 20],
      [1, DB, 20],
    ]);
  });

  it("shows no paging when the competition has no reviews", async () => {
    setUp();
    listsReviews(0, 0);

    const html = await renderPage();

    expect(html).toContain("Belum ada ulasan.");
    expect(html).not.toContain("Baris per halaman");
  });
});

describe("the reviews page in English", () => {
  const renderEnglishPage = async (total: number): Promise<string> => {
    const { ReviewScore } =
      await vi.importActual<typeof import("../detail-reviews")>("../detail-reviews");
    mockReviewScore.mockImplementationOnce(ReviewScore as () => ReactNode);
    vi.mocked(readRequestLanguage).mockResolvedValueOnce("en");
    mockGetCurrentSession.mockResolvedValue(null);
    mockGetPublicCompetitionDetail.mockResolvedValue({
      id: "comp-1",
      title: "Lomba Uji",
      channel: "hosted",
      topics: [],
    });
    mockGetReviewSummary.mockResolvedValue({ count: total, averageStars: total === 0 ? null : 4 });
    listsReviews(Math.min(total, 20), total);
    return renderPage();
  };

  it("names the page, its reviews, their count and their paging in English", async () => {
    const html = await renderEnglishPage(25);

    expect(html).toContain(">Reviews</h1>");
    expect(html).toContain('<section class="reviews-page-section" aria-label="All reviews">');
    expect(html).toContain('<span class="record-meta">25 reviews</span>');
    expect(html).toContain('aria-label="Review pages"');
  });

  it("titles its tab in English and stays out of search", async () => {
    vi.mocked(readRequestLanguage).mockResolvedValueOnce("en");

    const metadata = await generateMetadata();

    expect(metadata).toStrictEqual({
      title: "Reviews · Lombakita",
      robots: { index: false, follow: false },
    });
  });

  it("leads back to the competition at its English address", async () => {
    const html = await renderEnglishPage(1);

    expect(html).toContain('href="/en/competitions/acme/lomba-uji"');
  });

  it("redirects an unreadable page number to the English address of the reviews", async () => {
    vi.mocked(readRequestLanguage).mockResolvedValueOnce("en");

    await expect(renderPage({ page: "0" })).rejects.toThrow("NEXT_REDIRECT");

    expect(redirect).toHaveBeenCalledWith("/en/competitions/acme/lomba-uji/ulasan");
  });

  it("says there are no reviews yet in English", async () => {
    const html = await renderEnglishPage(0);

    expect(html).toContain('<p class="page-card muted-copy">No reviews yet.</p>');
  });
});
