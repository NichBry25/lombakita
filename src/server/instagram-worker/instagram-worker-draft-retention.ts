import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/instagram-worker/instagram-worker-draft-retention");

// Scheduled system deletions. Like the unnamed draft purge they write no audit row, because no platform_ops person acts.

import { and, asc, eq, inArray, isNull, lt, or } from "drizzle-orm";
import type { Database } from "@/server/db/client";
import { competitionContacts, competitions, instagramSeenPosts } from "@/server/db/schema";
import { competitionImageKeyPrefix } from "@/server/competitions/competition-image-service";
import { removeRegistrationContacts } from "@/server/reposts/repost-category-store";
import {
  deleteGuidebookObjectsAfterCommit,
  guidebookKeyPrefix,
  removeEveryGuidebookFile,
} from "@/server/reposts/repost-guidebook-store";
import { deleteObject, listObjects } from "@/server/storage/r2.client";

export const UNCLOSED_WORKER_DRAFT_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
export const DELETED_WORKER_DRAFT_KEEP_MS = 7 * 24 * 60 * 60 * 1000;
export const SEEN_POST_KEEP_MS = 30 * 24 * 60 * 60 * 1000;

export type WorkerDraftExpiryOutcome = {
  draftsDeleted: number;
  filesNotDeleted: number;
};

/**
 * Deletes the Instagram worker's drafts that staff never published, once their last close has
 * passed or, with no close, 30 days after they were made, as a staff delete does, their guidebook
 * files, texts on how to register, price names and person links included, and returns how many
 * drafts it deleted and how many of their guidebook files it could not delete from storage. It
 * never touches a listing without the worker's mark or one that is not a draft.
 */
export const expireUnreviewedInstagramWorkerDrafts = async (
  db: Database,
  now: Date,
): Promise<WorkerDraftExpiryOutcome> => {
  const unclosedCutoff = new Date(now.getTime() - UNCLOSED_WORKER_DRAFT_MAX_AGE_MS);
  const outcome = await db.transaction(async (tx) => {
    const deleted = await tx
      .update(competitions)
      .set({ deletedAt: now, updatedAt: now })
      .where(
        and(
          eq(competitions.repostOrigin, "instagram_worker"),
          eq(competitions.channel, "staff_repost"),
          eq(competitions.status, "draft"),
          isNull(competitions.deletedAt),
          or(
            lt(competitions.registrationEndAt, now),
            and(isNull(competitions.registrationEndAt), lt(competitions.createdAt, unclosedCutoff)),
          ),
        ),
      )
      .returning({ id: competitions.id });
    const ids = deleted.map((row) => row.id);
    if (ids.length > 0) {
      await tx.delete(competitionContacts).where(inArray(competitionContacts.competitionId, ids));
    }
    const removedFiles = await removeEveryGuidebookFile(tx, ids);
    await removeRegistrationContacts(tx, ids);
    return { draftsDeleted: ids.length, removedFiles };
  });
  const filesNotDeleted = await deleteGuidebookObjectsAfterCommit(outcome.removedFiles);
  return { draftsDeleted: outcome.draftsDeleted, filesNotDeleted };
};

// One condition for the list, the check before the posters and the row delete, so none of them can reach a row the others would not.
const deletedWorkerDraftIsDue = (cutoff: Date) =>
  and(
    eq(competitions.repostOrigin, "instagram_worker"),
    eq(competitions.channel, "staff_repost"),
    eq(competitions.status, "draft"),
    lt(competitions.deletedAt, cutoff),
  );

/** The ids of the Instagram worker's drafts deleted more than 7 days before now. */
export const listDeletedInstagramWorkerDraftsDue = async (
  db: Database,
  now: Date,
): Promise<string[]> => {
  const cutoff = new Date(now.getTime() - DELETED_WORKER_DRAFT_KEEP_MS);
  const due = await db
    .select({ id: competitions.id })
    .from(competitions)
    .where(deletedWorkerDraftIsDue(cutoff))
    .orderBy(asc(competitions.deletedAt));
  return due.map((row) => row.id);
};

/**
 * Removes one Instagram worker draft deleted more than 7 days before now, its posters and guidebook
 * files in storage first and then its row with its images, cabang and contacts. Returns false and
 * touches nothing when the draft is not due.
 */
export const purgeDeletedInstagramWorkerDraft = async (
  db: Database,
  competitionId: string,
  now: Date,
): Promise<boolean> => {
  const cutoff = new Date(now.getTime() - DELETED_WORKER_DRAFT_KEEP_MS);
  const isDue = and(eq(competitions.id, competitionId), deletedWorkerDraftIsDue(cutoff));
  const [due] = await db.select({ id: competitions.id }).from(competitions).where(isDue);
  if (!due) return false;

  // The posters go first, and a poster that cannot be deleted throws before the row is touched, so the next run finds the draft again and no poster is left without its row.
  const posters = await listObjects(competitionImageKeyPrefix(competitionId));
  for (const poster of posters) {
    await deleteObject(poster.key);
  }
  // The guidebook files go before the row for the same reason.
  const guidebooks = await listObjects(guidebookKeyPrefix(competitionId));
  for (const guidebook of guidebooks) {
    await deleteObject(guidebook.key);
  }

  await db.delete(competitions).where(isDue);
  return true;
};

/** Deletes the Instagram worker's seen-post rows older than 30 days, unfinished claims included, and returns how many it deleted. */
export const purgeOldInstagramSeenPosts = async (db: Database, now: Date): Promise<number> => {
  const cutoff = new Date(now.getTime() - SEEN_POST_KEEP_MS);
  const deleted = await db
    .delete(instagramSeenPosts)
    .where(lt(instagramSeenPosts.seenAt, cutoff))
    .returning({ postId: instagramSeenPosts.postId });
  return deleted.length;
};
