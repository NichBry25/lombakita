import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/async/instagram-worker-scheduler");

import { logger } from "@/lib/logger";
import { ASYNC_JOB_NAMES, ASYNC_QUEUE_NAMES } from "@/server/async/contracts";
import { getAsyncQueue } from "@/server/async/queue";
import { TEAM_CLOSE_CHECK_TIMEZONE } from "@/server/async/team-close-check-scheduler";

// Identity of the recurring schedule. BullMQ keys the schedule by this id, so re-registering with
// the same id REPLACES the existing schedule rather than adding a second one, which is what makes
// it safe to call on every worker boot, and what stops a redeploy from doubling the run rate.
export const INSTAGRAM_WORKER_SCHEDULER_ID = "instagram-worker-run";

export const INSTAGRAM_WORKER_CRON = "0 9,18 * * *";
export const INSTAGRAM_WORKER_TIMEZONE = TEAM_CLOSE_CHECK_TIMEZONE;

/**
 * Registers (or re-registers) the Instagram worker's two runs a day, from the worker runtime for the
 * reason the team close check is. Missed runs are not backfilled: the next run reads what the missed
 * one would have read.
 */
export const registerInstagramWorkerSchedule = async (): Promise<void> => {
  const queue = getAsyncQueue(ASYNC_QUEUE_NAMES.infrastructure);

  await queue.upsertJobScheduler(
    INSTAGRAM_WORKER_SCHEDULER_ID,
    { pattern: INSTAGRAM_WORKER_CRON, tz: INSTAGRAM_WORKER_TIMEZONE },
    {
      name: ASYNC_JOB_NAMES.instagramWorkerRun,
      data: { scheduledFor: INSTAGRAM_WORKER_CRON },
      opts: {
        // One attempt. A retry would read again the posts whose model calls the failed run already spent, and the next run at the other hour is the retry.
        attempts: 1,
      },
    },
  );

  logger.info("instagram.worker.schedule_registered", {
    schedulerId: INSTAGRAM_WORKER_SCHEDULER_ID,
    pattern: INSTAGRAM_WORKER_CRON,
    timezone: INSTAGRAM_WORKER_TIMEZONE,
  });
};
