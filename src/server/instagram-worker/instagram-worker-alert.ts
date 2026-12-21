import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/instagram-worker/instagram-worker-alert");

import { and, eq, isNotNull, sql } from "drizzle-orm";
import { logger } from "@/lib/logger";
import type { Database } from "@/server/db/client";
import { instagramWorkerAlert, type instagramWorkerAlertCauseEnum } from "@/server/db/schema";
import {
  alertSince,
  instagramWorkerAlertEmail,
  type InstagramWorkerAlertDetails,
} from "@/server/instagram-worker/instagram-worker-alert-text";
import { listInstagramAlertRecipients } from "@/server/instagram-worker/instagram-worker-alert-recipients";
import {
  isEmptyRun,
  readNewestFinishedRuns,
  readNewestRunStartedAt,
} from "@/server/instagram-worker/instagram-worker-run-store";
import {
  resolveBaseUrl,
  sendInstagramWorkerAlertEmail,
} from "@/server/notifications/notification-email";
import { captureInstagramWorkerProblem } from "@/server/observability/worker-sentry";

export const STALE_RUN_AFTER_MS = 17 * 60 * 60 * 1000;
export const EMPTY_RUN_STREAK = 3;

type InstagramWorkerAlertCause = (typeof instagramWorkerAlertCauseEnum.enumValues)[number];

// One statement is the claim to send: a cause already raised comes back with no row, so each cause is emailed once until it clears (Rule 25).
export const raiseInstagramWorkerAlert = async (
  db: Database,
  cause: InstagramWorkerAlertCause,
  since: Date,
  now: Date,
): Promise<boolean> => {
  const raised = await db
    .insert(instagramWorkerAlert)
    .values({ id: 1, cause, since, alertedAt: now })
    .onConflictDoUpdate({
      target: instagramWorkerAlert.id,
      set: {
        cause: sql`excluded."cause"`,
        since: sql`excluded."since"`,
        alertedAt: sql`excluded."alerted_at"`,
      },
      setWhere: sql`${instagramWorkerAlert.cause} IS DISTINCT FROM excluded."cause"`,
    })
    .returning({ id: instagramWorkerAlert.id });
  return raised.length > 0;
};

export const clearInstagramWorkerAlert = async (db: Database): Promise<void> => {
  await db
    .update(instagramWorkerAlert)
    .set({ cause: null, since: null, alertedAt: null })
    .where(and(eq(instagramWorkerAlert.id, 1), isNotNull(instagramWorkerAlert.cause)));
};

const sendAlertToEachRecipient = async (
  db: Database,
  details: InstagramWorkerAlertDetails,
  runId: string | null,
): Promise<void> => {
  const { subject, body } = instagramWorkerAlertEmail(details, resolveBaseUrl());
  const recipients = await listInstagramAlertRecipients(db);

  for (const { id, email } of recipients) {
    try {
      await sendInstagramWorkerAlertEmail({ toEmail: email, recipientId: id, subject, body });
    } catch (error: unknown) {
      const errorName = error instanceof Error ? error.name : "UnknownError";
      logger.error("instagram.worker.alert_email_failed", { recipientId: id, error: errorName });
      captureInstagramWorkerProblem({ kind: "alert_email_failed", level: "error", runId });
    }
  }
};

export const raiseAndEmailInstagramWorkerAlert = async (
  db: Database,
  details: InstagramWorkerAlertDetails,
  now: Date,
  runId: string | null,
): Promise<boolean> => {
  const isNewCause = await raiseInstagramWorkerAlert(db, details.cause, alertSince(details), now);
  if (!isNewCause) return false;

  await sendAlertToEachRecipient(db, details, runId);
  return true;
};

export const alertIfInstagramWorkerStale = async (db: Database, now: Date): Promise<boolean> => {
  const newest = await readNewestRunStartedAt(db);
  if (newest === null) return false;

  const isStale = now.getTime() - newest.getTime() > STALE_RUN_AFTER_MS;
  if (!isStale) return false;

  captureInstagramWorkerProblem({ kind: "stale_run", level: "warning", runId: null });
  await raiseAndEmailInstagramWorkerAlert(
    db,
    { cause: "stale_run", newestRunStartedAt: newest },
    now,
    null,
  );
  return true;
};

export const alertIfInstagramWorkerRunsEmpty = async (
  db: Database,
  now: Date,
  runId: string,
): Promise<boolean> => {
  const runs = await readNewestFinishedRuns(db, EMPTY_RUN_STREAK);
  const [newest, middle, oldest] = runs;
  if (!newest || !middle || !oldest) return false;
  if (!runs.every(isEmptyRun)) return false;

  captureInstagramWorkerProblem({ kind: "empty_runs", level: "warning", runId });
  const runStartedAts: [Date, Date, Date] = [oldest.startedAt, middle.startedAt, newest.startedAt];
  await raiseAndEmailInstagramWorkerAlert(db, { cause: "empty_runs", runStartedAts }, now, runId);
  return true;
};
