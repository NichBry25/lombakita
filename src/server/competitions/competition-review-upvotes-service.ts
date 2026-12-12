import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/competitions/competition-review-upvotes-service");

import { and, eq } from "drizzle-orm";
import { getDb, type Database } from "@/server/db/client";
import {
  competitionReviewUpvotes,
  competitionReviews,
  competitions,
  institutions,
} from "@/server/db/schema";
import { CompetitionReviewError } from "@/server/competitions/competition-reviews-core";
import { buildPublicVisibilityCondition } from "@/server/competitions/competition-public-service";

const loadUpvotableReview = async (
  competitionId: string,
  reviewId: string,
  db: Database,
): Promise<{ id: string; authorUserId: string }> => {
  const [review] = await db
    .select({ id: competitionReviews.id, authorUserId: competitionReviews.authorUserId })
    .from(competitionReviews)
    .innerJoin(competitions, eq(competitions.id, competitionReviews.competitionId))
    .innerJoin(institutions, eq(institutions.id, competitions.institutionId))
    .where(
      and(
        eq(competitionReviews.id, reviewId),
        eq(competitionReviews.competitionId, competitionId),
        eq(competitionReviews.status, "visible"),
        buildPublicVisibilityCondition(),
      ),
    )
    .limit(1);

  if (!review) {
    throw new CompetitionReviewError("review_not_found", "Review not found", 404);
  }
  return review;
};

export const addReviewUpvote = async (
  userId: string,
  competitionId: string,
  reviewId: string,
  db: Database = getDb(),
): Promise<void> => {
  const review = await loadUpvotableReview(competitionId, reviewId, db);
  if (review.authorUserId === userId) {
    throw new CompetitionReviewError(
      "review_upvote_own",
      "A review's writer cannot upvote it",
      403,
    );
  }

  await db
    .insert(competitionReviewUpvotes)
    .values({ reviewId: review.id, userId })
    .onConflictDoNothing();
};

export const removeReviewUpvote = async (
  userId: string,
  competitionId: string,
  reviewId: string,
  db: Database = getDb(),
): Promise<void> => {
  const review = await loadUpvotableReview(competitionId, reviewId, db);

  await db
    .delete(competitionReviewUpvotes)
    .where(
      and(
        eq(competitionReviewUpvotes.reviewId, review.id),
        eq(competitionReviewUpvotes.userId, userId),
      ),
    );
};
