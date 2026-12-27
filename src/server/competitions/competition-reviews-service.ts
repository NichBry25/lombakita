import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/competitions/competition-reviews-service");

import { and, desc, eq, sql } from "drizzle-orm";
import { getDb, type Database } from "@/server/db/client";
import {
  competitionRegistrations,
  competitionResults,
  competitionReviewUpvotes,
  competitionReviews,
  competitions,
  userProfiles,
  users,
} from "@/server/db/schema";
import {
  CompetitionReviewError,
  parseCompetitionReviewInput,
} from "@/server/competitions/competition-reviews-core";
import {
  assertCompetitionIsHosted,
  type CompetitionChannel,
} from "@/server/competitions/competition-access";
import {
  OperatorActorError,
  recordOperatorAuditEntry,
  resolvePlatformOpsActor,
} from "@/server/platform-ops/operator-actor";

export const PUBLIC_REVIEWS_PAGE_SIZE = 20;

export type CompetitionReviewRecord = {
  id: string;
  stars: number;
  body: string | null;
  status: "visible" | "hidden";
  createdAt: Date;
};

export type PublicReviewRecord = {
  id: string;
  stars: number;
  body: string | null;
  // Null for a writer with neither a display name nor a username.
  authorName: string | null;
  createdAt: Date;
  upvoteCount: number;
  upvotedByMe: boolean;
  // The viewer wrote this review, so the page offers no upvote on it (DEC-0343).
  writtenByMe: boolean;
};

export type ReviewSummary = {
  count: number;
  averageStars: number | null;
};

export type ReviewEligibility =
  | "eligible"
  | "not_participant"
  | "competition_cancelled"
  | "not_open_yet";

type ReviewEligibilityFacts = {
  channel: CompetitionChannel;
  cancelledAt: Date | null;
  resultAnnouncementAt: Date | null;
  registrationId: string | null;
  resultPublishedAt: Date | null;
};

const readReviewEligibilityFacts = async (
  userId: string,
  competitionId: string,
  db: Database,
): Promise<ReviewEligibilityFacts | undefined> => {
  const [row] = await db
    .select({
      channel: competitions.channel,
      cancelledAt: competitions.cancelledAt,
      resultAnnouncementAt: competitions.resultAnnouncementAt,
      registrationId: competitionRegistrations.id,
      resultPublishedAt: competitionResults.publishedAt,
    })
    .from(competitions)
    .leftJoin(
      competitionRegistrations,
      and(
        eq(competitionRegistrations.competitionId, competitions.id),
        eq(competitionRegistrations.studentId, userId),
        eq(competitionRegistrations.status, "confirmed"),
      ),
    )
    .leftJoin(
      competitionResults,
      and(
        eq(competitionResults.registrationId, competitionRegistrations.id),
        eq(competitionResults.resultStatus, "published"),
      ),
    )
    .where(eq(competitions.id, competitionId))
    .limit(1);

  return row;
};

// Rating needs a confirmed registration row of the caller's own (an individual, a captain, or a team
// member, each holds their own row). It opens at the earlier of the published_at of that row's
// published result and the competition's result_announcement_at. A cancelled competition takes no
// rating from anyone, asked before the registration because the cancellation cancels every
// registration and a former participant would otherwise read as a non-participant. One query reads
// the competition, the row and its published result together.
const eligibilityOfFacts = (
  row: ReviewEligibilityFacts | undefined,
  now: Date,
): ReviewEligibility => {
  if (!row) return "not_participant";
  if (row.cancelledAt !== null) return "competition_cancelled";
  if (row.registrationId === null) return "not_participant";

  const openingMoments = [row.resultPublishedAt, row.resultAnnouncementAt].filter(
    (moment): moment is Date => moment !== null,
  );
  const isOpen = openingMoments.some((moment) => moment.getTime() <= now.getTime());
  return isOpen ? "eligible" : "not_open_yet";
};

export const resolveReviewEligibility = async (
  userId: string,
  competitionId: string,
  now: Date,
  db: Database = getDb(),
): Promise<ReviewEligibility> => {
  const facts = await readReviewEligibilityFacts(userId, competitionId, db);
  return eligibilityOfFacts(facts, now);
};

const reviewRecordColumns = {
  id: competitionReviews.id,
  ratingHalves: competitionReviews.ratingHalves,
  body: competitionReviews.body,
  status: competitionReviews.status,
  createdAt: competitionReviews.createdAt,
};

const toReviewRecord = (row: {
  id: string;
  ratingHalves: number;
  body: string | null;
  status: "visible" | "hidden";
  createdAt: Date;
}): CompetitionReviewRecord => ({
  id: row.id,
  stars: row.ratingHalves / 2,
  body: row.body,
  status: row.status,
  createdAt: row.createdAt,
});

export const getMyReview = async (
  userId: string,
  competitionId: string,
  db: Database = getDb(),
): Promise<CompetitionReviewRecord | null> => {
  const [row] = await db
    .select(reviewRecordColumns)
    .from(competitionReviews)
    .where(
      and(
        eq(competitionReviews.competitionId, competitionId),
        eq(competitionReviews.authorUserId, userId),
      ),
    )
    .limit(1);
  return row ? toReviewRecord(row) : null;
};

const REVIEW_REFUSALS: Record<
  Exclude<ReviewEligibility, "eligible">,
  { code: CompetitionReviewError["code"]; message: string }
> = {
  not_participant: {
    code: "review_not_eligible",
    message: "Only participants with a confirmed registration can review this competition",
  },
  competition_cancelled: {
    code: "review_competition_cancelled",
    message: "This competition was cancelled and takes no reviews",
  },
  not_open_yet: {
    code: "review_not_open",
    message: "Reviews open after the results are announced",
  },
};

// Create or update the caller's review. Refuses every caller that resolveReviewEligibility does not
// call eligible. Editing a review never changes its moderation status (a hidden review stays hidden
// on re-submit).
export const upsertMyReview = async (
  userId: string,
  competitionId: string,
  payload: unknown,
  db: Database = getDb(),
  now: Date = new Date(),
): Promise<CompetitionReviewRecord> => {
  const input = parseCompetitionReviewInput(payload);

  const facts = await readReviewEligibilityFacts(userId, competitionId, db);
  if (facts) {
    assertCompetitionIsHosted(
      facts,
      (code, message) => new CompetitionReviewError(code, message, 409),
    );
  }
  const eligibility = eligibilityOfFacts(facts, now);
  if (eligibility !== "eligible") {
    const refusal = REVIEW_REFUSALS[eligibility];
    throw new CompetitionReviewError(refusal.code, refusal.message, 403);
  }

  await db
    .insert(competitionReviews)
    .values({
      competitionId,
      authorUserId: userId,
      ratingHalves: input.stars * 2,
      body: input.body,
    })
    .onConflictDoUpdate({
      target: [competitionReviews.competitionId, competitionReviews.authorUserId],
      set: { ratingHalves: input.stars * 2, body: input.body, updatedAt: sql`now()` },
    });

  const review = await getMyReview(userId, competitionId, db);
  if (!review) throw new Error("review upsert returned no row");
  return review;
};

const authorNameSql = sql<string | null>`COALESCE(${userProfiles.displayName}, ${users.username})`;

const upvoteCountSql = sql<number>`(
  SELECT count(*)::int FROM ${competitionReviewUpvotes}
  WHERE ${competitionReviewUpvotes.reviewId} = ${competitionReviews.id}
)`;

const upvotedByViewerSql = (viewerUserId: string | null) =>
  viewerUserId === null
    ? sql<boolean>`false`
    : sql<boolean>`EXISTS (
        SELECT 1 FROM ${competitionReviewUpvotes}
        WHERE ${competitionReviewUpvotes.reviewId} = ${competitionReviews.id}
          AND ${competitionReviewUpvotes.userId} = ${viewerUserId}
      )`;

const writtenByViewerSql = (viewerUserId: string | null) =>
  viewerUserId === null
    ? sql<boolean>`false`
    : sql<boolean>`${competitionReviews.authorUserId} = ${viewerUserId}`;

const visibleReviewsOfCompetition = (competitionId: string) =>
  and(
    eq(competitionReviews.competitionId, competitionId),
    eq(competitionReviews.status, "visible"),
  );

const selectPublicReviews = async (
  competitionId: string,
  viewerUserId: string | null,
  limit: number,
  offset: number,
  db: Database,
): Promise<PublicReviewRecord[]> => {
  const rows = await db
    .select({
      id: competitionReviews.id,
      ratingHalves: competitionReviews.ratingHalves,
      body: competitionReviews.body,
      authorName: authorNameSql,
      createdAt: competitionReviews.createdAt,
      upvoteCount: upvoteCountSql,
      upvotedByMe: upvotedByViewerSql(viewerUserId),
      writtenByMe: writtenByViewerSql(viewerUserId),
    })
    .from(competitionReviews)
    .innerJoin(users, eq(users.id, competitionReviews.authorUserId))
    .leftJoin(userProfiles, eq(userProfiles.userId, competitionReviews.authorUserId))
    .where(visibleReviewsOfCompetition(competitionId))
    .orderBy(desc(upvoteCountSql), desc(competitionReviews.createdAt), desc(competitionReviews.id))
    .limit(limit)
    .offset(offset);
  return rows.map(({ ratingHalves, ...rest }) => ({ ...rest, stars: ratingHalves / 2 }));
};

export const listPublicReviews = async (
  competitionId: string,
  viewerUserId: string | null,
  limit: number,
  db: Database = getDb(),
): Promise<PublicReviewRecord[]> => selectPublicReviews(competitionId, viewerUserId, limit, 0, db);

export const listPublicReviewsPage = async (
  competitionId: string,
  viewerUserId: string | null,
  page: number,
  db: Database = getDb(),
  pageSize: number = PUBLIC_REVIEWS_PAGE_SIZE,
): Promise<{ reviews: PublicReviewRecord[]; total: number }> => {
  const offset = (page - 1) * pageSize;
  const reviews = await selectPublicReviews(competitionId, viewerUserId, pageSize, offset, db);
  const [counted] = await db
    .select({ total: sql<number>`count(*)::int` })
    .from(competitionReviews)
    .where(visibleReviewsOfCompetition(competitionId));
  return { reviews, total: counted?.total ?? 0 };
};

export const getReviewSummary = async (
  competitionId: string,
  db: Database = getDb(),
): Promise<ReviewSummary> => {
  const [row] = await db
    .select({
      count: sql<number>`count(*)::int`,
      averageStars: sql<
        number | null
      >`round(avg(${competitionReviews.ratingHalves}) / 2, 1)::float`,
    })
    .from(competitionReviews)
    .where(visibleReviewsOfCompetition(competitionId));
  return {
    count: row?.count ?? 0,
    averageStars: row?.averageStars ?? null,
  };
};

// Platform-ops moderation: hide or restore a review. Records a platform_ops_audit_logs row keyed on
// the review author (the affected user), with the review id in metadata, in the same transaction.
export const setReviewStatus = async (
  actorUserId: string,
  reviewId: string,
  status: "visible" | "hidden",
  reason: string,
  db: Database = getDb(),
): Promise<CompetitionReviewRecord> => {
  const cleanReason = reason.trim();
  if (cleanReason.length === 0) {
    throw new CompetitionReviewError("review_invalid_value", "A reason is required", 400, {
      fields: ["reason"],
    });
  }

  await db.transaction(async (tx) => {
    const actor = await resolvePlatformOpsActor(tx, actorUserId);

    const [existing] = await tx
      .select({ id: competitionReviews.id, authorUserId: competitionReviews.authorUserId })
      .from(competitionReviews)
      .where(eq(competitionReviews.id, reviewId))
      .limit(1);
    if (!existing) {
      throw new CompetitionReviewError("review_not_found", "Review not found", 404);
    }

    if (actor.userId === existing.authorUserId) {
      throw new OperatorActorError(
        "operator_actor_is_target",
        403,
        "A platform-ops account cannot moderate its own review",
      );
    }

    await tx
      .update(competitionReviews)
      .set({ status, updatedAt: sql`now()` })
      .where(eq(competitionReviews.id, reviewId));
    await recordOperatorAuditEntry(tx, actor, {
      targetUserId: existing.authorUserId,
      eventType: status === "hidden" ? "competition_review.hidden" : "competition_review.restored",
      reason: cleanReason,
      metadata: { reviewId },
    });
  });

  const [updated] = await db
    .select(reviewRecordColumns)
    .from(competitionReviews)
    .where(eq(competitionReviews.id, reviewId))
    .limit(1);
  if (!updated) throw new Error("review status update returned no row");
  return toReviewRecord(updated);
};
