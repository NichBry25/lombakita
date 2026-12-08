import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/async/jobs/registrant-reminder-sweep");

import type { Job } from "bullmq";
import { logger } from "@/lib/logger";
import { ASYNC_JOB_NAMES, type RegistrantReminderSweepPayload } from "@/server/async/contracts";
import { runRegistrantReminderSweep } from "@/server/registrant-reminders/registrant-reminder-service";

export type RegistrantReminderSweepJob = Job<
  RegistrantReminderSweepPayload,
  void,
  typeof ASYNC_JOB_NAMES.registrantReminderSweep
>;

// A thin wrapper: every decision lives in runRegistrantReminderSweep, where it is testable against
// a real database without a queue.
export const processRegistrantReminderSweepJob = async (
  job: RegistrantReminderSweepJob,
): Promise<void> => {
  const result = await runRegistrantReminderSweep();

  logger.info("registrant.reminder.sweep_completed", {
    jobId: job.id,
    due: result.due,
    claimed: result.claimed,
    enqueueFailed: result.enqueueFailed,
  });
};
