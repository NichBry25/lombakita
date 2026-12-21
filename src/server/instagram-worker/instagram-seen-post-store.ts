import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/instagram-worker/instagram-seen-post-store");

import { and, eq, gt, lt, or, sql } from "drizzle-orm";
import type { Database } from "@/server/db/client";
import { instagramSeenPosts, type instagramSeenPostOutcomeEnum } from "@/server/db/schema";

export const MAX_READING_ATTEMPTS = 3;
export const STALE_CLAIM_MS = 2 * 60 * 60 * 1000;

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

// One statement is the claim: a post another run holds, or has finished, comes back with no row.
export const claimInstagramPost = async (
  db: Database,
  post: { postId: string; account: string },
  now: Date,
): Promise<boolean> => {
  const staleBefore = new Date(now.getTime() - STALE_CLAIM_MS);
  const isFailedWithAttemptsLeft = and(
    eq(instagramSeenPosts.outcome, "reading_failed"),
    lt(instagramSeenPosts.attempts, MAX_READING_ATTEMPTS),
  );
  const isStaleInProgress = and(
    eq(instagramSeenPosts.outcome, "in_progress"),
    lt(instagramSeenPosts.claimedAt, staleBefore),
  );
  const claimed = await db
    .insert(instagramSeenPosts)
    .values({
      postId: post.postId,
      account: post.account,
      outcome: "in_progress",
      claimedAt: now,
      seenAt: now,
    })
    .onConflictDoUpdate({
      target: instagramSeenPosts.postId,
      set: { outcome: "in_progress", claimedAt: now },
      setWhere: or(isFailedWithAttemptsLeft, isStaleInProgress),
    })
    .returning({ postId: instagramSeenPosts.postId });
  return claimed.length > 0;
};

/**
 * Gives a claim back. A post that was never read before leaves no row. A post that was read and
 * failed before goes back to reading_failed with its attempts kept.
 */
export const releaseInstagramPostClaim = async (db: Database, postId: string): Promise<void> => {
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
      .set({ outcome: "reading_failed" })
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
