import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/reposts/repost-guidebook-store");

import { and, asc, eq, inArray, isNotNull, notExists } from "drizzle-orm";
import { logger } from "@/lib/logger";
import type { Database } from "@/server/db/client";
import { competitionCategories, repostGuidebookFiles } from "@/server/db/schema";
import type { TransactionClient } from "@/server/reposts/repost-staff-mutation";
import { deleteObject, isR2Available } from "@/server/storage/r2.client";
import { R2_PREFIX_REPOST_GUIDEBOOKS } from "@/server/storage/r2-key-prefixes";

export type StoredGuidebookObject = { competitionId: string; r2Key: string };

export const guidebookKeyPrefix = (competitionId: string): string =>
  R2_PREFIX_REPOST_GUIDEBOOKS.replace("{competitionId}", competitionId);

const deletedObjectColumns = {
  competitionId: repostGuidebookFiles.competitionId,
  r2Key: repostGuidebookFiles.r2Key,
};

/** The storage key of a guidebook file of this repost, or null when it has no file of that id. */
export const findGuidebookFileKey = async (
  db: Pick<Database, "select">,
  competitionId: string,
  fileId: string,
): Promise<string | null> => {
  const [row] = await db
    .select({ r2Key: repostGuidebookFiles.r2Key })
    .from(repostGuidebookFiles)
    .where(
      and(
        eq(repostGuidebookFiles.competitionId, competitionId),
        eq(repostGuidebookFiles.id, fileId),
      ),
    );
  return row?.r2Key ?? null;
};

export type RepostGuidebookFileRow = { id: string; fileName: string; uploadedAt: Date };

/** Every guidebook file of one repost, oldest first, whether or not a cabang names it. */
export const listGuidebookFilesOfRepost = async (
  db: Pick<Database, "select">,
  competitionId: string,
): Promise<RepostGuidebookFileRow[]> =>
  db
    .select({
      id: repostGuidebookFiles.id,
      fileName: repostGuidebookFiles.fileName,
      uploadedAt: repostGuidebookFiles.uploadedAt,
    })
    .from(repostGuidebookFiles)
    .where(eq(repostGuidebookFiles.competitionId, competitionId))
    .orderBy(asc(repostGuidebookFiles.uploadedAt), asc(repostGuidebookFiles.id));

/** The file ids the cabang of one repost name, whatever the marker of the repost says. */
export const listGuidebookFileIdsNamedByCabang = async (
  tx: TransactionClient,
  competitionId: string,
): Promise<string[]> => {
  const rows = await tx
    .selectDistinct({ fileId: competitionCategories.guidebookFileId })
    .from(competitionCategories)
    .where(
      and(
        eq(competitionCategories.competitionId, competitionId),
        isNotNull(competitionCategories.guidebookFileId),
      ),
    );
  return rows.flatMap(({ fileId }) => (fileId === null ? [] : [fileId]));
};

/** Unnames and deletes every file row of these reposts and returns the objects the rows held. */
export const removeEveryGuidebookFile = async (
  tx: TransactionClient,
  competitionIds: readonly string[],
): Promise<StoredGuidebookObject[]> => {
  if (competitionIds.length === 0) return [];
  // The pointer goes first, because the foreign key refuses the other order.
  await tx
    .update(competitionCategories)
    .set({ guidebookFileId: null })
    .where(
      and(
        inArray(competitionCategories.competitionId, [...competitionIds]),
        isNotNull(competitionCategories.guidebookFileId),
      ),
    );
  return tx
    .delete(repostGuidebookFiles)
    .where(inArray(repostGuidebookFiles.competitionId, [...competitionIds]))
    .returning(deletedObjectColumns);
};

/** Deletes those of the given file rows of one repost that none of its cabang names. */
export const removeUnnamedGuidebookFiles = async (
  tx: TransactionClient,
  competitionId: string,
  fileIds: readonly string[],
): Promise<StoredGuidebookObject[]> => {
  if (fileIds.length === 0) return [];
  const cabangNamingTheFile = tx
    .select({ id: competitionCategories.id })
    .from(competitionCategories)
    .where(
      and(
        eq(competitionCategories.competitionId, competitionId),
        eq(competitionCategories.guidebookFileId, repostGuidebookFiles.id),
      ),
    );
  return tx
    .delete(repostGuidebookFiles)
    .where(
      and(
        eq(repostGuidebookFiles.competitionId, competitionId),
        inArray(repostGuidebookFiles.id, [...fileIds]),
        notExists(cabangNamingTheFile),
      ),
    )
    .returning(deletedObjectColumns);
};

// A failed delete never undoes the change that already committed. The daily purge of guidebook files
// deletes what is left.
export const deleteGuidebookObjectsAfterCommit = async (
  objects: readonly StoredGuidebookObject[],
): Promise<void> => {
  // Returns before the storage client is touched, so a caller with nothing to delete needs none.
  if (objects.length === 0) return;
  if (!isR2Available()) return;
  for (const { competitionId, r2Key } of objects) {
    try {
      await deleteObject(r2Key);
    } catch (error) {
      logger.error("repost.guidebook.object-delete-failed", {
        competitionId,
        r2Key,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
};
