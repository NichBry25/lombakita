import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/instagram-worker/instagram-seen-post-store");

import { and, eq, gt, lt, or, sql } from "drizzle-orm";
import { getDb, type Database } from "@/server/db/client";
import { findPostgresDriverError } from "@/server/db/postgres-driver-error";
import { instagramSeenPosts, type instagramSeenPostOutcomeEnum } from "@/server/db/schema";

export const MAX_READING_ATTEMPTS = 3;
export const STALE_CLAIM_MS = 4 * 60 * 60 * 1000;

type SeenPostOutcome = (typeof instagramSeenPostOutcomeEnum.enumValues)[number];

export type SeenPostFinish = {
  outcome: Exclude<SeenPostOutcome, "in_progress" | "reading_failed">;
  draftId: string | null;
  duplicateOfId: string | null;
  judulKey: string | null;
  organizerKey: string | null;
  latestCloseAt: Date | null;
  modelCalls: number;
};

const INSTAGRAM_HOSTS: readonly string[] = ["instagram.com", "www.instagram.com"];

/** The parsed address of the given link when it is an https link of instagram.com, and null otherwise. */
export const instagramPostLinkOf = (permalink: string | null): string | null => {
  if (permalink === null || !URL.canParse(permalink)) return null;
  const { protocol, hostname, href } = new URL(permalink);
  const isInstagramLink = protocol === "https:" && INSTAGRAM_HOSTS.includes(hostname);
  return isInstagramLink ? href : null;
};

const errorCodeOf = (error: unknown): string => findPostgresDriverError(error)?.code ?? "no code";

/**
 * A database failure restated without the failed statement's parameters, the post's link among
 * them, so none of it goes on to the worker log.
 */
export const instagramPostDatabaseError = (part: string, postId: string, error: unknown): Error => {
  const driverError = findPostgresDriverError(error);
  const constraint = driverError?.constraint_name ?? driverError?.constraint;
  const code = errorCodeOf(error);
  const failure = constraint ? `${code}, ${constraint}` : code;
  return new Error(`The ${part} of Instagram post ${postId} failed (${failure})`);
};

/** The failure to mark a post as failed, which also names the code of the error being marked. */
export const instagramPostMarkError = (
  postId: string,
  markError: unknown,
  readingError: unknown,
): Error => {
  const { message } = instagramPostDatabaseError("failure mark", postId, markError);
  return new Error(`${message}, after the reading failed (${errorCodeOf(readingError)})`);
};

// One statement is the claim: a post another run holds, or has finished, comes back with no row.
export const claimInstagramPost = async (
  db: Database,
  post: { postId: string; account: string; permalink: string | null },
  now: Date,
): Promise<boolean> => {
  const postLink = instagramPostLinkOf(post.permalink);
  const staleBefore = new Date(now.getTime() - STALE_CLAIM_MS);
  const isFailedWithAttemptsLeft = and(
    eq(instagramSeenPosts.outcome, "reading_failed"),
    lt(instagramSeenPosts.attempts, MAX_READING_ATTEMPTS),
  );
  const isStaleInProgress = and(
    eq(instagramSeenPosts.outcome, "in_progress"),
    lt(instagramSeenPosts.claimedAt, staleBefore),
  );
  try {
    const claimed = await db
      .insert(instagramSeenPosts)
      .values({
        postId: post.postId,
        account: post.account,
        permalink: postLink,
        outcome: "in_progress",
        claimedAt: now,
        seenAt: now,
      })
      .onConflictDoUpdate({
        target: instagramSeenPosts.postId,
        // An undefined value leaves the stored link as it is.
        set: { outcome: "in_progress", claimedAt: now, permalink: postLink ?? undefined },
        setWhere: or(isFailedWithAttemptsLeft, isStaleInProgress),
      })
      .returning({ postId: instagramSeenPosts.postId });
    return claimed.length > 0;
  } catch (error) {
    throw instagramPostDatabaseError("claim", post.postId, error);
  }
};

export const readSourcePostLinkOfDraft = async (
  competitionId: string,
  db: Database = getDb(),
): Promise<string | null> => {
  const [seenPost] = await db
    .select({ permalink: instagramSeenPosts.permalink })
    .from(instagramSeenPosts)
    .where(eq(instagramSeenPosts.draftId, competitionId));
  return instagramPostLinkOf(seenPost?.permalink ?? null);
};

/**
 * Gives a claim back. A post that was never read before leaves no row. A post that was read and
 * failed before goes back to reading_failed with its attempts kept and the requests of this claim
 * added.
 */
export const releaseInstagramPostClaim = async (
  db: Database,
  postId: string,
  modelCalls: number,
): Promise<void> => {
  await db.transaction(async (tx) => {
    await tx
      .delete(instagramSeenPosts)
      .where(
        and(
          eq(instagramSeenPosts.postId, postId),
          eq(instagramSeenPosts.outcome, "in_progress"),
          eq(instagramSeenPosts.attempts, 0),
        ),
      );
    await tx
      .update(instagramSeenPosts)
      .set({
        outcome: "reading_failed",
        modelCalls: sql`${instagramSeenPosts.modelCalls} + ${modelCalls}`,
      })
      .where(
        and(
          eq(instagramSeenPosts.postId, postId),
          eq(instagramSeenPosts.outcome, "in_progress"),
          gt(instagramSeenPosts.attempts, 0),
        ),
      );
  });
};

export const markInstagramPostReadingFailed = async (
  db: Database,
  postId: string,
  mark: { spendAttempt: boolean; modelCalls: number },
): Promise<void> => {
  const attempts = mark.spendAttempt
    ? sql`${instagramSeenPosts.attempts} + 1`
    : sql`${instagramSeenPosts.attempts}`;
  await db
    .update(instagramSeenPosts)
    .set({
      outcome: "reading_failed",
      attempts,
      modelCalls: sql`${instagramSeenPosts.modelCalls} + ${mark.modelCalls}`,
    })
    .where(
      and(eq(instagramSeenPosts.postId, postId), eq(instagramSeenPosts.outcome, "in_progress")),
    );
};

/** Ends a claim in progress with its outcome, links and keys. Returns false when no claim was held. */
export const finishInstagramPost = async (
  db: Database,
  postId: string,
  finish: SeenPostFinish,
): Promise<boolean> => {
  const finished = await db
    .update(instagramSeenPosts)
    .set({
      outcome: finish.outcome,
      draftId: finish.draftId,
      duplicateOfId: finish.duplicateOfId,
      judulKey: finish.judulKey,
      organizerKey: finish.organizerKey,
      latestCloseAt: finish.latestCloseAt,
      modelCalls: sql`${instagramSeenPosts.modelCalls} + ${finish.modelCalls}`,
    })
    .where(
      and(eq(instagramSeenPosts.postId, postId), eq(instagramSeenPosts.outcome, "in_progress")),
    )
    .returning({ postId: instagramSeenPosts.postId });
  return finished.length > 0;
};
