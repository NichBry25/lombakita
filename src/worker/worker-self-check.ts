import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("worker/worker-self-check");

import { serverEnv } from "@/config/env.server";
import type { DeployEnvironment } from "@/config/env-shape";
import { logger } from "@/lib/logger";
import { runConnectorProbe } from "@/server/connectors/shared";
import { probeDatabaseIdentity } from "@/server/db/database-identity-probe";
import { deployEnvironmentOf } from "@/server/db/migration-database-probe";
import { isDatabaseConfigured, probeDatabase } from "@/server/db/probe";
import {
  reportWorkerSelfCheckFailure,
  type WorkerSelfCheckName,
} from "@/server/observability/worker-sentry";
import { getRedisClient } from "@/server/redis/client";
import { isRedisConfigured, probeRedis } from "@/server/redis/probe";
import { isMeilisearchConfigured, probeMeilisearch } from "@/server/search/probe";
import { isR2Configured, probeR2 } from "@/server/storage/probe";

const PROBE_TIME_LIMIT_MS = 30_000;
const IDENTITY_MISMATCH_TEXT = /^(database|role): observed "/;
// Admits codes such as ENOTFOUND or 28P01. A host name or an IP address cannot match.
const DRIVER_CODE = /^[A-Z0-9_]+$/;

// A driver's message can hold a connection address, so only the error's class name and short code
// are passed on. The identity mismatch is this repository's own text and holds database and role
// names only.
const describeFailureWithoutAddress = (error: unknown): string => {
  if (!(error instanceof Error)) {
    return "non-Error value";
  }

  if (IDENTITY_MISMATCH_TEXT.test(error.message)) {
    return error.message;
  }

  const { code } = error as { code?: unknown };

  if (typeof code === "string" && DRIVER_CODE.test(code)) {
    return `${error.constructor.name} ${code}`;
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

const withTimeLimit = (probe: () => Promise<void>) => async (): Promise<void> => {
  let timer: NodeJS.Timeout | undefined;
  const timeLimit = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error("no answer")), PROBE_TIME_LIMIT_MS);
  });

  try {
    await Promise.race([probe(), timeLimit]);
  } finally {
    clearTimeout(timer);
  }
};

// Without a listener ioredis prints each connection error of its client, with the host and port, at
// every retry. The check reports the failure itself.
const probeRedisWithoutPrintingItsAddress = async (): Promise<void> => {
  getRedisClient().on("error", () => undefined);
  await probeRedis();
};

// Resolves to the check's name when it failed, and to nothing when it passed.
const probeAndReportFailure = async (check: {
  name: WorkerSelfCheckName;
  configured: boolean;
  probe: () => Promise<void>;
  retries?: number;
}): Promise<WorkerSelfCheckName[]> => {
  const { name, configured, probe, retries } = check;
  const result = await runConnectorProbe({
    name,
    configured,
    includeLiveChecks: true,
    probe: withTimeLimit(withoutDriverMessage(probe)),
    retries,
  });

  // With live checks on, a check that was skipped is one whose settings are absent.
  if (result.live === "up") {
    return [];
  }

  reportWorkerSelfCheckFailure({ check: name, failure: result.detail });
  return [name];
};

const checkDatabase = async (environment: DeployEnvironment): Promise<WorkerSelfCheckName[]> => {
  const failedQuery = await probeAndReportFailure({
    name: "postgres",
    configured: isDatabaseConfigured(),
    probe: probeDatabase,
    // The database scales to zero, so a first connection can time out while it wakes.
    retries: 1,
  });

  // A database that did not answer would fail the identity check for the same cause.
  if (failedQuery.length > 0) {
    return failedQuery;
  }

  // Asked after the plain query, which has already waited for a sleeping database to wake.
  return probeAndReportFailure({
    name: "database_identity",
    configured: isDatabaseConfigured(),
    probe: () => probeDatabaseIdentity(environment),
  });
};

/**
 * Checks the database and the services the worker's own settings reach, reports each one that it
 * cannot use and logs the names of those. It only reads, and it runs nowhere but in a deployed
 * environment.
 *
 * Resend and Anthropic are left out: a probe of the first sends an e-mail and of the second is billed.
 */
export const runWorkerSelfCheck = async (): Promise<void> => {
  const environment = deployEnvironmentOf(serverEnv.appEnv);

  if (environment === null) {
    return;
  }

  const failedChecks = await Promise.all([
    checkDatabase(environment),
    probeAndReportFailure({
      name: "redis",
      configured: isRedisConfigured(),
      probe: probeRedisWithoutPrintingItsAddress,
    }),
    probeAndReportFailure({
      name: "meilisearch",
      configured: isMeilisearchConfigured(),
      probe: probeMeilisearch,
    }),
    probeAndReportFailure({ name: "r2", configured: isR2Configured(), probe: probeR2 }),
  ]);

  logger.info("worker.self_check.completed", { failedChecks: failedChecks.flat() });
};
