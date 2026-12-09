import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/notifications/pending-notice-sweep");

import { asc, inArray, lte, or, sql } from "drizzle-orm";
import { logger } from "@/lib/logger";
import { enqueueCompetitionEdited, enqueueOrganizerActivity } from "@/server/async/enqueue";
import { getDb, type Database } from "@/server/db/client";
import { pendingCabangEditNotices, pendingOrganizerActivity } from "@/server/db/schema";

export const PENDING_NOTICE_QUIET_WINDOW_MS = 10 * 60 * 1000;
export const PENDING_NOTICE_MAX_HOLD_MS = 60 * 60 * 1000;
export const PENDING_NOTICE_MAX_CLAIMS_PER_TABLE = 200;

export type PendingNoticeSweepResult = {
  editNoticesClaimed: number;
  organizerActivityClaimed: number;
  enqueueFailed: number;
};

type TableOutcome = { claimed: number; enqueueFailed: number };

class PendingNoticeEnqueueError extends Error {
  readonly categoryId: string;

  constructor(categoryId: string, cause: unknown) {
    super(cause instanceof Error ? cause.message : String(cause));
    this.categoryId = categoryId;
  }
}

const enqueueOrWrap = async (
  categoryId: string,
  enqueue: () => Promise<unknown>,
): Promise<void> => {
  try {
    await enqueue();
  } catch (error) {
    throw new PendingNoticeEnqueueError(categoryId, error);
  }
};

// A batch is due once nothing was added for the quiet window, or once the hold since its first
// entry has run out. Both comparisons include the boundary.
const dueCutoffs = (now: Date) => ({
  quietCutoff: new Date(now.getTime() - PENDING_NOTICE_QUIET_WINDOW_MS),
  holdCutoff: new Date(now.getTime() - PENDING_NOTICE_MAX_HOLD_MS),
});

// The claim is one DELETE over the oldest due row, so two sweeps never take the same row. The
// enqueue runs inside the transaction: an enqueue that throws rolls the delete back and the next
// sweep finds the row again.
const claimOneEditBatch = (db: Database, now: Date) => {
  const { quietCutoff, holdCutoff } = dueCutoffs(now);
  return db.transaction(async (tx) => {
    const oldestDue = tx
      .select({ categoryId: pendingCabangEditNotices.categoryId })
      .from(pendingCabangEditNotices)
      .where(
        or(
          lte(pendingCabangEditNotices.lastEditAt, quietCutoff),
          lte(pendingCabangEditNotices.firstAt, holdCutoff),
        ),
      )
      .orderBy(asc(pendingCabangEditNotices.firstAt), asc(pendingCabangEditNotices.categoryId))
      .limit(1)
      .for("update", { skipLocked: true });

    const [row] = await tx
      .delete(pendingCabangEditNotices)
      .where(inArray(pendingCabangEditNotices.categoryId, oldestDue))
      .returning();
    if (!row) return null;

    await enqueueOrWrap(row.categoryId, () =>
      enqueueCompetitionEdited({
        competitionId: row.competitionId,
        categoryId: row.categoryId,
        changedFields: row.changedFields,
        epoch: row.lastEditAt.getTime(),
      }),
    );
    return row;
  });
};

const claimOneOrganizerActivity = (db: Database, now: Date) => {
  const { quietCutoff, holdCutoff } = dueCutoffs(now);
  return db.transaction(async (tx) => {
    const oldestDue = tx
      .select({
        categoryId: pendingOrganizerActivity.categoryId,
        activityKind: pendingOrganizerActivity.activityKind,
      })
      .from(pendingOrganizerActivity)
      .where(
        or(
          lte(pendingOrganizerActivity.lastAt, quietCutoff),
          lte(pendingOrganizerActivity.firstAt, holdCutoff),
        ),
      )
      .orderBy(
        asc(pendingOrganizerActivity.firstAt),
        asc(pendingOrganizerActivity.categoryId),
        asc(pendingOrganizerActivity.activityKind),
      )
      .limit(1)
      .for("update", { skipLocked: true });

    const [row] = await tx
      .delete(pendingOrganizerActivity)
      .where(
        sql`(${pendingOrganizerActivity.categoryId}, ${pendingOrganizerActivity.activityKind}) in ${oldestDue}`,
      )
      .returning();
    if (!row) return null;

    await enqueueOrWrap(row.categoryId, () =>
      enqueueOrganizerActivity({
        categoryId: row.categoryId,
        activityKind: row.activityKind,
        count: row.count,
        epoch: row.lastAt.getTime(),
      }),
    );
    return row;
  });
};

// Claims one row at a time until none is due or the cap is reached. The first enqueue failure ends
// the table's run and the next sweep retries it.
const claimDueRows = async (
  tableName: string,
  claimOne: () => Promise<unknown>,
  maxClaims: number,
): Promise<TableOutcome> => {
  const outcome: TableOutcome = { claimed: 0, enqueueFailed: 0 };
  while (outcome.claimed < maxClaims) {
    try {
      const row = await claimOne();
      if (row === null) break;
      outcome.claimed += 1;
    } catch (error) {
      if (!(error instanceof PendingNoticeEnqueueError)) throw error;
      logger.warn("pending.notice.enqueue_failed", {
        table: tableName,
        categoryId: error.categoryId,
        error: error.message,
      });
      outcome.enqueueFailed += 1;
      break;
    }
  }
  return outcome;
};

export const runPendingNoticeSweep = async (
  now: Date = new Date(),
  db: Database = getDb(),
  maxClaimsPerTable: number = PENDING_NOTICE_MAX_CLAIMS_PER_TABLE,
): Promise<PendingNoticeSweepResult> => {
  const editNotices = await claimDueRows(
    "pending_cabang_edit_notices",
    () => claimOneEditBatch(db, now),
    maxClaimsPerTable,
  );
  const organizerActivity = await claimDueRows(
    "pending_organizer_activity",
    () => claimOneOrganizerActivity(db, now),
    maxClaimsPerTable,
  );
  return {
    editNoticesClaimed: editNotices.claimed,
    organizerActivityClaimed: organizerActivity.claimed,
    enqueueFailed: editNotices.enqueueFailed + organizerActivity.enqueueFailed,
  };
};
