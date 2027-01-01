import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/reposts/repost-unnamed-draft-purge");

import { and, eq, inArray, isNull, lt } from "drizzle-orm";
import type { Database } from "@/server/db/client";
import { competitionContacts, competitions } from "@/server/db/schema";
import { removeRegistrationContacts } from "@/server/reposts/repost-category-store";
import {
  deleteGuidebookObjectsAfterCommit,
  removeEveryGuidebookFile,
} from "@/server/reposts/repost-guidebook-store";

// Far past any form left open while a reading runs, so no open form loses its draft.
export const UNNAMED_DRAFT_MAX_AGE_MS = 24 * 60 * 60 * 1000;

export type UnnamedDraftPurgeOutcome = {
  draftsDeleted: number;
  filesNotDeleted: number;
};

/**
 * Deletes the repost drafts that never got a Judul and were last changed more than a day before
 * `now`, as a poster's own delete does, their guidebook files, texts on how to register, price
 * names and person links included, and returns how many drafts it deleted and how many of their
 * guidebook files it could not delete from storage. Such a draft is made only while a new form
 * reads a poster before its Judul (DEC-0351); its form deletes it on leaving, and this reaches the
 * ones whose tab was closed.
 */
export const purgeAbandonedUnnamedRepostDrafts = async (
  db: Database,
  now: Date,
): Promise<UnnamedDraftPurgeOutcome> => {
  const cutoff = new Date(now.getTime() - UNNAMED_DRAFT_MAX_AGE_MS);
  const outcome = await db.transaction(async (tx) => {
    const deleted = await tx
      .update(competitions)
      .set({ deletedAt: now, updatedAt: now })
      .where(
        and(
          inArray(competitions.channel, ["manual_repost", "staff_repost"]),
          eq(competitions.status, "draft"),
          eq(competitions.title, ""),
          isNull(competitions.deletedAt),
          lt(competitions.updatedAt, cutoff),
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
