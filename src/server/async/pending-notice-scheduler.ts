import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/async/pending-notice-scheduler");

import { logger } from "@/lib/logger";
import { ASYNC_JOB_NAMES, ASYNC_QUEUE_NAMES } from "@/server/async/contracts";
import { getAsyncQueue } from "@/server/async/queue";
import { TEAM_CLOSE_CHECK_TIMEZONE } from "@/server/async/team-close-check-scheduler";

// Identity of the recurring schedule. BullMQ keys the schedule by this id, so re-registering with
// the same id REPLACES the existing schedule rather than adding a second one, which is what makes
// it safe to call on every worker boot, and what stops a redeploy from doubling the run rate.
export const PENDING_NOTICE_SCHEDULER_ID = "pending-notice-sweep";

// A quarter of an hour, so a notice goes out within 15 minutes of becoming due.
export const PENDING_NOTICE_CRON = "0,15,30,45 * * * *";
export const PENDING_NOTICE_TIMEZONE = TEAM_CLOSE_CHECK_TIMEZONE;

/**
 * Registers (or re-registers) the sweep that turns quiet pending edit batches and organizer activity
 * counts into notice jobs, from the worker runtime. Missed occurrences are not backfilled: the next
 * run collects every row that is due.
 */
export const registerPendingNoticeSchedule = async (): Promise<void> => {
  const queue = getAsyncQueue(ASYNC_QUEUE_NAMES.infrastructure);

  await queue.upsertJobScheduler(
    PENDING_NOTICE_SCHEDULER_ID,
    { pattern: PENDING_NOTICE_CRON, tz: PENDING_NOTICE_TIMEZONE },
    {
      name: ASYNC_JOB_NAMES.pendingNoticeSweep,
      data: { scheduledFor: PENDING_NOTICE_CRON },
      opts: {
        // One attempt. A row is claimed before its notice is enqueued and a failed enqueue rolls the
        // claim back, so the next run is the retry.
        attempts: 1,
      },
    },
  );

  logger.info("pending.notice.schedule_registered", {
    schedulerId: PENDING_NOTICE_SCHEDULER_ID,
    pattern: PENDING_NOTICE_CRON,
    timezone: PENDING_NOTICE_TIMEZONE,
  });
};
