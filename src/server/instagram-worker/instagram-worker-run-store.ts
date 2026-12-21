import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/instagram-worker/instagram-worker-run-store");

import { desc, eq, isNotNull } from "drizzle-orm";
import type { Database } from "@/server/db/client";
import { instagramWorkerRuns, type instagramWorkerRunOutcomeEnum } from "@/server/db/schema";

export type FinishedInstagramWorkerRunOutcome = Exclude<
  (typeof instagramWorkerRunOutcomeEnum.enumValues)[number],
  "running"
>;

const HOUR_MS = 60 * 60 * 1000;

export const STALE_RUN_AFTER_MS = 17 * HOUR_MS;
export const STALE_RUN_AFTER_HOURS = STALE_RUN_AFTER_MS / HOUR_MS;

export const startInstagramWorkerRun = async (db: Database, startedAt: Date): Promise<string> => {
  const [run] = await db
    .insert(instagramWorkerRuns)
    .values({ startedAt })
    .returning({ id: instagramWorkerRuns.id });
  if (!run) throw new Error("instagram_worker_run_not_inserted");
  return run.id;
};

export const finishInstagramWorkerRun = async (
  db: Database,
  runId: string,
  finish: { outcome: FinishedInstagramWorkerRunOutcome; newPosts: number; drafts: number },
  finishedAt: Date,
): Promise<void> => {
  await db
    .update(instagramWorkerRuns)
    .set({
      outcome: finish.outcome,
      newPosts: finish.newPosts,
      drafts: finish.drafts,
      finishedAt,
    })
    .where(eq(instagramWorkerRuns.id, runId));
};

export const readNewestRunStartedAt = async (db: Database): Promise<Date | null> => {
  const [newest] = await db
    .select({ startedAt: instagramWorkerRuns.startedAt })
    .from(instagramWorkerRuns)
    .orderBy(desc(instagramWorkerRuns.startedAt))
    .limit(1);
  return newest?.startedAt ?? null;
};

export const readNewestFinishedRuns = async (
  db: Database,
  count: number,
): Promise<{ startedAt: Date; outcome: FinishedInstagramWorkerRunOutcome; newPosts: number }[]> => {
  const runs = await db
    .select({
      startedAt: instagramWorkerRuns.startedAt,
      outcome: instagramWorkerRuns.outcome,
      newPosts: instagramWorkerRuns.newPosts,
    })
    .from(instagramWorkerRuns)
    .where(isNotNull(instagramWorkerRuns.finishedAt))
    .orderBy(desc(instagramWorkerRuns.startedAt))
    .limit(count);
  // A run with a finished_at never reads "running": finishInstagramWorkerRun sets both together.
  return runs as {
    startedAt: Date;
    outcome: FinishedInstagramWorkerRunOutcome;
    newPosts: number;
  }[];
};

// A run that failed found nothing anyone can use, so it counts as empty.
export const isEmptyRun = (run: {
  outcome: FinishedInstagramWorkerRunOutcome;
  newPosts: number;
}): boolean => run.outcome !== "completed" || run.newPosts === 0;
