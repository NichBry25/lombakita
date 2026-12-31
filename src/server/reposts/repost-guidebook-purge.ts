import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/reposts/repost-guidebook-purge");

import { and, eq, inArray, lt, lte } from "drizzle-orm";
import { logger } from "@/lib/logger";
import type { Database } from "@/server/db/client";
import { competitions, repostGuidebookFiles } from "@/server/db/schema";
import {
  listRepostsWithRegistrationContacts,
  removeRegistrationContacts,
} from "@/server/reposts/repost-category-store";
import { CLAIM_TAKEDOWN_UNDO_WINDOW_MS } from "@/server/reposts/repost-claim-undo";
import {
  deleteGuidebookObjectsAfterCommit,
  isNamedByNothing,
  removeEveryGuidebookFile,
  removeUnnamedGuidebookFiles,
  type StoredGuidebookObject,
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
  finalTakedownRepostsEmptied: number;
  filesOfFinalTakedownsRemoved: number;
  fileRowsRemoved: number;
  filesDeleted: number;
  filesNotDeleted: number;
  filesUnknown: number;
};

// The reposts that were taken down for the organiser at or before the cutoff and still hold a file or
// a registration contact.
const listFinalTakedownRepostIds = async (db: Database, cutoff: Date): Promise<string[]> => {
  const takenDown = await db
    .select({ id: competitions.id })
    .from(competitions)
    .where(
      and(
        eq(competitions.takenDownKind, "organizer_request"),
        lte(competitions.takenDownAt, cutoff),
      ),
    );
  const takenDownIds = takenDown.map(({ id }) => id);
  const fileRows = await db
    .selectDistinct({ competitionId: repostGuidebookFiles.competitionId })
    .from(repostGuidebookFiles)
    .where(inArray(repostGuidebookFiles.competitionId, takenDownIds));
  const idsWithFiles = fileRows.map(({ competitionId }) => competitionId);
  const idsWithContacts = await listRepostsWithRegistrationContacts(db, takenDownIds);
  return [...new Set([...idsWithFiles, ...idsWithContacts])];
};

type EmptiedRepost = { removedFiles: StoredGuidebookObject[]; removedSomething: boolean };

const NOTHING_REMOVED: EmptiedRepost = { removedFiles: [], removedSomething: false };

// Both columns are read again under the lock, so a restore that committed since the list keeps what
// the repost holds.
const emptyRepostIfTakedownStillFinal = (
  db: Database,
  competitionId: string,
  cutoff: Date,
): Promise<EmptiedRepost> =>
  db.transaction(async (tx) => {
    const [repost] = await tx
      .select({
        takenDownKind: competitions.takenDownKind,
        takenDownAt: competitions.takenDownAt,
      })
      .from(competitions)
      .where(eq(competitions.id, competitionId))
      .for("update");
    if (repost?.takenDownKind !== "organizer_request") return NOTHING_REMOVED;
    if (repost.takenDownAt === null || repost.takenDownAt > cutoff) return NOTHING_REMOVED;
    const removedFiles = await removeEveryGuidebookFile(tx, [competitionId]);
    const emptiedIds = await removeRegistrationContacts(tx, [competitionId]);
    const removedSomething = removedFiles.length > 0 || emptiedIds.length > 0;
    return { removedFiles, removedSomething };
  });

type FinalTakedownCounts = Pick<
  GuidebookFilePurgeOutcome,
  "finalTakedownRepostsEmptied" | "filesOfFinalTakedownsRemoved" | "filesNotDeleted"
>;

// An organiser's takedown past the time a claim takedown can be undone has no restore left that could
// want any of it back.
const emptyRepostsOfFinalTakedowns = async (
  db: Database,
  now: Date,
): Promise<FinalTakedownCounts> => {
  const cutoff = new Date(now.getTime() - CLAIM_TAKEDOWN_UNDO_WINDOW_MS);
  const competitionIds = await listFinalTakedownRepostIds(db, cutoff);
  let repostsEmptied = 0;
  let filesRemoved = 0;
  let filesNotDeleted = 0;
  for (const competitionId of competitionIds) {
    try {
      const emptied = await emptyRepostIfTakedownStillFinal(db, competitionId, cutoff);
      filesNotDeleted += await deleteGuidebookObjectsAfterCommit(emptied.removedFiles);
      repostsEmptied += emptied.removedSomething ? 1 : 0;
      filesRemoved += emptied.removedFiles.length;
    } catch (error) {
      // A repost that could not be emptied keeps what it holds, and counts as one.
      filesNotDeleted += 1;
      logger.error("repost.guidebook.takedown-purge-failed", {
        competitionId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
  return {
    finalTakedownRepostsEmptied: repostsEmptied,
    filesOfFinalTakedownsRemoved: filesRemoved,
    filesNotDeleted,
  };
};

// The ids of the old file rows nothing names, by the repost that holds them.
const listOldUnnamedFileIdsByRepost = async (
  db: Database,
  cutoff: Date,
): Promise<Map<string, string[]>> => {
  const rows = await db
    .select({ id: repostGuidebookFiles.id, competitionId: repostGuidebookFiles.competitionId })
    .from(repostGuidebookFiles)
    .where(and(lt(repostGuidebookFiles.uploadedAt, cutoff), isNamedByNothing(db)));
  const idsByRepost = new Map<string, string[]>();
  for (const { id, competitionId } of rows) {
    idsByRepost.set(competitionId, [...(idsByRepost.get(competitionId) ?? []), id]);
  }
  return idsByRepost;
};

// The repost row is locked, whatever its state, so a save cannot name a file beside this delete.
const removeUnusedFileRows = async (
  db: Database,
  cutoff: Date,
): Promise<Pick<GuidebookFilePurgeOutcome, "fileRowsRemoved" | "filesNotDeleted">> => {
  const idsByRepost = await listOldUnnamedFileIdsByRepost(db, cutoff);
  let fileRowsRemoved = 0;
  let filesNotDeleted = 0;
  for (const [competitionId, fileIds] of idsByRepost) {
    const removed = await db.transaction(async (tx) => {
      await tx
        .select({ id: competitions.id })
        .from(competitions)
        .where(eq(competitions.id, competitionId))
        .for("update");
      return removeUnnamedGuidebookFiles(tx, competitionId, fileIds);
    });
    filesNotDeleted += await deleteGuidebookObjectsAfterCommit(removed);
    fileRowsRemoved += removed.length;
  }
  return { fileRowsRemoved, filesNotDeleted };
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
): Promise<
  Pick<GuidebookFilePurgeOutcome, "filesDeleted" | "filesNotDeleted" | "filesUnknown">
> => {
  const objects = await listObjects(GUIDEBOOKS_ROOT);
  let filesDeleted = 0;
  let filesNotDeleted = 0;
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
      filesNotDeleted += 1;
      logger.error("repost.guidebook.purge-delete-failed", {
        fileKey: key,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
  return { filesDeleted, filesNotDeleted, filesUnknown };
};

/**
 * Deletes every guidebook file, text on how to register and person link of a repost whose takedown
 * for the organiser can no longer be undone and gives its named prices their neutral names, then
 * deletes the guidebook file rows older than a day that nothing names, with their objects, and then
 * every stored guidebook file older than a day that no row names. A failed delete is logged, counted
 * and skipped, and the next run tries it again.
 */
export const purgeUnusedGuidebookFiles = async (
  db: Database,
  now: Date,
): Promise<GuidebookFilePurgeOutcome> => {
  const finalTakedowns = await emptyRepostsOfFinalTakedowns(db, now);
  const cutoff = new Date(now.getTime() - UNUSED_GUIDEBOOK_MIN_AGE_MS);
  const unusedRows = await removeUnusedFileRows(db, cutoff);
  const files = await deleteUnreferencedGuidebookObjects(db, cutoff);
  const filesNotDeleted =
    finalTakedowns.filesNotDeleted + unusedRows.filesNotDeleted + files.filesNotDeleted;
  return { ...finalTakedowns, ...unusedRows, ...files, filesNotDeleted };
};
