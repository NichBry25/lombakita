import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/async/enqueue-environment");

import type { Job, JobsOptions } from "bullmq";
import { serverEnv } from "@/config/env.server";
import { deployEnvironmentOf } from "@/server/db/migration-database-probe";

type EnvironmentStampedJobOptions = JobsOptions & { enqueuedByEnvironment?: string };

const UNDEPLOYED_ENVIRONMENTS: readonly string[] = ["local", "test"];

export const stampEnqueueEnvironment = (options: JobsOptions): EnvironmentStampedJobOptions => ({
  ...options,
  enqueuedByEnvironment: serverEnv.appEnv,
});

// A job with no stamp, or with the stamp of the other deployed environment, is allowed. Limits: a
// deployed worker whose own environment reads local refuses nothing, a local worker on a deployed
// queue still takes jobs, and a refused job blocks its job id until the queue drops it, up to 24
// hours. A production build started on a developer's machine without APP_ENV resolves to
// production, so its jobs are not refused.
export const assertJobWasNotQueuedLocally = (job: Job): void => {
  if (deployEnvironmentOf(serverEnv.appEnv) === null) {
    return;
  }

  const { enqueuedByEnvironment } = job.opts as EnvironmentStampedJobOptions;

  if (!enqueuedByEnvironment || !UNDEPLOYED_ENVIRONMENTS.includes(enqueuedByEnvironment)) {
    return;
  }

  throw new Error(
    `Refused a job queued in the "${enqueuedByEnvironment}" environment: this worker runs in ` +
      `"${serverEnv.appEnv}"`,
  );
};
