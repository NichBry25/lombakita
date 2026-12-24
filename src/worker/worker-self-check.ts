import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("worker/worker-self-check");

import { serverEnv } from "@/config/env.server";
import type { DeployEnvironment } from "@/config/env-shape";
import { runConnectorProbe } from "@/server/connectors/shared";
import { probeDatabaseIdentity } from "@/server/db/database-identity-probe";
import { deployEnvironmentOf } from "@/server/db/migration-database-probe";
import { isDatabaseConfigured, probeDatabase } from "@/server/db/probe";
import {
  reportWorkerSelfCheckFailure,
  type WorkerSelfCheckName,
} from "@/server/observability/worker-sentry";
import { isRedisConfigured, probeRedis } from "@/server/redis/probe";
import { isMeilisearchConfigured, probeMeilisearch } from "@/server/search/probe";
import { isR2Configured, probeR2 } from "@/server/storage/probe";

const IDENTITY_MISMATCH_TEXT = /^(database|role): observed "/;

// A driver's message can hold a connection address, so only the error's class name is passed on. The
// identity mismatch is this repository's own text and holds database and role names only.
const describeFailureWithoutAddress = (error: unknown): string => {
  if (!(error instanceof Error)) {
    return "non-Error value";
  }

  if (IDENTITY_MISMATCH_TEXT.test(error.message)) {
    return error.message;
  }

  return error.constructor.name;
};

// The connector runner logs and returns the message of whatever a probe throws.
const withoutDriverMessage = (probe: () => Promise<void>) => async (): Promise<void> => {
  try {
    await probe();
  } catch (error) {
    throw new Error(describeFailureWithoutAddress(error));
  }
};

const probeAndReportFailure = async (check: {
  name: WorkerSelfCheckName;
  configured: boolean;
  probe: () => Promise<void>;
  retries?: number;
}): Promise<void> => {
  const { name, configured, probe, retries } = check;
  const result = await runConnectorProbe({
    name,
    configured,
    includeLiveChecks: true,
    probe: withoutDriverMessage(probe),
    retries,
  });

  if (result.live !== "down") {
    return;
  }

  reportWorkerSelfCheckFailure({ check: name, failure: result.detail });
};

const checkDatabase = async (environment: DeployEnvironment): Promise<void> => {
  await probeAndReportFailure({
    name: "postgres",
    configured: isDatabaseConfigured(),
    probe: probeDatabase,
    // The database scales to zero, so a first connection can time out while it wakes.
    retries: 1,
  });

  // Asked after the plain query, which has already waited for a sleeping database to wake.
  await probeAndReportFailure({
    name: "database_identity",
    configured: isDatabaseConfigured(),
    probe: () => probeDatabaseIdentity(environment),
  });
};

/**
 * Checks the database and the services the worker's own settings reach, and reports each one that
 * fails. It only reads, and it runs nowhere but in a deployed environment.
 *
 * Resend and Anthropic are left out: a probe of the first sends an e-mail and of the second is billed.
 */
export const runWorkerSelfCheck = async (): Promise<void> => {
  const environment = deployEnvironmentOf(serverEnv.appEnv);

  if (environment === null) {
    return;
  }

  await Promise.all([
    checkDatabase(environment),
    probeAndReportFailure({ name: "redis", configured: isRedisConfigured(), probe: probeRedis }),
    probeAndReportFailure({
      name: "meilisearch",
      configured: isMeilisearchConfigured(),
      probe: probeMeilisearch,
    }),
    probeAndReportFailure({ name: "r2", configured: isR2Configured(), probe: probeR2 }),
  ]);
};
