import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/instagram-worker/instagram-worker-run-service");

import { serverEnv } from "@/config/env.server";
import { logger } from "@/lib/logger";
import type { Database } from "@/server/db/client";
import { INSTAGRAM_WORKER_USER_ID } from "@/server/instagram-worker/instagram-worker-account";
import {
  alertIfInstagramWorkerRunsEmpty,
  alertIfInstagramWorkerStale,
  clearInstagramWorkerAlert,
  raiseAndEmailInstagramWorkerAlert,
} from "@/server/instagram-worker/instagram-worker-alert";
import type { InstagramWorkerAlertDetails } from "@/server/instagram-worker/instagram-worker-alert-text";
import { readInstagramWorkerConfig } from "@/server/instagram-worker/instagram-worker-config";
import {
  finishInstagramWorkerRun,
  startInstagramWorkerRun,
  type FinishedInstagramWorkerRunOutcome,
} from "@/server/instagram-worker/instagram-worker-run-store";
import {
  fetchRecentInstagramMedia,
  InstagramGraphError,
  type InstagramGraphCredentials,
} from "@/server/instagram-worker/instagram-graph-client";
import { PROMO_INSTAGRAM_ACCOUNTS } from "@/server/instagram-worker/instagram-promo-accounts";
import {
  readAndRecordPromoPost,
  type PromoPostResult,
  type RunStopReason,
} from "@/server/instagram-worker/instagram-promo-post";
import { captureInstagramWorkerProblem } from "@/server/observability/worker-sentry";
import { OperatorActorError, resolvePlatformOpsActor } from "@/server/platform-ops/operator-actor";

export type InstagramWorkerRunSummary = {
  runId: string;
  outcome: FinishedInstagramWorkerRunOutcome;
  newPosts: number;
  drafts: number;
  outcomes: OutcomeCounts;
};

type PromoAccount = (typeof PROMO_INSTAGRAM_ACCOUNTS)[number];
type RecordedOutcome = Extract<PromoPostResult, { kind: "recorded" }>["outcome"];
export type OutcomeCounts = Partial<Record<RecordedOutcome, number>>;
type StopAlertCause = "token_refused" | "key_refused" | "readings_failed";

type RunContext = {
  db: Database;
  now: Date;
  runId: string;
  credentials: InstagramGraphCredentials;
};

type RunTally = {
  newPosts: number;
  drafts: number;
  finishedReadings: number;
  failedReadings: number;
  unreadableAccounts: number;
  outcomes: OutcomeCounts;
};

// A stop with no outcome is the call cap: the readings end, and the outcome comes from the tally.
type RunStop = {
  outcome: FinishedInstagramWorkerRunOutcome | null;
  alertCause: StopAlertCause | null;
};

type RunEnd = {
  outcome: FinishedInstagramWorkerRunOutcome;
  alertDetails: InstagramWorkerAlertDetails | null;
};

const CALL_CAP_STOP: RunStop = { outcome: null, alertCause: null };

const STOP_BY_REASON: Record<RunStopReason, RunStop> = {
  key_refused: { outcome: "key_refused", alertCause: "key_refused" },
  token_refused: { outcome: "token_refused", alertCause: "token_refused" },
  model_refused: { outcome: "failed", alertCause: "readings_failed" },
  reading_unavailable: { outcome: "failed", alertCause: null },
  actor_refused: { outcome: "failed", alertCause: null },
};

const DRAFT_OUTCOMES: readonly RecordedOutcome[] = [
  "draft_created",
  "borderline_draft",
  "below_bar_draft",
  "no_image_draft",
];
const UNREAD_OUTCOMES: readonly RecordedOutcome[] = ["carousel", "video"];

const newRunTally = (): RunTally => ({
  newPosts: 0,
  drafts: 0,
  finishedReadings: 0,
  failedReadings: 0,
  unreadableAccounts: 0,
  outcomes: {},
});

const stopTheRunFor = (reason: RunStopReason, runId: string): RunStop => {
  logger.warn("instagram.worker.run_stopped", { runId, reason });
  captureInstagramWorkerProblem({ kind: reason, level: "error", runId });
  return STOP_BY_REASON[reason];
};

const stopTheRunAtTheCallCap = (runId: string): RunStop => {
  logger.warn("instagram.worker.call_cap_reached", { runId });
  captureInstagramWorkerProblem({ kind: "call_cap_reached", level: "warning", runId });
  return CALL_CAP_STOP;
};

const countRecordedPost = (outcome: RecordedOutcome, tally: RunTally): void => {
  tally.newPosts += 1;
  tally.outcomes[outcome] = (tally.outcomes[outcome] ?? 0) + 1;

  if (DRAFT_OUTCOMES.includes(outcome)) {
    tally.drafts += 1;
    tally.finishedReadings += 1;
    return;
  }
  if (outcome === "reading_failed") {
    tally.failedReadings += 1;
    return;
  }
  if (!UNREAD_OUTCOMES.includes(outcome)) {
    tally.finishedReadings += 1;
  }
};

const handlePostResult = (
  result: PromoPostResult,
  run: RunContext,
  tally: RunTally,
): RunStop | null => {
  switch (result.kind) {
    case "too_old":
    case "already_claimed":
      return null;
    case "cap_reached":
      tally.newPosts += 1;
      return stopTheRunAtTheCallCap(run.runId);
    case "run_stopped":
      tally.newPosts += 1;
      return stopTheRunFor(result.reason, run.runId);
    case "recorded":
      countRecordedPost(result.outcome, tally);
      return null;
  }
};

const recordUnreadableAccount = (
  error: unknown,
  account: PromoAccount,
  runId: string,
  tally: RunTally,
): void => {
  const errorKind = error instanceof InstagramGraphError ? error.kind : "failed";
  logger.warn("instagram.worker.account_unreadable", { runId, account, errorKind });
  captureInstagramWorkerProblem({ kind: "account_unreadable", level: "warning", runId, account });
  tally.unreadableAccounts += 1;
};

const readOnePromoAccount = async (
  account: PromoAccount,
  run: RunContext,
  tally: RunTally,
): Promise<RunStop | null> => {
  let posts;
  try {
    posts = await fetchRecentInstagramMedia(account, run.credentials);
  } catch (error: unknown) {
    if (error instanceof InstagramGraphError && error.kind === "token_refused") {
      return stopTheRunFor("token_refused", run.runId);
    }
    recordUnreadableAccount(error, account, run.runId, tally);
    return null;
  }

  for (const post of posts) {
    const result = await readAndRecordPromoPost(post, account, {
      db: run.db,
      now: run.now,
      credentials: run.credentials,
    });
    const stop = handlePostResult(result, run, tally);
    if (stop) return stop;
  }
  return null;
};

const readPromoAccountsInOrder = async (
  run: RunContext,
  tally: RunTally,
): Promise<RunStop | null> => {
  for (const account of PROMO_INSTAGRAM_ACCOUNTS) {
    const stop = await readOnePromoAccount(account, run, tally);
    if (stop) return stop;
  }
  return null;
};

const everyReadingFailed = (tally: RunTally): boolean =>
  tally.failedReadings > 0 && tally.finishedReadings === 0;

const outcomeWithoutStop = (tally: RunTally, runId: string): FinishedInstagramWorkerRunOutcome => {
  if (everyReadingFailed(tally)) {
    captureInstagramWorkerProblem({ kind: "readings_failed", level: "warning", runId });
    return "failed";
  }
  return tally.unreadableAccounts > 0 ? "failed" : "completed";
};

const endOfReadings = (stop: RunStop | null, run: RunContext, tally: RunTally): RunEnd => {
  if (stop?.outcome) {
    const alertDetails = stop.alertCause
      ? ({ cause: stop.alertCause, runStartedAt: run.now } as const)
      : null;
    return { outcome: stop.outcome, alertDetails };
  }
  return { outcome: outcomeWithoutStop(tally, run.runId), alertDetails: null };
};

const workerActorIsAccepted = async (db: Database, runId: string): Promise<boolean> => {
  try {
    await db.transaction(async (tx) => {
      await resolvePlatformOpsActor(tx, INSTAGRAM_WORKER_USER_ID);
    });
    return true;
  } catch (error: unknown) {
    if (!(error instanceof OperatorActorError)) throw error;
    captureInstagramWorkerProblem({ kind: "actor_refused", level: "error", runId });
    return false;
  }
};

const decideRunEnd = async (
  db: Database,
  now: Date,
  runId: string,
  tally: RunTally,
): Promise<RunEnd> => {
  const config = readInstagramWorkerConfig(serverEnv);
  if (!config.ok) {
    captureInstagramWorkerProblem({ kind: "config_missing", level: "error", runId });
    const alertDetails = {
      cause: "config_missing",
      runStartedAt: now,
      problemKeys: config.problemKeys,
    } as const;
    return { outcome: "config_missing", alertDetails };
  }

  if (!(await workerActorIsAccepted(db, runId))) {
    return { outcome: "failed", alertDetails: null };
  }

  const run = { db, now, runId, credentials: config.credentials };
  const stop = await readPromoAccountsInOrder(run, tally);
  return endOfReadings(stop, run, tally);
};

const finishRunAndReturnEnd = async (
  db: Database,
  now: Date,
  runId: string,
  tally: RunTally,
): Promise<RunEnd> => {
  try {
    const end = await decideRunEnd(db, now, runId, tally);
    const counts = { outcome: end.outcome, newPosts: tally.newPosts, drafts: tally.drafts };
    await finishInstagramWorkerRun(db, runId, counts, new Date());
    return end;
  } catch (error: unknown) {
    const counts = { outcome: "failed", newPosts: tally.newPosts, drafts: tally.drafts } as const;
    await finishInstagramWorkerRun(db, runId, counts, new Date());
    throw error;
  }
};

const raiseOrClearAlert = async (
  db: Database,
  now: Date,
  runId: string,
  end: RunEnd,
): Promise<void> => {
  if (end.alertDetails) {
    await raiseAndEmailInstagramWorkerAlert(db, end.alertDetails, now, runId);
    return;
  }
  if (await alertIfInstagramWorkerRunsEmpty(db, now, runId)) return;
  if (end.outcome === "completed") {
    await clearInstagramWorkerAlert(db);
  }
};

/**
 * Runs one pass of the Instagram worker: it checks the settings and the worker account, reads the
 * promo accounts, hands each post to readAndRecordPromoPost, records the run and raises or clears
 * the alert. It logs no caption, no setting value and no link of a post, and stores no caption and
 * no setting value.
 */
export const runInstagramWorker = async (
  db: Database,
  now: Date,
): Promise<InstagramWorkerRunSummary> => {
  await alertIfInstagramWorkerStale(db, now);

  const runId = await startInstagramWorkerRun(db, now);
  const tally = newRunTally();
  const end = await finishRunAndReturnEnd(db, now, runId, tally);
  await raiseOrClearAlert(db, now, runId, end);

  return {
    runId,
    outcome: end.outcome,
    newPosts: tally.newPosts,
    drafts: tally.drafts,
    outcomes: tally.outcomes,
  };
};
