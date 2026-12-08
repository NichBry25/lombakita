import type { ReactNode } from "react";
import type {
  PublicReviewRecord,
  ReviewSummary,
} from "@/server/competitions/competition-reviews-service";

// The newest reviews shown at once. The rest of what the page read unfold below them.
const SHOWN_REVIEW_COUNT = 3;

function Stars({ rating }: { rating: number }) {
  return (
    <span className="detail-review-stars" aria-label={`${rating} dari 5 bintang`}>
      {"★".repeat(rating)}
      {"☆".repeat(5 - rating)}
    </span>
  );
}

function ReviewItem({ review }: { review: PublicReviewRecord }) {
  return (
    <li className="detail-review-item">
      <Stars rating={review.rating} />
      <strong>{review.authorName}</strong>
      {review.body ? <p>{review.body}</p> : null}
    </li>
  );
}

function ReviewList({ reviews }: { reviews: PublicReviewRecord[] }) {
  const shown = reviews.slice(0, SHOWN_REVIEW_COUNT);
  const folded = reviews.slice(SHOWN_REVIEW_COUNT);
  return (
    <div className="detail-review-list">
      <ul>
        {shown.map((review, index) => (
          <ReviewItem key={`${review.authorName}-${index}`} review={review} />
        ))}
      </ul>
      {folded.length > 0 ? (
        <details className="detail-review-more">
          <summary className="ui-table-link">{`Lihat semua ulasan (${reviews.length})`}</summary>
          <ul>
            {folded.map((review, index) => (
              <ReviewItem key={`${review.authorName}-${index}`} review={review} />
            ))}
          </ul>
        </details>
      ) : null}
    </div>
  );
}

/**
 * Ulasan: the average rating beside the newest reviews. `notice` is what this viewer can do about
 * reviewing, and `form` is the review form of a candidate who may review.
 */
export function DetailReviews({
  summary,
  reviews,
  notice,
  form,
}: {
  summary: ReviewSummary;
  reviews: PublicReviewRecord[];
  notice: ReactNode;
  form: ReactNode;
}) {
  const hasReviews = summary.count > 0 && summary.average !== null;
  return (
    <section className="stack-md" aria-labelledby="reviews-heading">
      <h2 id="reviews-heading" className="section-title">
        Ulasan
      </h2>
      {hasReviews ? (
        <div className="detail-review-summary">
          <div className="detail-review-score">
            <strong className="data-text">{summary.average!.toFixed(1)}</strong>
            <Stars rating={Math.round(summary.average!)} />
            <span className="record-meta">{`${summary.count} ulasan`}</span>
          </div>
          {reviews.length > 0 ? <ReviewList reviews={reviews} /> : null}
        </div>
      ) : (
        <p className="muted-copy">Belum ada ulasan.</p>
      )}
      {form}
      {notice}
    </section>
  );
}
