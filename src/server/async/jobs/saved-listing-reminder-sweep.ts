import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/async/jobs/saved-listing-reminder-sweep");

import type { Job } from "bullmq";
import { logger } from "@/lib/logger";
import { ASYNC_JOB_NAMES, type SavedListingReminderSweepPayload } from "@/server/async/contracts";
import { runSavedListingReminderSweep } from "@/server/saved-competitions/saved-listing-reminder-service";

export type SavedListingReminderSweepJob = Job<
  SavedListingReminderSweepPayload,
  void,
  typeof ASYNC_JOB_NAMES.savedListingReminderSweep
>;

// A thin wrapper: every decision lives in runSavedListingReminderSweep, where it is testable against
// a real database without a queue.
export const processSavedListingReminderSweepJob = async (
  job: SavedListingReminderSweepJob,
): Promise<void> => {
  const result = await runSavedListingReminderSweep();

  logger.info("saved.listing.reminder.sweep_completed", {
    jobId: job.id,
    due: result.due,
    claimed: result.claimed,
    enqueueFailed: result.enqueueFailed,
  });
};
