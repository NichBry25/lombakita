import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/reposts/repost-guidebook-purge");

import { and, eq, lt, notExists } from "drizzle-orm";
import { logger } from "@/lib/logger";
import type { Database } from "@/server/db/client";
import { competitionCategories, competitions, repostGuidebookFiles } from "@/server/db/schema";
import {
  deleteGuidebookObjectsAfterCommit,
  removeUnnamedGuidebookFiles,
} from "@/server/reposts/repost-guidebook-store";
import { ATTACHABLE_GUIDEBOOK_MAX_AGE_MS } from "@/server/reposts/repost-guidebook-upload";
import { KEY_TAIL_PATTERN } from "@/server/reposts/repost-upload-key";
import { deleteObject, listObjects } from "@/server/storage/r2.client";
import { R2_PREFIX_REPOST_GUIDEBOOKS } from "@/server/storage/r2-key-prefixes";

// An hour past the age at which the attach refuses a file, so an attach and this purge never act on
// the same file.
const UNUSED_GUIDEBOOK_MIN_AGE_MS = ATTACHABLE_GUIDEBOOK_MAX_AGE_MS + 60 * 60 * 1000;

const GUIDEBOOKS_ROOT = R2_PREFIX_REPOST_GUIDEBOOKS.slice(
  0,
  R2_PREFIX_REPOST_GUIDEBOOKS.indexOf("{"),
);

export type GuidebookFilePurgeOutcome = {
  fileRowsRemoved: number;
  filesDeleted: number;
  filesUnknown: number;
};

// The ids of the old file rows no cabang names, by the repost that holds them.
const listOldUnnamedFileIdsByRepost = async (
  db: Database,
  cutoff: Date,
): Promise<Map<string, string[]>> => {
  const cabangNamingTheFile = db
    .select({ id: competitionCategories.id })
    .from(competitionCategories)
    .where(eq(competitionCategories.guidebookFileId, repostGuidebookFiles.id));
  const rows = await db
    .select({ id: repostGuidebookFiles.id, competitionId: repostGuidebookFiles.competitionId })
    .from(repostGuidebookFiles)
    .where(and(lt(repostGuidebookFiles.uploadedAt, cutoff), notExists(cabangNamingTheFile)));
  const idsByRepost = new Map<string, string[]>();
  for (const { id, competitionId } of rows) {
    idsByRepost.set(competitionId, [...(idsByRepost.get(competitionId) ?? []), id]);
  }
  return idsByRepost;
};

// The repost row is locked, whatever its state, so a save cannot name a file beside this delete.
const removeUnusedFileRows = async (db: Database, cutoff: Date): Promise<number> => {
  const idsByRepost = await listOldUnnamedFileIdsByRepost(db, cutoff);
  let fileRowsRemoved = 0;
  for (const [competitionId, fileIds] of idsByRepost) {
    const removed = await db.transaction(async (tx) => {
      await tx
        .select({ id: competitions.id })
        .from(competitions)
        .where(eq(competitions.id, competitionId))
        .for("update");
      return removeUnnamedGuidebookFiles(tx, competitionId, fileIds);
    });
    await deleteGuidebookObjectsAfterCommit(removed);
    fileRowsRemoved += removed.length;
  }
  return fileRowsRemoved;
};

// Null for a key that is not one file directly under one repost's folder.
const competitionIdOfGuidebookKey = (fileKey: string): string | null => {
  const path = fileKey.slice(GUIDEBOOKS_ROOT.length);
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

const isNamedByAFileRow = async (db: Database, fileKey: string): Promise<boolean> => {
  const [row] = await db
    .select({ id: repostGuidebookFiles.id })
    .from(repostGuidebookFiles)
    .where(eq(repostGuidebookFiles.r2Key, fileKey))
    .limit(1);
  return row !== undefined;
};

// A file of a repost this database does not know may belong to another environment, so it is counted
// and left. Each file is checked right before its own delete.
const deleteUnreferencedGuidebookObjects = async (
  db: Database,
  cutoff: Date,
): Promise<Omit<GuidebookFilePurgeOutcome, "fileRowsRemoved">> => {
  const objects = await listObjects(GUIDEBOOKS_ROOT);
  let filesDeleted = 0;
  let filesUnknown = 0;

  for (const { key, lastModified } of objects) {
    const competitionId = competitionIdOfGuidebookKey(key);
    if (competitionId === null || !(await competitionExists(db, competitionId))) {
      filesUnknown += 1;
      continue;
    }
    if (lastModified === null || lastModified.getTime() >= cutoff.getTime()) continue;
    if (await isNamedByAFileRow(db, key)) continue;
    try {
      await deleteObject(key);
      filesDeleted += 1;
    } catch (error) {
      logger.error("repost.guidebook.purge-delete-failed", {
        fileKey: key,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
  return { filesDeleted, filesUnknown };
};

/**
 * Deletes the guidebook file rows older than a day that no cabang names, with their objects, and
 * then every stored guidebook file older than a day that no row names. A failed delete is logged
 * with the key and skipped, and the next run tries it again.
 */
export const purgeUnusedGuidebookFiles = async (
  db: Database,
  now: Date,
): Promise<GuidebookFilePurgeOutcome> => {
  const cutoff = new Date(now.getTime() - UNUSED_GUIDEBOOK_MIN_AGE_MS);
  const fileRowsRemoved = await removeUnusedFileRows(db, cutoff);
  const files = await deleteUnreferencedGuidebookObjects(db, cutoff);
  return { fileRowsRemoved, ...files };
};
