import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/reposts/repost-poster-purge");

import { and, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import { logger } from "@/lib/logger";
import { ATTACHABLE_IMAGE_MAX_AGE_MS } from "@/server/competitions/competition-image-service";
import type { Database } from "@/server/db/client";
import { competitionImages, competitions } from "@/server/db/schema";
import { KEY_TAIL_PATTERN } from "@/server/reposts/repost-upload-key";
import { deleteObject, listObjects } from "@/server/storage/r2.client";
import { R2_PREFIX_REPOST_POSTERS } from "@/server/storage/r2-key-prefixes";

// An hour past the age at which the attach refuses a file, so an attach and this purge never act on
// the same file.
const UNREFERENCED_POSTER_MIN_AGE_MS = ATTACHABLE_IMAGE_MAX_AGE_MS + 60 * 60 * 1000;

const POSTERS_ROOT = R2_PREFIX_REPOST_POSTERS.slice(0, R2_PREFIX_REPOST_POSTERS.indexOf("{"));

export type PosterImagePurgeOutcome = {
  imageRowsRemoved: number;
  filesDeleted: number;
  filesNotDeleted: number;
  filesUnknown: number;
};

// An Instagram worker draft keeps its images until its own purge, and only its origin tells it
// apart. The origin is NULL on every other repost, so it is tested with IS NULL.
const removeImageRowsOfDeletedRepostDrafts = async (db: Database): Promise<number> => {
  const deletedRepostDrafts = db
    .select({ id: competitions.id })
    .from(competitions)
    .where(
      and(
        inArray(competitions.channel, ["manual_repost", "staff_repost"]),
        eq(competitions.status, "draft"),
        isNotNull(competitions.deletedAt),
        isNull(competitions.repostOrigin),
      ),
    );
  const removed = await db
    .delete(competitionImages)
    .where(inArray(competitionImages.competitionId, deletedRepostDrafts))
    .returning({ id: competitionImages.id });
  return removed.length;
};

// Null for a key that is not one file directly under one competition's folder.
const competitionIdOfPosterKey = (fileKey: string): string | null => {
  const path = fileKey.slice(POSTERS_ROOT.length);
  const separatorAt = path.indexOf("/");
  if (separatorAt <= 0) return null;
  const fileName = path.slice(separatorAt + 1);
  return KEY_TAIL_PATTERN.test(fileName) ? path.slice(0, separatorAt) : null;
};

const competitionExists = async (db: Database, competitionId: string): Promise<boolean> => {
  const [row] = await db
    .select({ id: competitions.id })
    .from(competitions)
    .where(eq(competitions.id, competitionId))
    .limit(1);
  return row !== undefined;
};

const isNamedByAnImageRow = async (db: Database, fileKey: string): Promise<boolean> => {
  const [row] = await db
    .select({ id: competitionImages.id })
    .from(competitionImages)
    .where(eq(competitionImages.r2Key, fileKey))
    .limit(1);
  return row !== undefined;
};

// A file of a competition this database does not know may belong to another environment, so it is
// counted and left. Each file is checked right before its own delete.
const deleteUnreferencedPosterFiles = async (
  db: Database,
  now: Date,
): Promise<Omit<PosterImagePurgeOutcome, "imageRowsRemoved">> => {
  const cutoff = now.getTime() - UNREFERENCED_POSTER_MIN_AGE_MS;
  const objects = await listObjects(POSTERS_ROOT);
  let filesDeleted = 0;
  let filesNotDeleted = 0;
  let filesUnknown = 0;

  for (const { key, lastModified } of objects) {
    const competitionId = competitionIdOfPosterKey(key);
    if (competitionId === null || !(await competitionExists(db, competitionId))) {
      filesUnknown += 1;
      continue;
    }
    if (lastModified === null || lastModified.getTime() >= cutoff) continue;
    if (await isNamedByAnImageRow(db, key)) continue;
    try {
      await deleteObject(key);
      filesDeleted += 1;
    } catch (error) {
      filesNotDeleted += 1;
      logger.error("repost.poster.purge-delete-failed", {
        fileKey: key,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
  return { filesDeleted, filesNotDeleted, filesUnknown };
};

/**
 * Removes the image rows of deleted repost drafts, then deletes every poster file older than a day
 * that no image row names, of any repost or hosted competition. A failed delete is logged with the
 * key, counted and skipped, and the next run tries it again.
 */
export const purgeUnusedPosterImages = async (
  db: Database,
  now: Date,
): Promise<PosterImagePurgeOutcome> => {
  const imageRowsRemoved = await removeImageRowsOfDeletedRepostDrafts(db);
  const files = await deleteUnreferencedPosterFiles(db, now);
  return { imageRowsRemoved, ...files };
};
