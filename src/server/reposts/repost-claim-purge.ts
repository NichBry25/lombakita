import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/reposts/repost-claim-purge");

import { and, arrayContains, eq } from "drizzle-orm";
import { logger } from "@/lib/logger";
import type { Database } from "@/server/db/client";
import { repostClaims } from "@/server/db/schema";
import {
  CLAIM_DOCUMENT_PURGE_START,
  UNATTACHED_CLAIM_DOCUMENT_PURGE_AGE_MS,
} from "@/server/reposts/claim-document-age";
import { KEY_TAIL_PATTERN } from "@/server/reposts/repost-upload-key";
import { deleteObject, listObjects } from "@/server/storage/r2.client";
import { R2_PREFIX_REPOST_CLAIMS } from "@/server/storage/r2-key-prefixes";

const CLAIMS_ROOT = R2_PREFIX_REPOST_CLAIMS.slice(0, R2_PREFIX_REPOST_CLAIMS.indexOf("{"));

export type ClaimDocumentPurgeOutcome = {
  filesDeleted: number;
  filesNotDeleted: number;
  filesUnknown: number;
  filesKeptFromBeforeStart: number;
};

type ClaimOwnership = { userId: string; claimId: string };

// Null for a key that is not one file directly under one claim of one user.
const claimOfDocumentKey = (fileKey: string): ClaimOwnership | null => {
  const [userId, claimId, fileName, ...deeper] = fileKey.slice(CLAIMS_ROOT.length).split("/");
  if (!userId || !claimId || !fileName || deeper.length > 0) return null;
  return KEY_TAIL_PATTERN.test(fileName) ? { userId, claimId } : null;
};

const claimExists = async (db: Database, claim: ClaimOwnership): Promise<boolean> => {
  const [row] = await db
    .select({ id: repostClaims.id })
    .from(repostClaims)
    .where(and(eq(repostClaims.id, claim.claimId), eq(repostClaims.claimantUserId, claim.userId)))
    .limit(1);
  return row !== undefined;
};

const isNamedByAClaimRow = async (db: Database, fileKey: string): Promise<boolean> => {
  const [row] = await db
    .select({ id: repostClaims.id })
    .from(repostClaims)
    .where(arrayContains(repostClaims.documentR2Keys, [fileKey]))
    .limit(1);
  return row !== undefined;
};

/**
 * Deletes every claim document older than 7 days that no claim row names. A file of a claim this
 * database does not know may belong to another environment, so it is counted and left, and so is an
 * unused file from before the start date. A file the storage gives no time for is left. Each file is
 * checked right before its own delete. A failed delete is logged with the key, counted and skipped,
 * and the next run tries it again.
 */
export const purgeUnusedClaimDocuments = async (
  db: Database,
  now: Date,
): Promise<ClaimDocumentPurgeOutcome> => {
  const cutoff = now.getTime() - UNATTACHED_CLAIM_DOCUMENT_PURGE_AGE_MS;
  const objects = await listObjects(CLAIMS_ROOT);
  let filesDeleted = 0;
  let filesNotDeleted = 0;
  let filesUnknown = 0;
  let filesKeptFromBeforeStart = 0;

  for (const { key, lastModified } of objects) {
    const claim = claimOfDocumentKey(key);
    if (claim === null || !(await claimExists(db, claim))) {
      filesUnknown += 1;
      continue;
    }
    if (lastModified === null) continue;
    if (await isNamedByAClaimRow(db, key)) continue;
    if (lastModified.getTime() < CLAIM_DOCUMENT_PURGE_START.getTime()) {
      filesKeptFromBeforeStart += 1;
      continue;
    }
    if (lastModified.getTime() >= cutoff) continue;
    try {
      await deleteObject(key);
      filesDeleted += 1;
    } catch (error) {
      filesNotDeleted += 1;
      logger.error("repost.claim.purge-delete-failed", {
        fileKey: key,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
  return { filesDeleted, filesNotDeleted, filesUnknown, filesKeptFromBeforeStart };
};
