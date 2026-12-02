import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/competitions/competition-reviews-service");

import { and, desc, eq, sql } from "drizzle-orm";
import { getDb, type Database } from "@/server/db/client";
import {
  competitionRegistrations,
  competitionResults,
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

export type CompetitionReviewRecord = {
  id: string;
  rating: number;
  body: string | null;
  status: "visible" | "hidden";
  createdAt: Date;
};

export type PublicReviewRecord = {
  rating: number;
  body: string | null;
  authorName: string;
  createdAt: Date;
};

export type ReviewSummary = {
  count: number;
  average: number | null;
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

export const getMyReview = async (
  userId: string,
  competitionId: string,
  db: Database = getDb(),
): Promise<CompetitionReviewRecord | null> => {
  const [row] = await db
    .select({
      id: competitionReviews.id,
      rating: competitionReviews.rating,
      body: competitionReviews.body,
      status: competitionReviews.status,
      createdAt: competitionReviews.createdAt,
    })
    .from(competitionReviews)
    .where(
      and(
        eq(competitionReviews.competitionId, competitionId),
        eq(competitionReviews.authorUserId, userId),
      ),
    )
    .limit(1);
  return row ?? null;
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
    .values({ competitionId, authorUserId: userId, rating: input.rating, body: input.body })
    .onConflictDoUpdate({
      target: [competitionReviews.competitionId, competitionReviews.authorUserId],
      set: { rating: input.rating, body: input.body, updatedAt: sql`now()` },
    });

  const review = await getMyReview(userId, competitionId, db);
  if (!review) throw new Error("review upsert returned no row");
  return review;
};

const authorNameSql = sql<string>`COALESCE(${userProfiles.displayName}, ${users.username}, 'Peserta')`;

export const listPublicReviews = async (
  competitionId: string,
  limit = 20,
  db: Database = getDb(),
): Promise<PublicReviewRecord[]> => {
  const rows = await db
    .select({
      rating: competitionReviews.rating,
      body: competitionReviews.body,
      authorName: authorNameSql,
      createdAt: competitionReviews.createdAt,
    })
    .from(competitionReviews)
    .innerJoin(users, eq(users.id, competitionReviews.authorUserId))
    .leftJoin(userProfiles, eq(userProfiles.userId, competitionReviews.authorUserId))
    .where(
      and(
        eq(competitionReviews.competitionId, competitionId),
        eq(competitionReviews.status, "visible"),
      ),
    )
    .orderBy(desc(competitionReviews.createdAt))
    .limit(limit);
  return rows;
};

export const getReviewSummary = async (
  competitionId: string,
  db: Database = getDb(),
): Promise<ReviewSummary> => {
  const [row] = await db
    .select({
      count: sql<number>`count(*)::int`,
      average: sql<number | null>`avg(${competitionReviews.rating})::float`,
    })
    .from(competitionReviews)
    .where(
      and(
        eq(competitionReviews.competitionId, competitionId),
        eq(competitionReviews.status, "visible"),
      ),
    );
  return {
    count: row?.count ?? 0,
    average: row?.average ?? null,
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
    .select({
      id: competitionReviews.id,
      rating: competitionReviews.rating,
      body: competitionReviews.body,
      status: competitionReviews.status,
      createdAt: competitionReviews.createdAt,
    })
    .from(competitionReviews)
    .where(eq(competitionReviews.id, reviewId))
    .limit(1);
  if (!updated) throw new Error("review status update returned no row");
  return updated;
};
