import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { CompetitionTopicTile } from "@/components/institution/competition-edit-frame";
import { TablePaging } from "@/components/dashboard/table-parts";
import { TileHeader } from "@/components/ui";
import { NON_INDEXABLE_ROBOTS } from "@/config/indexable-routes";
import { addressInLanguage } from "@/lib/language/english-address";
import { wordsIn } from "@/lib/language/words";
import { COMPETITION_PAGE_WORDS } from "@/lib/language/words/competition-page-words";
import { PAGE_TITLE_WORDS } from "@/lib/language/words/page-title-words";
import { pageSizeOf, ROWS_KEY } from "@/lib/pagination/page-size";
import { parsePageParam } from "@/lib/pagination/page-param";
import { keptAddressValues, PAGE_KEY } from "@/lib/pagination/paging-address";
import { getCurrentSession } from "@/server/auth/session";
import { getDb } from "@/server/db/client";
import { readRequestLanguage } from "@/server/language/request-language";
import { getPublicCompetitionDetail } from "@/server/competitions/competition-public-service";
import {
  getReviewSummary,
  listPublicReviewsPage,
  PUBLIC_REVIEWS_PAGE_SIZE,
} from "@/server/competitions/competition-reviews-service";
import { ReviewItem, ReviewScore, reviewsPagePathOf } from "../detail-reviews";

type PageProps = {
  params: Promise<{ institutionSlug: string; slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata(): Promise<Metadata> {
  const language = await readRequestLanguage();
  const title = wordsIn(PAGE_TITLE_WORDS, language).reviewsTitle;
  return { title, robots: NON_INDEXABLE_ROBOTS };
}

/** Every visible review of a hosted competition, most upvoted first, 20 to a page (DEC-0343). */
export default async function CompetitionReviewsPage({ params, searchParams }: PageProps) {
  const { institutionSlug, slug } = await params;
  // A page number that is not a whole number from 1 up opens the first page (the developer's answer of 2026-12-14).
  const query = await searchParams;
  const page = parsePageParam(query[PAGE_KEY]);
  const pageSize = pageSizeOf(query[ROWS_KEY], PUBLIC_REVIEWS_PAGE_SIZE);
  const language = await readRequestLanguage();
  const pagePath = addressInLanguage(language, reviewsPagePathOf(institutionSlug, slug));
  if (page === null) redirect(pagePath);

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
    listPublicReviewsPage(competition.id, viewerUserId, page, getDb(), pageSize),
  ]);
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  if (page > totalPages) notFound();

  const detailPath = addressInLanguage(language, `/competitions/${institutionSlug}/${slug}`);
  const words = wordsIn(COMPETITION_PAGE_WORDS, language);

  return (
    <main className="page-shell app-page card-stack-page reviews-page">
      <TileHeader
        tile={<CompetitionTopicTile topic={competition.topics[0] ?? null} />}
        title={words.reviewsHeading}
        subLine={competition.title}
        backHref={detailPath}
        backName={competition.title}
        language={language}
      />
      <section className="reviews-page-section" aria-label={words.allReviews}>
        {reviews.length > 0 ? (
          <>
            <ReviewScore summary={summary} language={language} />
            <div className="detail-review-list">
              <ul>
                {reviews.map((review) => (
                  <ReviewItem
                    key={review.id}
                    review={review}
                    competitionId={competition.id}
                    expectedUserId={viewerUserId}
                    language={language}
                  />
                ))}
              </ul>
            </div>
          </>
        ) : (
          <p className="page-card muted-copy">{words.noReviews}</p>
        )}
        <TablePaging
          label={words.reviewPagesName}
          className="card-list-paging"
          firstIndex={(page - 1) * pageSize}
          shownCount={reviews.length}
          total={total}
          page={page}
          totalPages={totalPages}
          pageSize={pageSize}
          address={{
            path: pagePath,
            kept: keptAddressValues(query, [PAGE_KEY, ROWS_KEY]),
            defaultPageSize: PUBLIC_REVIEWS_PAGE_SIZE,
          }}
        />
      </section>
    </main>
  );
}
