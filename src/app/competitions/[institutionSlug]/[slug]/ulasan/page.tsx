import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { CompetitionTopicTile } from "@/components/institution/competition-edit-frame";
import { Pagination, TileHeader } from "@/components/ui";
import { NON_INDEXABLE_ROBOTS } from "@/config/indexable-routes";
import { parsePageParam } from "@/lib/pagination/page-param";
import { getCurrentSession } from "@/server/auth/session";
import { getPublicCompetitionDetail } from "@/server/competitions/competition-public-service";
import {
  getReviewSummary,
  listPublicReviewsPage,
  PUBLIC_REVIEWS_PAGE_SIZE,
} from "@/server/competitions/competition-reviews-service";
import { ReviewItem, ReviewScore, reviewsPagePathOf } from "../detail-reviews";

type PageProps = {
  params: Promise<{ institutionSlug: string; slug: string }>;
  searchParams: Promise<{ page?: string | string[] }>;
};

export const metadata: Metadata = { title: "Ulasan · Lombakita", robots: NON_INDEXABLE_ROBOTS };

/** Every visible review of a hosted competition, most upvoted first, 20 to a page (DEC-0343). */
export default async function CompetitionReviewsPage({ params, searchParams }: PageProps) {
  const { institutionSlug, slug } = await params;
  // A page number that is not a whole number from 1 up opens the first page (the developer's answer of 2026-12-14).
  const page = parsePageParam((await searchParams).page);
  if (page === null) redirect(reviewsPagePathOf(institutionSlug, slug));

  const [competition, session] = await Promise.all([
    getPublicCompetitionDetail(institutionSlug, slug),
    getCurrentSession(),
  ]);
  const isHosted =
    competition?.channel !== "staff_repost" && competition?.channel !== "manual_repost";
  if (!competition || !isHosted) notFound();

  const viewerUserId = session?.user?.id ?? null;
  const [summary, { reviews, total }] = await Promise.all([
    getReviewSummary(competition.id),
    listPublicReviewsPage(competition.id, viewerUserId, page),
  ]);
  const totalPages = Math.max(1, Math.ceil(total / PUBLIC_REVIEWS_PAGE_SIZE));
  if (page > totalPages) notFound();

  const detailPath = `/competitions/${institutionSlug}/${slug}`;
  const pagePath = reviewsPagePathOf(institutionSlug, slug);

  return (
    <main className="page-shell app-page card-stack-page reviews-page">
      <TileHeader
        tile={<CompetitionTopicTile topic={competition.topics[0] ?? null} />}
        title="Ulasan"
        subLine={competition.title}
        backHref={detailPath}
        backName={competition.title}
      />
      <section className="page-card" aria-label="Semua ulasan">
        {reviews.length > 0 ? (
          <div className="detail-review-summary">
            <ReviewScore summary={summary} />
            <div className="detail-review-list">
              <ul>
                {reviews.map((review) => (
                  <ReviewItem
                    key={review.id}
                    review={review}
                    competitionId={competition.id}
                    expectedUserId={viewerUserId}
                  />
                ))}
              </ul>
            </div>
          </div>
        ) : (
          <p className="muted-copy">Belum ada ulasan.</p>
        )}
        {totalPages > 1 ? (
          <Pagination
            page={page}
            totalPages={totalPages}
            label="Halaman ulasan"
            hrefFor={(target) => `${pagePath}?page=${target}`}
          />
        ) : null}
      </section>
    </main>
  );
}
