import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/async/jobs/pending-notice-sweep");

import type { Job } from "bullmq";
import { logger } from "@/lib/logger";
import { ASYNC_JOB_NAMES, type PendingNoticeSweepPayload } from "@/server/async/contracts";
import { runPendingNoticeSweep } from "@/server/notifications/pending-notice-sweep";

export type PendingNoticeSweepJob = Job<
  PendingNoticeSweepPayload,
  void,
  typeof ASYNC_JOB_NAMES.pendingNoticeSweep
>;

// A thin wrapper: every decision lives in runPendingNoticeSweep, where it is testable against a real
// database without a queue.
export const processPendingNoticeSweepJob = async (job: PendingNoticeSweepJob): Promise<void> => {
  const result = await runPendingNoticeSweep();

  logger.info("pending.notice.sweep_completed", {
    jobId: job.id,
    editNoticesClaimed: result.editNoticesClaimed,
    organizerActivityClaimed: result.organizerActivityClaimed,
    enqueueFailed: result.enqueueFailed,
  });
};
