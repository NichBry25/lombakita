import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/async/worker-runtime");

import type Redis from "ioredis";
import { QueueEvents, Worker, type Job } from "bullmq";
import { serverEnv } from "@/config/env.server";
import { logger } from "@/lib/logger";
import { getWorkerConcurrency } from "@/server/async/config";
import {
  type AsyncJobName,
  type AsyncJobPayloadByName,
  type AsyncQueueName,
} from "@/server/async/contracts";
import { assertJobWasNotQueuedLocally } from "@/server/async/enqueue-environment";
import {
  logProcessFailed,
  logProcessRetryScheduled,
  logProcessStarted,
  logProcessSucceeded,
  toSafeErrorMessage,
} from "@/server/async/observability";
import { emailFailureClassOf } from "@/server/email/send-failure";
import { describeFailureWithoutAddress } from "@/server/observability/describe-failure-without-address";
import { getQueueRegistrations, getRegisteredQueueNames } from "@/server/async/registry";
import { registerRetentionPurgeSchedule } from "@/server/async/retention-scheduler";
import { registerPaymentExpirySchedule } from "@/server/async/payment-expiry-scheduler";
import { registerEmailEgressSchedule } from "@/server/async/email-egress-scheduler";
import { registerTeamCloseCheckSchedule } from "@/server/async/team-close-check-scheduler";
import { registerNameProofSweepSchedule } from "@/server/async/name-proof-scheduler";
import { registerSavedListingReminderSchedule } from "@/server/async/saved-listing-reminder-scheduler";
import { registerPendingNoticeSchedule } from "@/server/async/pending-notice-scheduler";
import { registerRegistrantReminderSchedule } from "@/server/async/registrant-reminder-scheduler";
import { registerInstagramWorkerSchedule } from "@/server/async/instagram-worker-scheduler";
import { captureWorkerJobFailure } from "@/server/observability/worker-sentry";
import { createBullmqRedisClient } from "@/server/redis/client";

type QueueWorkerBundle = {
  queueName: AsyncQueueName;
  worker: Worker;
  queueEvents: QueueEvents;
};

export type AsyncWorkerRuntime = {
  start: () => Promise<void>;
  stop: () => Promise<void>;
};

const resolvePlannedAttempts = (job: Job): number => {
  const attempts = typeof job.opts.attempts === "number" ? job.opts.attempts : 1;
  return Math.max(1, attempts);
};

const resolveDurationMs = (job: Job): number | undefined => {
  if (job.processedOn === undefined || job.finishedOn === undefined) {
    return undefined;
  }

  return Math.max(0, job.finishedOn - job.processedOn);
};

const resolveRetryPending = (job: Job): boolean => {
  return job.attemptsMade < resolvePlannedAttempts(job);
};

const toAsyncJobName = (rawName: string): AsyncJobName => {
  return rawName as AsyncJobName;
};

export const createAsyncWorkerRuntime = (): AsyncWorkerRuntime => {
  const connections: Redis[] = [];
  const bundles: QueueWorkerBundle[] = [];
  const concurrency = getWorkerConcurrency();

  const createConnection = (): Redis => {
    const connection = createBullmqRedisClient();
    connections.push(connection);
    return connection;
  };

  const queueNames = getRegisteredQueueNames();

  for (const queueName of queueNames) {
    const registrations = getQueueRegistrations(queueName);
    const processorsByJobName = new Map(
      registrations.map((registration) => [registration.jobName, registration.process]),
    );

    const worker = new Worker(
      queueName,
      async (job) => {
        const asyncJobName = toAsyncJobName(job.name);
        const processor = processorsByJobName.get(asyncJobName);

        if (!processor) {
          throw new Error(`No processor registered for job '${job.name}' on queue '${queueName}'`);
        }

        assertJobWasNotQueuedLocally(job);
        await processor(job as Job<AsyncJobPayloadByName[AsyncJobName], void, AsyncJobName>);
      },
      {
        connection: createConnection(),
        concurrency,
      },
    );

    const queueEvents = new QueueEvents(queueName, {
      connection: createConnection(),
    });

    worker.on("active", (job) => {
      if (!job?.id) {
        return;
      }

      logProcessStarted({
        queueName,
        jobName: toAsyncJobName(job.name),
        jobId: job.id,
        attemptsMade: job.attemptsMade,
        attemptsPlanned: resolvePlannedAttempts(job),
      });
    });

    worker.on("completed", (job) => {
      if (!job?.id) {
        return;
      }

      logProcessSucceeded({
        queueName,
        jobName: toAsyncJobName(job.name),
        jobId: job.id,
        attemptsMade: job.attemptsMade,
        attemptsPlanned: resolvePlannedAttempts(job),
        durationMs: resolveDurationMs(job),
      });
    });

    worker.on("failed", (job, error) => {
      if (!job?.id) {
        return;
      }

      const errorMessage = toSafeErrorMessage(error);
      // Left unset when the failure did not come from a send. Every job failure reaching this
      // handler used to be labelled, so a database timeout was recorded as a transient email
      // failure and the field stopped meaning what its declaration says it means.
      const emailFailureClass = emailFailureClassOf(error);
      // A send that will be refused identically on every attempt. Both halves are required: an
      // undefined class means no send was involved at all, and treating that as "not transient"
      // would report every unrelated job failure as a permanent email fault.
      const permanentEmailFailure =
        emailFailureClass !== undefined && emailFailureClass !== "transient";

      logProcessFailed({
        queueName,
        jobName: toAsyncJobName(job.name),
        jobId: job.id,
        attemptsMade: job.attemptsMade,
        attemptsPlanned: resolvePlannedAttempts(job),
        errorMessage,
        emailFailureClass,
      });

      if (resolveRetryPending(job)) {
        logProcessRetryScheduled({
          queueName,
          jobName: toAsyncJobName(job.name),
          jobId: job.id,
          attemptsMade: job.attemptsMade,
          attemptsPlanned: resolvePlannedAttempts(job),
          errorMessage,
          emailFailureClass,
        });

        // A rejected credential or sending identity answers the same way on every attempt, so
        // waiting out the retry budget only delays the report. Captured on the first attempt alone,
        // because the exhaustion path below still reports it once the retries are spent.
        if (permanentEmailFailure && job.attemptsMade <= 1) {
          captureWorkerJobFailure({
            queueName,
            jobName: toAsyncJobName(job.name),
            jobId: job.id,
            attemptsMade: job.attemptsMade,
            attemptsPlanned: resolvePlannedAttempts(job),
            error,
            emailFailureClass,
          });
        }

        return;
      }

      captureWorkerJobFailure({
        queueName,
        jobName: toAsyncJobName(job.name),
        jobId: job.id,
        attemptsMade: job.attemptsMade,
        attemptsPlanned: resolvePlannedAttempts(job),
        error,
        emailFailureClass,
      });
    });

    worker.on("error", (error) => {
      logger.error("Async worker error", {
        queueName,
        detail: describeFailureWithoutAddress(error),
      });
    });

    queueEvents.on("stalled", ({ jobId }) => {
      logger.warn("Async job stalled", {
        queueName,
        jobId,
      });
    });

    queueEvents.on("error", (error) => {
      logger.error("Async queue events error", {
        queueName,
        detail: describeFailureWithoutAddress(error),
      });
    });

    bundles.push({
      queueName,
      worker,
      queueEvents,
    });
  }

  const start = async (): Promise<void> => {
    await Promise.all(
      bundles.flatMap((bundle) => [
        bundle.worker.waitUntilReady(),
        bundle.queueEvents.waitUntilReady(),
      ]),
    );

    // Registered after the workers are ready so a scheduled job never fires at a queue with
    // nothing listening. Upserting by a fixed id makes this idempotent across redeploys.
    // A failure here must not take the worker down: every other job is request-triggered and
    // still works, and the schedule re-registers on the next boot.
    try {
      await registerRetentionPurgeSchedule();
    } catch (error) {
      logger.error("Retention purge schedule registration failed", {
        detail: describeFailureWithoutAddress(error),
      });
    }

    // Registered in its own try, not alongside the retention sweep: one schedule failing to
    // register must not silently take the other down with it. They are unrelated jobs and a
    // combined block would report whichever failed first and skip the second entirely.
    try {
      await registerPaymentExpirySchedule();
    } catch (error) {
      logger.error("Payment expiry schedule registration failed", {
        detail: describeFailureWithoutAddress(error),
      });
    }

    // Its own try, on the same reasoning as the block above: the egress probe is unrelated to
    // either sweep, and a shared block would report whichever failed first and skip the rest.
    try {
      await registerEmailEgressSchedule();
    } catch (error) {
      logger.error("Email egress schedule registration failed", {
        detail: describeFailureWithoutAddress(error),
      });
    }

    // Its own try, on the same reasoning as the blocks above: the team close check is unrelated to
    // the other scheduled jobs.
    try {
      await registerTeamCloseCheckSchedule();
    } catch (error) {
      logger.error("Team close check schedule registration failed", {
        detail: describeFailureWithoutAddress(error),
      });
    }

    // Its own try, on the same reasoning as the blocks above: the saved listing reminder sweep is
    // unrelated to the other scheduled jobs.
    try {
      await registerSavedListingReminderSchedule();
    } catch (error) {
      logger.error("Saved listing reminder schedule registration failed", {
        detail: describeFailureWithoutAddress(error),
      });
    }

    // Its own try, on the same reasoning as the blocks above: the pending notice sweep is unrelated
    // to the other scheduled jobs.
    try {
      await registerPendingNoticeSchedule();
    } catch (error) {
      logger.error("Pending notice sweep schedule registration failed", {
        detail: describeFailureWithoutAddress(error),
      });
    }

    // Its own try, on the same reasoning as the blocks above: the registrant reminder sweep is
    // unrelated to the other scheduled jobs.
    try {
      await registerRegistrantReminderSchedule();
    } catch (error) {
      logger.error("Registrant reminder schedule registration failed", {
        detail: describeFailureWithoutAddress(error),
      });
    }

    // Its own try, on the same reasoning as the blocks above: the name proof sweep is unrelated to
    // the other scheduled jobs.
    try {
      await registerNameProofSweepSchedule();
    } catch (error) {
      logger.error("Name proof sweep schedule registration failed", {
        detail: describeFailureWithoutAddress(error),
      });
    }

    // Its own try, on the same reasoning as the blocks above: the Instagram worker is unrelated to the other scheduled jobs.
    try {
      await registerInstagramWorkerSchedule();
    } catch (error) {
      logger.error("Instagram worker schedule registration failed", {
        detail: describeFailureWithoutAddress(error),
      });
    }

    logger.info("Async worker runtime started", {
      runtimeName: serverEnv.runtimeName,
      appEnv: serverEnv.appEnv,
      workerRuntimeTarget: serverEnv.workerRuntimeTarget,
      workerDeployRef: serverEnv.workerDeployRef,
      nodeVersion: process.version,
      queueNames: bundles.map((bundle) => bundle.queueName),
      concurrency,
    });
  };

  const stop = async (): Promise<void> => {
    const shutdownResults = await Promise.allSettled(
      bundles.map(async (bundle) => {
        await bundle.queueEvents.close();
        await bundle.worker.close();
      }),
    );

    for (const result of shutdownResults) {
      if (result.status === "rejected") {
        logger.warn("Async worker runtime close warning", {
          detail: describeFailureWithoutAddress(result.reason),
        });
      }
    }

    for (const connection of connections) {
      connection.disconnect();
    }

    logger.info("Async worker runtime stopped", {
      queueNames: bundles.map((bundle) => bundle.queueName),
    });
  };

  return {
    start,
    stop,
  };
};
