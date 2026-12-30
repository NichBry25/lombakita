import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/reposts/repost-reading-document-purge");

import { logger } from "@/lib/logger";
import { deleteObject, listObjects } from "@/server/storage/r2.client";
import { R2_PREFIX_REPOST_READING_DOCUMENTS } from "@/server/storage/r2-key-prefixes";

// Well past both the upload grant window and the longest reading, so no reading still needs an object this old.
export const READING_DOCUMENT_MAX_AGE_MS = 60 * 60 * 1000;

const READING_DOCUMENTS_ROOT = R2_PREFIX_REPOST_READING_DOCUMENTS.slice(
  0,
  R2_PREFIX_REPOST_READING_DOCUMENTS.indexOf("{"),
);

export type ReadingDocumentPurgeOutcome = {
  filesDeleted: number;
  filesNotDeleted: number;
};

/**
 * Deletes every reading document, of any repost, last modified more than an hour before `now`, and
 * returns how many it deleted and how many it could not delete. It reaches the documents no reading
 * deleted: uploaded and never read, or read by a request refused before its delete. A failed delete
 * is logged with the key and skipped, and the next run tries it again.
 */
export const purgeStaleReadingDocuments = async (
  now: Date,
): Promise<ReadingDocumentPurgeOutcome> => {
  const cutoff = now.getTime() - READING_DOCUMENT_MAX_AGE_MS;
  const objects = await listObjects(READING_DOCUMENTS_ROOT);
  let filesDeleted = 0;
  let filesNotDeleted = 0;

  for (const { key, lastModified } of objects) {
    if (lastModified === null || lastModified.getTime() >= cutoff) continue;
    try {
      await deleteObject(key);
      filesDeleted += 1;
    } catch {
      filesNotDeleted += 1;
      logger.error("repost.reading.document-purge-delete-failed", { fileKey: key });
    }
  }
  return { filesDeleted, filesNotDeleted };
};
