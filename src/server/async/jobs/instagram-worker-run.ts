import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/async/jobs/instagram-worker-run");

import type { Job } from "bullmq";
import { logger } from "@/lib/logger";
import { ASYNC_JOB_NAMES, type InstagramWorkerRunPayload } from "@/server/async/contracts";
import { getDb } from "@/server/db/client";

export type InstagramWorkerRunJob = Job<
  InstagramWorkerRunPayload,
  void,
  typeof ASYNC_JOB_NAMES.instagramWorkerRun
>;

export const processInstagramWorkerRunJob = async (job: InstagramWorkerRunJob): Promise<void> => {
  // Loaded here and not at the top, so a reading chain that fails to load fails this run alone and never the worker's boot.
  const { runInstagramWorker } =
    await import("@/server/instagram-worker/instagram-worker-run-service");

  const summary = await runInstagramWorker(getDb(), new Date());

  logger.info("instagram.worker.run_completed", {
    jobId: job.id,
    runId: summary.runId,
    outcome: summary.outcome,
    newPosts: summary.newPosts,
    drafts: summary.drafts,
    outcomes: summary.outcomes,
  });
};
