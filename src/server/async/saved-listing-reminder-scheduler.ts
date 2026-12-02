import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/async/saved-listing-reminder-scheduler");

import { logger } from "@/lib/logger";
import { ASYNC_JOB_NAMES, ASYNC_QUEUE_NAMES } from "@/server/async/contracts";
import { getAsyncQueue } from "@/server/async/queue";
import { TEAM_CLOSE_CHECK_TIMEZONE } from "@/server/async/team-close-check-scheduler";

// Identity of the recurring schedule. BullMQ keys the schedule by this id, so re-registering with
// the same id REPLACES the existing schedule rather than adding a second one, which is what makes
// it safe to call on every worker boot, and what stops a redeploy from doubling the run rate.
export const SAVED_LISTING_REMINDER_SCHEDULER_ID = "saved-listing-reminder-sweep";

// A quarter of an hour, so a reminder is sent within 15 minutes of its time.
export const SAVED_LISTING_REMINDER_CRON = "0,15,30,45 * * * *";
export const SAVED_LISTING_REMINDER_TIMEZONE = TEAM_CLOSE_CHECK_TIMEZONE;

/**
 * Registers (or re-registers) the saved listing reminder sweep, from the worker runtime for the reason
 * the team close check is. Missed occurrences are not backfilled: a reminder stays due for 24 hours,
 * so the next run collects it.
 */
export const registerSavedListingReminderSchedule = async (): Promise<void> => {
  const queue = getAsyncQueue(ASYNC_QUEUE_NAMES.infrastructure);

  await queue.upsertJobScheduler(
    SAVED_LISTING_REMINDER_SCHEDULER_ID,
    { pattern: SAVED_LISTING_REMINDER_CRON, tz: SAVED_LISTING_REMINDER_TIMEZONE },
    {
      name: ASYNC_JOB_NAMES.savedListingReminderSweep,
      data: { scheduledFor: SAVED_LISTING_REMINDER_CRON },
      opts: {
        // One attempt. A reminder is claimed before its notice is enqueued, so a retry of a failed
        // sweep could not send what the failed run claimed, and the next run is the retry of the rest.
        attempts: 1,
      },
    },
  );

  logger.info("saved.listing.reminder.schedule_registered", {
    schedulerId: SAVED_LISTING_REMINDER_SCHEDULER_ID,
    pattern: SAVED_LISTING_REMINDER_CRON,
    timezone: SAVED_LISTING_REMINDER_TIMEZONE,
  });
};
