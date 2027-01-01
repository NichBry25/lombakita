import { assertRuntimeEnv, serverEnv } from "@/config/env.server";
import { logger } from "@/lib/logger";
import { waitForWorkStartedOutsideRequest } from "@/server/async/finish-after-response";
import { createAsyncWorkerRuntime } from "@/server/async/worker-runtime";
import { flushWorkerSentry, initializeWorkerSentry } from "@/server/observability/worker-sentry";
import { runWorkerSelfCheck } from "@/worker/worker-self-check";
import { isLoopbackUrl } from "../../scripts/lib/local-database-host";

const STARTED_WORK_WAIT_LIMIT_MS = 5000;

// A local or test worker on a shared queue takes the jobs of that environment and runs them against
// its own database and settings.
const assertLocalWorkerQueueIsOnThisMachine = (): void => {
  const { appEnv, redisUrl } = serverEnv;

  if (appEnv !== "local" && appEnv !== "test") {
    return;
  }

  if (!redisUrl || isLoopbackUrl(redisUrl)) {
    return;
  }

  throw new Error(
    "REDIS_URL names a queue on another machine while APP_ENV is local or test. Set REDIS_URL to a Redis on this machine, or set APP_ENV to the environment this worker serves.",
  );
};

const bindSignalHandlers = (shutdown: (signal: NodeJS.Signals) => Promise<void>): void => {
  const supportedSignals: NodeJS.Signals[] = ["SIGINT", "SIGTERM"];

  for (const signal of supportedSignals) {
    process.once(signal, () => {
      void shutdown(signal);
    });
  }
};

export const runWorkerBootstrap = async (): Promise<void> => {
  assertRuntimeEnv("worker");
  // Before the runtime is made, because its queue workers take jobs as soon as they are made.
  assertLocalWorkerQueueIsOnThisMachine();
  initializeWorkerSentry();

  const runtime = createAsyncWorkerRuntime();
  let shuttingDown = false;

  const shutdown = async (signal: NodeJS.Signals): Promise<void> => {
    if (shuttingDown) {
      return;
    }

    shuttingDown = true;

    logger.info("Worker shutdown requested", {
      signal,
      runtimeName: serverEnv.runtimeName,
      appEnv: serverEnv.appEnv,
    });

    let exitCode = 0;
    try {
      await runtime.stop();
    } catch (error) {
      logger.error("Worker shutdown failed", {
        signal,
        errorMessage: error instanceof Error ? error.message : "unexpected shutdown error",
      });
      exitCode = 1;
    }

    // After the stop, because a job that is still running during it can start more work.
    const startedWorkFinished = await waitForWorkStartedOutsideRequest(STARTED_WORK_WAIT_LIMIT_MS);
    if (!startedWorkFinished) {
      logger.warn("Worker ended before its started work was finished");
    }

    // A report that cannot be sent must not keep a stopped worker running.
    await flushWorkerSentry().catch(() => undefined);
    // Shared connections that jobs opened would keep the process alive, so it is ended by hand.
    process.exit(exitCode);
  };

  bindSignalHandlers(shutdown);

  await runtime.start();
  // After the start, so a slow or failing service never delays the jobs.
  await runWorkerSelfCheck();
};
