/**
 * Sentry for the Railway worker runtime.
 *
 * `src/instrumentation.ts` loads only the server and edge configs under Next.js.
 * Next loads `src/instrumentation-client.ts` directly. This file initialises Sentry for
 * the worker process, which runs the retention purge and every notification job.
 *
 * This imports `@sentry/node`, NOT `@sentry/nextjs`. In a bare Node process `@sentry/nextjs`
 * resolves to its browser build (verified: it exports `ErrorBoundary` and `showReportDialog`, and
 * has no `getClient`), so its `init` would install a browser transport with no Node integrations
 * and no uncaught-exception handler — reporting success while capturing nothing.
 */

import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/observability/worker-sentry");

import * as Sentry from "@sentry/node";
import { serverEnv } from "@/config/env.server";
import { logger } from "@/lib/logger";
import { SENTRY_COLLECTED_DATA } from "@/lib/observability/sentry-collected-data";
import { scrubSentryBreadcrumb, scrubSentryEvent } from "@/lib/observability/scrub-sentry-event";
import type {
  AsyncJobName,
  AsyncQueueName,
  CompetitionSearchSyncPayload,
} from "@/server/async/contracts";
import type { EmailFailureClass } from "@/server/email/send-failure";

export const initializeWorkerSentry = (): void => {
  const dsn = serverEnv.sentryDsn;

  if (!dsn) {
    logger.info("Worker Sentry disabled", { reason: "SENTRY_DSN is not configured" });
    return;
  }

  Sentry.init({
    dsn,
    environment: serverEnv.appEnv,
    tracesSampler: () => 0,
    traceLifecycle: "static",
    attachStacktrace: false,
    dataCollection: SENTRY_COLLECTED_DATA,
    beforeSend: scrubSentryEvent,
    beforeSendTransaction: scrubSentryEvent,
    beforeBreadcrumb: scrubSentryBreadcrumb,
  });

  logger.info("Worker Sentry initialized", { appEnv: serverEnv.appEnv });
};

const WORKER_SENTRY_FLUSH_TIMEOUT_MS = 2000;

export const flushWorkerSentry = async (): Promise<void> => {
  if (!serverEnv.sentryDsn) {
    return;
  }

  const allReportsSent = await Sentry.flush(WORKER_SENTRY_FLUSH_TIMEOUT_MS).catch(() => false);

  if (!allReportsSent) {
    logger.warn("Worker reports were not sent before the end");
  }
};

export type WorkerSelfCheckName = "postgres" | "database_identity" | "redis" | "meilisearch" | "r2";

/**
 * Reports a check of the worker's own settings that failed. The log line is written with or without
 * Sentry. `failure` must already be free of any connection address or secret.
 */
export const reportWorkerSelfCheckFailure = (report: {
  check: WorkerSelfCheckName;
  failure: string | undefined;
}): void => {
  const { check, failure } = report;

  logger.error("worker.self_check.failed", { check, failure });

  if (!serverEnv.sentryDsn) {
    return;
  }

  Sentry.withScope((scope) => {
    // The breadcrumbs of the process's outgoing requests name the hosts of the services it calls.
    scope.addEventProcessor((event) => ({ ...event, breadcrumbs: undefined }));
    Sentry.captureMessage(`worker_self_check_${check}`, {
      level: "error",
      tags: { workerSelfCheck: check },
      extra: { failure },
    });
  });
};

export type RetentionPurgeStepName =
  | "host_trust_removals"
  | "organization_email_challenges"
  | "takedown_requester_emails"
  | "registrant_reminders"
  | "unnamed_repost_drafts"
  | "connected_apps"
  | "instagram_worker_stale_check"
  | "storage_check"
  | "reading_documents"
  | "poster_images"
  | "guidebook_files"
  | "claim_documents"
  | "payment_proofs"
  | "registration_documents";

type RetentionPurgeStepFailure = { step: RetentionPurgeStepName } & (
  | { failure: string }
  | { failedCount: number }
);

/**
 * Reports a failed step of the retention purge. The job goes on past such a step, so no job failure
 * carries it to Sentry. `failure` must already be free of any connection address or secret.
 */
export const reportRetentionPurgeStepFailure = (report: RetentionPurgeStepFailure): void => {
  const { step, ...detail } = report;

  if (!serverEnv.sentryDsn) {
    // Outside local and test a missing DSN would hide the failure, so the log carries it.
    if (serverEnv.appEnv !== "local" && serverEnv.appEnv !== "test") {
      logger.error("retention.purge.step_failure_not_reported", { step, ...detail });
    }
    return;
  }

  Sentry.withScope((scope) => {
    // The breadcrumbs of the process's outgoing requests name the hosts and keys the purge works on.
    scope.addEventProcessor((event) => ({ ...event, breadcrumbs: undefined }));
    Sentry.captureMessage(`retention_purge_${step}`, {
      level: "error",
      tags: { retentionPurgeStep: step },
      extra: detail,
    });
  });
};

/**
 * Reports a search update that its job skipped. The job ends as a success, so no job failure carries
 * it to Sentry.
 */
export const captureSkippedSearchSync = (skipped: CompetitionSearchSyncPayload): void => {
  const { competitionId, action } = skipped;

  if (!serverEnv.sentryDsn) {
    if (serverEnv.appEnv !== "local" && serverEnv.appEnv !== "test") {
      logger.error("competition-search-sync.skip_not_reported", { competitionId, action });
    }
    return;
  }

  Sentry.captureMessage("competition_search_sync_skipped", {
    level: "warning",
    tags: { searchSyncAction: action },
    extra: { competitionId, action },
  });
};

type WorkerJobFailure = {
  queueName: AsyncQueueName;
  jobName: AsyncJobName;
  jobId: string;
  attemptsMade: number;
  attemptsPlanned: number;
  error: unknown;
  emailFailureClass?: EmailFailureClass;
};

/**
 * Reports a job that has exhausted every attempt.
 *
 * BullMQ catches whatever a processor throws, so an initialized SDK alone would never see a job
 * failure — only a crash of the process itself. Intermediate retries are deliberately not reported:
 * a job that fails once and succeeds on retry is working as designed, and paging on it would train
 * the alert away.
 */
export const captureWorkerJobFailure = (failure: WorkerJobFailure): void => {
  if (!serverEnv.sentryDsn) {
    return;
  }

  Sentry.captureException(failure.error, {
    tags: {
      queueName: failure.queueName,
      jobName: failure.jobName,
      // A tag rather than an extra, so an operator can filter the alert stream down to the
      // failures that no retry will clear.
      ...(failure.emailFailureClass ? { emailFailureClass: failure.emailFailureClass } : {}),
    },
    extra: {
      jobId: failure.jobId,
      attemptsMade: failure.attemptsMade,
      attemptsPlanned: failure.attemptsPlanned,
    },
  });
};

export type InstagramWorkerProblemKind =
  | "config_missing"
  | "token_refused"
  | "key_refused"
  | "model_refused"
  | "reading_unavailable"
  | "actor_refused"
  | "account_unreadable"
  | "readings_failed"
  | "call_cap_reached"
  | "stale_run"
  | "empty_runs"
  | "alert_email_failed"
  | "draft_expiry_failed"
  | "seen_purge_failed"
  | "draft_purge_failed";

/**
 * Reports a problem of an Instagram worker run that the run handled itself, so no job failure carries
 * it to Sentry. It names the kind, the run and at most a promo account, and nothing a post or a setting holds.
 */
export const captureInstagramWorkerProblem = (problem: {
  kind: InstagramWorkerProblemKind;
  level: "error" | "warning";
  runId: string | null;
  account?: string;
}): void => {
  const { kind, level, runId, account } = problem;

  if (!serverEnv.sentryDsn) {
    // Outside local and test a missing DSN would hide every alert of the worker, so the log carries it.
    if (serverEnv.appEnv !== "local" && serverEnv.appEnv !== "test") {
      logger.error("instagram.worker.problem_not_reported", { kind, runId });
    }
    return;
  }

  Sentry.captureMessage(`instagram_worker_${kind}`, {
    level,
    tags: { instagramWorkerProblem: kind },
    extra: account === undefined ? { runId } : { runId, account },
  });
};
