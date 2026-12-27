import Link from "next/link";
import type { ReactNode } from "react";
import { StarRating, formatStars } from "@/components/ui";
import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { COMPETITION_PAGE_WORDS } from "@/lib/language/words/competition-page-words";
import { DEIDENTIFIED_DISPLAY_NAME } from "@/server/accounts/deidentified-identity";
import type {
  PublicReviewRecord,
  ReviewSummary,
} from "@/server/competitions/competition-reviews-service";
import { ReviewUpvoteButton } from "./review-upvote-button";

export const reviewsPagePathOf = (institutionSlug: string, slug: string): string =>
  `/competitions/${institutionSlug}/${slug}/ulasan`;

type ReviewItemProps = {
  review: PublicReviewRecord;
  competitionId: string;
  // Null for a visitor who is not signed in.
  expectedUserId: string | null;
  language: AppLanguage;
};

type CompetitionPageWords = (typeof COMPETITION_PAGE_WORDS)[AppLanguage];

// A deleted account is stored under a fixed Indonesian name.
const writerNameOf = (storedName: string | null, words: CompetitionPageWords): string => {
  if (storedName === null) return words.reviewWriterWithoutName;
  if (storedName === DEIDENTIFIED_DISPLAY_NAME) return words.deletedReviewWriter;
  return storedName;
};

/** One review: its stars, its writer, its text and its upvote. */
export function ReviewItem({ review, competitionId, expectedUserId, language }: ReviewItemProps) {
  const words = wordsIn(COMPETITION_PAGE_WORDS, language);
  return (
    <li className="detail-review-item">
      <StarRating stars={review.stars} language={language} />
      <strong>{writerNameOf(review.authorName, words)}</strong>
      {review.body ? <p>{review.body}</p> : null}
      <ReviewUpvoteButton
        competitionId={competitionId}
        reviewId={review.id}
        upvoteCount={review.upvoteCount}
        upvotedByMe={review.upvotedByMe}
        writtenByMe={review.writtenByMe}
        expectedUserId={expectedUserId}
      />
    </li>
  );
}

/** The average rating, its stars and how many reviews it counts. */
export function ReviewScore({
  summary,
  language,
}: {
  summary: ReviewSummary;
  language: AppLanguage;
}) {
  if (summary.averageStars === null) return null;
  const words = wordsIn(COMPETITION_PAGE_WORDS, language);
  return (
    <div className="detail-review-score">
      <strong className="data-text">{formatStars(summary.averageStars)}</strong>
      <StarRating stars={summary.averageStars} language={language} />
      <span className="record-meta">{words.reviewCount(summary.count)}</span>
    </div>
  );
}

/**
 * Ulasan: the average rating beside the most upvoted reviews, and a link to every review when there
 * are more. `notice` is what this viewer can do about reviewing, and `form` is the review form of a
 * candidate who may review.
 */
export function DetailReviews({
  summary,
  reviews,
  competitionId,
  expectedUserId,
  allReviewsHref,
  notice,
  form,
  language,
}: {
  summary: ReviewSummary;
  reviews: PublicReviewRecord[];
  competitionId: string;
  expectedUserId: string | null;
  allReviewsHref: string;
  notice: ReactNode;
  form: ReactNode;
  language: AppLanguage;
}) {
  const words = wordsIn(COMPETITION_PAGE_WORDS, language);
  const hasReviews = summary.count > 0 && summary.averageStars !== null;
  const hasMoreReviews = summary.count > reviews.length;
  return (
    <section className="stack-md" aria-labelledby="reviews-heading">
      <h2 id="reviews-heading" className="section-title">
        {words.reviewsHeading}
      </h2>
      {hasReviews ? (
        <div className="detail-review-summary">
          <ReviewScore summary={summary} language={language} />
          <div className="detail-review-list">
            <ul>
              {reviews.map((review) => (
                <ReviewItem
                  key={review.id}
                  review={review}
                  competitionId={competitionId}
                  expectedUserId={expectedUserId}
                  language={language}
                />
              ))}
            </ul>
            {hasMoreReviews ? (
              <Link className="ui-table-link detail-review-more" href={allReviewsHref}>
                {words.seeAllReviews(summary.count)}
              </Link>
            ) : null}
          </div>
        </div>
      ) : (
        <p className="muted-copy">{words.noReviews}</p>
      )}
      {form}
      {notice}
    </section>
  );
}
