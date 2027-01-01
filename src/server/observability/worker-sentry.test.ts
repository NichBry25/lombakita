// @vitest-environment node

import { scrubSentryEvent, scrubSentryBreadcrumb } from "@/lib/observability/scrub-sentry-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/server/runtime/assert-server-only", () => ({ assertServerOnly: vi.fn() }));
vi.mock("@/lib/logger", () => ({ logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() } }));

const { initMock, flushMock, captureExceptionMock, captureMessageMock, addEventProcessorMock } =
  vi.hoisted(() => ({
    addEventProcessorMock: vi.fn(),
    initMock: vi.fn(),
    flushMock: vi.fn(),
    captureExceptionMock: vi.fn(),
    captureMessageMock: vi.fn(),
  }));
vi.mock("@sentry/node", () => ({
  init: (options: Record<string, unknown>) => initMock({ ...options }),
  flush: flushMock,
  captureException: captureExceptionMock,
  captureMessage: captureMessageMock,
  withScope: (run: (scope: { addEventProcessor: typeof addEventProcessorMock }) => void) =>
    run({ addEventProcessor: addEventProcessorMock }),
}));

const { serverEnvMock } = vi.hoisted(() => ({
  serverEnvMock: { sentryDsn: undefined as string | undefined, appEnv: "preview" as string },
}));
vi.mock("@/config/env.server", () => ({ serverEnv: serverEnvMock }));

import { logger } from "@/lib/logger";
import { SENTRY_COLLECTED_DATA } from "@/lib/observability/sentry-collected-data";
import { describeFailureWithoutAddress } from "@/server/observability/describe-failure-without-address";
import {
  captureInstagramWorkerProblem,
  captureSkippedSearchSync,
  captureWorkerJobFailure,
  flushWorkerSentry,
  initializeWorkerSentry,
  reportRetentionPurgeStepFailure,
  reportWorkerSelfCheckFailure,
} from "@/server/observability/worker-sentry";

const failure = {
  queueName: "infrastructure",
  jobName: "retention.purge",
  jobId: "job_1",
  attemptsMade: 3,
  attemptsPlanned: 3,
  error: new Error("purge failed"),
} as Parameters<typeof captureWorkerJobFailure>[0];

describe("worker Sentry", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    serverEnvMock.sentryDsn = undefined;
    serverEnvMock.appEnv = "preview";
    flushMock.mockResolvedValue(true);
  });

  it("does not initialize when SENTRY_DSN is absent", () => {
    initializeWorkerSentry();

    expect(initMock).not.toHaveBeenCalled();
  });

  it("sends nothing without a DSN and waits at most 2000 milliseconds with one", async () => {
    await flushWorkerSentry();

    expect(flushMock).not.toHaveBeenCalled();

    serverEnvMock.sentryDsn = "https://key@o1.ingest.sentry.io/2";
    await flushWorkerSentry();

    expect(flushMock).toHaveBeenCalledExactlyOnceWith(2_000);
  });

  it("warns once when the reports were not sent, without the DSN or the failure text", async () => {
    serverEnvMock.sentryDsn = "https://key@o1.ingest.sentry.io/2";

    await flushWorkerSentry();

    expect(logger.warn).not.toHaveBeenCalled();

    const unsentFlushes = [
      async () => false,
      async () => Promise.reject(new Error("connect ECONNREFUSED 10.20.30.41:443")),
    ];
    for (const unsentFlush of unsentFlushes) {
      vi.clearAllMocks();
      flushMock.mockImplementationOnce(unsentFlush);

      await expect(flushWorkerSentry()).resolves.toBeUndefined();

      expect(logger.warn).toHaveBeenCalledExactlyOnceWith(
        "Worker reports were not sent before the end",
      );
    }
  });

  it("initializes with the environment tag so preview and production events are separable", () => {
    serverEnvMock.sentryDsn = "https://key@o1.ingest.sentry.io/2";
    serverEnvMock.appEnv = "production";

    initializeWorkerSentry();

    expect(initMock).toHaveBeenCalledWith(
      expect.objectContaining({
        dsn: "https://key@o1.ingest.sentry.io/2",
        environment: "production",
      }),
    );
  });

  it("initializes with all scrub callbacks and refuses inherited trace sampling", () => {
    serverEnvMock.sentryDsn = "https://fixture@example.invalid/1";
    initializeWorkerSentry();
    expect(initMock).toHaveBeenCalledTimes(1);
    const options = initMock.mock.calls[0]![0];
    expect(options.environment).toBe("preview");
    expect(options.beforeSend).toBe(scrubSentryEvent);
    expect(options.beforeSendTransaction).toBe(scrubSentryEvent);
    expect(options.beforeBreadcrumb).toBe(scrubSentryBreadcrumb);
    expect(options.tracesSampler).toBeTypeOf("function");
    expect(options.tracesSampler()).toBe(0);
    expect(options.tracesSampler({ parentSampled: true })).toBe(0);
    expect(options.tracesSampleRate).toBeUndefined();
    expect(options.dataCollection).toBe(SENTRY_COLLECTED_DATA);
    expect(options.traceLifecycle).toBe("static");
    expect(options.attachStacktrace).toBe(false);
    expect(options.integrations ?? []).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ name: expect.stringMatching(/replay/i) })]),
    );
  });

  it("reports a job failure with queue, job and attempt context", () => {
    serverEnvMock.sentryDsn = "https://key@o1.ingest.sentry.io/2";

    captureWorkerJobFailure(failure);

    expect(captureExceptionMock).toHaveBeenCalledWith(
      failure.error,
      expect.objectContaining({
        tags: { queueName: "infrastructure", jobName: "retention.purge" },
        extra: { jobId: "job_1", attemptsMade: 3, attemptsPlanned: 3 },
      }),
    );
  });

  it("stays silent when Sentry is unconfigured, so the worker never reports into a void", () => {
    captureWorkerJobFailure(failure);

    expect(captureExceptionMock).not.toHaveBeenCalled();
  });

  it("reports an Instagram worker problem as a message tagged with its kind, with the run and the account only", () => {
    serverEnvMock.sentryDsn = "https://key@o1.ingest.sentry.io/2";

    captureInstagramWorkerProblem({ kind: "token_refused", level: "error", runId: "run_1" });

    expect(captureMessageMock).toHaveBeenCalledTimes(1);
    expect(captureMessageMock).toHaveBeenCalledWith("instagram_worker_token_refused", {
      level: "error",
      tags: { instagramWorkerProblem: "token_refused" },
      extra: { runId: "run_1" },
    });

    captureInstagramWorkerProblem({
      kind: "account_unreadable",
      level: "warning",
      runId: "run_2",
      account: "infolomba",
    });

    expect(captureMessageMock).toHaveBeenCalledWith("instagram_worker_account_unreadable", {
      level: "warning",
      tags: { instagramWorkerProblem: "account_unreadable" },
      extra: { runId: "run_2", account: "infolomba" },
    });
  });

  it("logs a failed self check and sends it to Sentry tagged with the check", () => {
    serverEnvMock.sentryDsn = "https://key@o1.ingest.sentry.io/2";

    reportWorkerSelfCheckFailure({ check: "r2", failure: "NotFound" });

    expect(logger.error).toHaveBeenCalledWith("worker.self_check.failed", {
      check: "r2",
      failure: "NotFound",
    });
    expect(captureMessageMock).toHaveBeenCalledTimes(1);
    expect(captureMessageMock).toHaveBeenCalledWith("worker_self_check_r2", {
      level: "error",
      tags: { workerSelfCheck: "r2" },
      extra: { failure: "NotFound" },
    });
  });

  it("reports a failed clean-up step without an address or a key", () => {
    serverEnvMock.sentryDsn = "https://key@o1.ingest.sentry.io/2";
    const error = new Error(
      "connect ECONNREFUSED storage.internal.invalid:443 payment-proofs/comp_1/pay_1/file_1",
    );

    reportRetentionPurgeStepFailure({
      step: "payment_proofs",
      failure: describeFailureWithoutAddress(error),
    });

    expect(captureMessageMock).toHaveBeenCalledExactlyOnceWith("retention_purge_payment_proofs", {
      level: "error",
      tags: { retentionPurgeStep: "payment_proofs" },
      extra: { failure: "Error" },
    });
    const sent = JSON.stringify(captureMessageMock.mock.calls);
    expect(sent).not.toContain("storage.internal.invalid");
    expect(sent).not.toContain("payment-proofs/");

    const dropBreadcrumbs = addEventProcessorMock.mock.calls[0]![0] as (event: {
      breadcrumbs?: unknown[];
    }) => { breadcrumbs?: unknown[] };
    expect(dropBreadcrumbs({ breadcrumbs: [{ data: {} }] }).breadcrumbs).toBeUndefined();

    vi.clearAllMocks();
    serverEnvMock.sentryDsn = undefined;
    serverEnvMock.appEnv = "production";
    reportRetentionPurgeStepFailure({ step: "claim_documents", failedCount: 2 });

    expect(logger.error).toHaveBeenCalledExactlyOnceWith(
      "retention.purge.step_failure_not_reported",
      { step: "claim_documents", failedCount: 2 },
    );

    vi.clearAllMocks();
    for (const quietEnv of ["local", "test"]) {
      serverEnvMock.appEnv = quietEnv;
      reportRetentionPurgeStepFailure({ step: "claim_documents", failedCount: 2 });
    }

    expect(logger.error).not.toHaveBeenCalled();
    expect(captureMessageMock).not.toHaveBeenCalled();
  });

  it("reports a skipped search update as a warning with its action and competition id", () => {
    serverEnvMock.sentryDsn = "https://key@o1.ingest.sentry.io/2";

    captureSkippedSearchSync({ competitionId: "comp_1", action: "upsert" });

    expect(captureMessageMock).toHaveBeenCalledTimes(1);
    expect(captureMessageMock).toHaveBeenCalledWith("competition_search_sync_skipped", {
      level: "warning",
      tags: { searchSyncAction: "upsert" },
      extra: { competitionId: "comp_1", action: "upsert" },
    });
  });

  it("logs a skipped search update as an error without Sentry, except in local and test", () => {
    serverEnvMock.appEnv = "production";

    captureSkippedSearchSync({ competitionId: "comp_1", action: "upsert" });

    expect(logger.error).toHaveBeenCalledTimes(1);
    expect(logger.error).toHaveBeenCalledWith("competition-search-sync.skip_not_reported", {
      competitionId: "comp_1",
      action: "upsert",
    });

    vi.clearAllMocks();
    for (const quietEnv of ["local", "test"]) {
      serverEnvMock.appEnv = quietEnv;
      captureSkippedSearchSync({ competitionId: "comp_1", action: "upsert" });
    }

    expect(logger.error).not.toHaveBeenCalled();
    expect(captureMessageMock).not.toHaveBeenCalled();
  });

  it("logs at error level when Sentry is not set up outside local and test, and stays quiet in local and test", () => {
    serverEnvMock.appEnv = "production";

    captureInstagramWorkerProblem({ kind: "token_refused", level: "error", runId: "run_1" });

    expect(logger.error).toHaveBeenCalledTimes(1);
    expect(logger.error).toHaveBeenCalledWith("instagram.worker.problem_not_reported", {
      kind: "token_refused",
      runId: "run_1",
    });
    expect(captureMessageMock).not.toHaveBeenCalled();

    vi.clearAllMocks();
    for (const quietEnv of ["local", "test"]) {
      serverEnvMock.appEnv = quietEnv;
      captureInstagramWorkerProblem({ kind: "token_refused", level: "error", runId: "run_1" });
    }

    expect(logger.error).not.toHaveBeenCalled();
    expect(captureMessageMock).not.toHaveBeenCalled();
  });
});
