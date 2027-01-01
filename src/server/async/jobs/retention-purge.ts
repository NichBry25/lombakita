import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/async/jobs/retention-purge");

import type { Job } from "bullmq";
import { logger } from "@/lib/logger";
import { isR2Available } from "@/server/storage/r2.client";
import { ASYNC_JOB_NAMES, type RetentionPurgePayload } from "@/server/async/contracts";
import { getDb } from "@/server/db/client";
import { purgeExpiredConnectedAppRecords } from "@/server/connected-apps/connected-app-purge";
import { alertIfInstagramWorkerStale } from "@/server/instagram-worker/instagram-worker-alert";
import {
  expireUnreviewedInstagramWorkerDrafts,
  listDeletedInstagramWorkerDraftsDue,
  purgeDeletedInstagramWorkerDraft,
  purgeOldInstagramSeenPosts,
} from "@/server/instagram-worker/instagram-worker-draft-retention";
import { describeFailureWithoutAddress } from "@/server/observability/describe-failure-without-address";
import {
  captureInstagramWorkerProblem,
  reportRetentionPurgeStepFailure,
  type RetentionPurgeStepName,
} from "@/server/observability/worker-sentry";
import { purgeOrganizationEmailChallengesOlderThanADay } from "@/server/host-trust/organization-email-challenge-purge";
import { purgeExpiredHostTrustRemovals } from "@/server/host-trust/removed-host-identity";
import { purgeUnsentPaymentProofs } from "@/server/finance/payment-proof-purge";
import { purgeRegistrantRemindersDueMoreThanSevenDaysAgo } from "@/server/registrant-reminders/registrant-reminder-purge";
import {
  listCompetitionsDueForDocumentPurge,
  purgeDocumentsForCompetition,
} from "@/server/registration-documents/registration-document-service";
import { purgeUnusedClaimDocuments } from "@/server/reposts/repost-claim-purge";
import { purgeUnusedGuidebookFiles } from "@/server/reposts/repost-guidebook-purge";
import { purgeUnusedPosterImages } from "@/server/reposts/repost-poster-purge";
import { purgeStaleReadingDocuments } from "@/server/reposts/repost-reading-document-purge";
import { eraseDecidedTakedownRequesterEmails } from "@/server/reposts/repost-takedown-email-erase";
import { purgeAbandonedUnnamedRepostDrafts } from "@/server/reposts/repost-unnamed-draft-purge";

export type RetentionPurgeJob = Job<
  RetentionPurgePayload,
  void,
  typeof ASYNC_JOB_NAMES.retentionPurge
>;

type SweepOutcome = {
  competitionsDue: number;
  competitionsPurged: number;
  competitionsFailed: number;
};

const reportThrownStep = (step: RetentionPurgeStepName, error: unknown): void => {
  reportRetentionPurgeStepFailure({ step, failure: describeFailureWithoutAddress(error) });
};

const reportCountedFailures = (step: RetentionPurgeStepName, failedCount: number): void => {
  if (failedCount > 0) {
    reportRetentionPurgeStepFailure({ step, failedCount });
  }
};

/**
 * Runs one purge over every competition a due-list returns, isolating failures.
 *
 * A competition whose purge throws is logged and skipped rather than aborting the run: one
 * unreachable object must not stop every other competition's retention from being honoured, and
 * the next scheduled run picks it up again. This is why the job does not simply let the error
 * propagate to BullMQ's retry — a retry would re-run the competitions that already succeeded.
 */
const sweepDueCompetitions = async (
  label: string,
  due: string[],
  purge: (competitionId: string) => Promise<unknown>,
): Promise<SweepOutcome> => {
  let competitionsPurged = 0;
  let competitionsFailed = 0;

  for (const competitionId of due) {
    try {
      await purge(competitionId);
      competitionsPurged += 1;
    } catch (error: unknown) {
      competitionsFailed += 1;
      logger.error("retention.purge.competition_failed", {
        sweep: label,
        competitionId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  return { competitionsDue: due.length, competitionsPurged, competitionsFailed };
};

// The trust removal records live in the database alone, so they are purged whether or not storage is
// available. A failure is logged and reported, and never stops the competition sweeps.
const purgeExpiredTrustRemovalRecords = async (): Promise<void> => {
  try {
    const recordsPurged = await purgeExpiredHostTrustRemovals(getDb());
    logger.info("retention.purge.host_trust_removals_completed", { recordsPurged });
  } catch (error: unknown) {
    logger.error("retention.purge.host_trust_removals_failed", {
      error: error instanceof Error ? error.message : String(error),
    });
    reportThrownStep("host_trust_removals", error);
  }
};

// The organisation email code records live in the database alone, so they are purged whether or not
// storage is available. A failure is logged and reported, and never stops the other purges.
const purgeStaleOrganizationEmailChallenges = async (): Promise<void> => {
  try {
    const recordsPurged = await purgeOrganizationEmailChallengesOlderThanADay(getDb());
    logger.info("retention.purge.organization_email_challenges_completed", { recordsPurged });
  } catch (error: unknown) {
    logger.error("retention.purge.organization_email_challenges_failed", {
      error: error instanceof Error ? error.message : String(error),
    });
    reportThrownStep("organization_email_challenges", error);
  }
};

// The takedown request emails live in the database alone, so they are erased whether or not storage
// is available. A failure is logged and reported, and never stops the other purges.
const eraseDecidedTakedownRequestEmails = async (): Promise<void> => {
  try {
    const recordsErased = await eraseDecidedTakedownRequesterEmails(getDb(), new Date());
    logger.info("retention.purge.takedown_requester_emails_completed", { recordsErased });
  } catch (error: unknown) {
    logger.error("retention.purge.takedown_requester_emails_failed", {
      error: error instanceof Error ? error.message : String(error),
    });
    reportThrownStep("takedown_requester_emails", error);
  }
};

// The registrant reminder records live in the database alone, so they are purged whether or not
// storage is available. A failure is logged and reported, and never stops the other purges.
const purgeStaleRegistrantReminders = async (): Promise<void> => {
  try {
    const recordsPurged = await purgeRegistrantRemindersDueMoreThanSevenDaysAgo(getDb());
    logger.info("retention.purge.registrant_reminders_completed", { recordsPurged });
  } catch (error: unknown) {
    logger.error("retention.purge.registrant_reminders_failed", {
      error: error instanceof Error ? error.message : String(error),
    });
    reportThrownStep("registrant_reminders", error);
  }
};

// The unnamed repost drafts live in the database, so they are purged whether or not storage is
// available. A failure is logged and reported, and never stops the other purges.
const purgeUnnamedRepostDrafts = async (): Promise<void> => {
  try {
    const outcome = await purgeAbandonedUnnamedRepostDrafts(getDb(), new Date());
    logger.info("retention.purge.unnamed_repost_drafts_completed", outcome);
    reportCountedFailures("unnamed_repost_drafts", outcome.filesNotDeleted);
  } catch (error: unknown) {
    logger.error("retention.purge.unnamed_repost_drafts_failed", {
      error: error instanceof Error ? error.message : String(error),
    });
    reportThrownStep("unnamed_repost_drafts", error);
  }
};

// The records of connected apps live in the database alone, so they are purged whether or not storage
// is available. A failure is logged and reported, and never stops the other purges.
const purgeExpiredConnectedApps = async (): Promise<void> => {
  try {
    const outcome = await purgeExpiredConnectedAppRecords(getDb(), new Date());
    logger.info("retention.purge.connected_apps_completed", outcome);
  } catch (error: unknown) {
    logger.error("retention.purge.connected_apps_failed", {
      error: describeFailureWithoutAddress(error),
    });
    reportThrownStep("connected_apps", error);
  }
};

// The Instagram worker's stale alert lives in the database alone, so it is checked whether or not storage is available. A failure is logged and reported, and never stops the purges.
const alertStaleInstagramWorker = async (): Promise<void> => {
  try {
    const stale = await alertIfInstagramWorkerStale(getDb(), new Date());
    logger.info("retention.purge.instagram_worker_stale_check_completed", { stale });
  } catch (error: unknown) {
    logger.error("retention.purge.instagram_worker_stale_check_failed", {
      error: error instanceof Error ? error.message : String(error),
    });
    reportThrownStep("instagram_worker_stale_check", error);
  }
};

// The Instagram worker's drafts live in the database, so the ones left unpublished are deleted whether or not storage is available. A failure is logged, reported and never stops the other purges.
const expireInstagramWorkerDrafts = async (): Promise<void> => {
  try {
    const outcome = await expireUnreviewedInstagramWorkerDrafts(getDb(), new Date());
    logger.info("retention.purge.instagram_worker_drafts_expired", outcome);
    if (outcome.filesNotDeleted > 0) {
      captureInstagramWorkerProblem({ kind: "draft_expiry_failed", level: "error", runId: null });
    }
  } catch (error: unknown) {
    logger.error("retention.purge.instagram_worker_draft_expiry_failed", {
      error: error instanceof Error ? error.message : String(error),
    });
    captureInstagramWorkerProblem({ kind: "draft_expiry_failed", level: "error", runId: null });
  }
};

// The Instagram worker's record of seen posts lives in the database alone, so it is purged whether or not storage is available. A failure is logged, reported and never stops the other purges.
const purgeInstagramSeenPosts = async (): Promise<void> => {
  try {
    const rowsDeleted = await purgeOldInstagramSeenPosts(getDb(), new Date());
    logger.info("retention.purge.instagram_seen_posts_completed", { rowsDeleted });
  } catch (error: unknown) {
    logger.error("retention.purge.instagram_seen_posts_failed", {
      error: error instanceof Error ? error.message : String(error),
    });
    captureInstagramWorkerProblem({ kind: "seen_purge_failed", level: "error", runId: null });
  }
};

// The reader's documents live in storage, so this step runs only where storage is available. A
// failure is logged and reported, and never stops the other purges.
const purgeStaleReadingDocumentsInStorage = async (): Promise<void> => {
  try {
    const outcome = await purgeStaleReadingDocuments(new Date());
    logger.info("retention.purge.reading_documents_completed", {
      documentsDeleted: outcome.filesDeleted,
    });
    reportCountedFailures("reading_documents", outcome.filesNotDeleted);
  } catch (error: unknown) {
    logger.error("retention.purge.reading_documents_failed", {
      error: error instanceof Error ? error.message : String(error),
    });
    reportThrownStep("reading_documents", error);
  }
};

// The poster images sit in storage, so this step runs only where storage is available. A failure is
// logged and reported, and never stops the other purges.
const purgeUnusedPosterImagesInStorage = async (): Promise<void> => {
  try {
    const outcome = await purgeUnusedPosterImages(getDb(), new Date());
    logger.info("retention.purge.poster_images_completed", outcome);
    reportCountedFailures("poster_images", outcome.filesNotDeleted);
  } catch (error: unknown) {
    logger.error("retention.purge.poster_images_failed", {
      error: error instanceof Error ? error.message : String(error),
    });
    reportThrownStep("poster_images", error);
  }
};

// The guidebook files sit in storage, so this step runs only where storage is available. A failure is
// logged and reported, and never stops the other purges.
const purgeUnusedGuidebookFilesInStorage = async (): Promise<void> => {
  try {
    const outcome = await purgeUnusedGuidebookFiles(getDb(), new Date());
    logger.info("retention.purge.guidebook_files_completed", outcome);
    reportCountedFailures("guidebook_files", outcome.filesNotDeleted);
  } catch (error: unknown) {
    logger.error("retention.purge.guidebook_files_failed", {
      error: error instanceof Error ? error.message : String(error),
    });
    reportThrownStep("guidebook_files", error);
  }
};

// The claim documents sit in storage, so this step runs only where storage is available. A failure is
// logged and reported, and never stops the other purges.
const purgeUnusedClaimDocumentsInStorage = async (): Promise<void> => {
  try {
    const outcome = await purgeUnusedClaimDocuments(getDb(), new Date());
    logger.info("retention.purge.claim_documents_completed", outcome);
    reportCountedFailures("claim_documents", outcome.filesNotDeleted);
  } catch (error: unknown) {
    logger.error("retention.purge.claim_documents_failed", {
      error: error instanceof Error ? error.message : String(error),
    });
    reportThrownStep("claim_documents", error);
  }
};

// The transfer proofs sit in storage, so this step runs only where storage is available. A failure is
// logged and reported, and never stops the other purges.
const purgeUnsentPaymentProofsInStorage = async (): Promise<void> => {
  try {
    const outcome = await purgeUnsentPaymentProofs(getDb(), new Date());
    logger.info("retention.purge.payment_proofs_completed", outcome);
    reportCountedFailures("payment_proofs", outcome.filesNotDeleted);
  } catch (error: unknown) {
    logger.error("retention.purge.payment_proofs_failed", {
      error: error instanceof Error ? error.message : String(error),
    });
    reportThrownStep("payment_proofs", error);
  }
};

// The Instagram worker's deleted drafts keep posters in storage, so this step runs only where storage is available. A draft whose poster cannot be deleted is kept for the next run, and a failure is reported.
const purgeDeletedInstagramWorkerDraftsWithPosters = async (): Promise<void> => {
  try {
    const db = getDb();
    const now = new Date();
    const due = await listDeletedInstagramWorkerDraftsDue(db, now);
    const drafts = await sweepDueCompetitions("instagram_worker_drafts", due, (competitionId) =>
      purgeDeletedInstagramWorkerDraft(db, competitionId, now),
    );
    logger.info("retention.purge.instagram_worker_drafts_purged", drafts);
    if (drafts.competitionsFailed > 0) {
      captureInstagramWorkerProblem({ kind: "draft_purge_failed", level: "error", runId: null });
    }
  } catch (error: unknown) {
    logger.error("retention.purge.instagram_worker_draft_purge_failed", {
      error: error instanceof Error ? error.message : String(error),
    });
    captureInstagramWorkerProblem({ kind: "draft_purge_failed", level: "error", runId: null });
  }
};

// The sweep is the last step, so a failure to list what is due still fails the job. The report of the
// failed job is its one report, so the error carries no host name and no cause that could hold one.
const sweepDueRegistrationDocuments = async (): Promise<SweepOutcome> => {
  try {
    const documentsDue = await listCompetitionsDueForDocumentPurge();
    const documents = await sweepDueCompetitions(
      "registration_documents",
      documentsDue,
      purgeDocumentsForCompetition,
    );
    reportCountedFailures("registration_documents", documents.competitionsFailed);
    return documents;
  } catch (error: unknown) {
    throw new Error(`registration_documents: ${describeFailureWithoutAddress(error)}`);
  }
};

/**
 * The platform's retention sweep. Fires on a timer (never from a request) and reclaims
 * participant verification documents of every competition past its grace window — students'
 * identity documents, whose whole retention argument is that holding them after they stop being
 * evidence is a liability. Competition submissions are never reclaimed: an entry is kept forever.
 *
 * It is a no-op when nothing is due, so the daily run is cheap on an idle platform. Before the
 * sweep, and before the storage check, it runs six database-only purges: the trust removal records
 * older than 2 years, the organisation email code records older than 24 hours, the email of
 * takedown requests decided more than 30 days ago, the registrant reminders due more than 7 days
 * ago, the unnamed repost drafts left for more than a day and the records of connected apps that
 * are past their keeping time. It then sends the Instagram worker's
 * stale alert when the newest run started more than 17 hours ago. It then deletes the Instagram
 * worker's drafts still unpublished once every close has passed, or 30 days after they were made
 * when they state no close, and the worker's record of posts it saw more than 30 days ago. Once
 * storage is confirmed available, it also deletes the reader's documents left in storage
 * for more than an hour, the image rows of deleted repost drafts, the poster files older than a day
 * that no image row names, the guidebook file rows older than a day that no cabang names and the
 * stored guidebook files older than a day that no row names, the claim documents older than 7 days
 * that no claim row names, the transfer proofs older than 7 days that were never sent, and the
 * Instagram worker's drafts deleted more than 7 days ago with their posters and guidebook files, the
 * files first.
 *
 * Storage being unavailable skips the document sweep, not the run: retrying a purge against
 * absent storage would spin the queue for no benefit, and retention is not so time-critical that
 * one missed day matters. The next run picks it up.
 *
 * A step that throws or leaves a file it could not delete is reported to Sentry, and so is storage
 * being unavailable. The Instagram worker's draft and post steps report through their own kinds.
 */
export const processRetentionPurgeJob = async (job: RetentionPurgeJob): Promise<void> => {
  await purgeExpiredTrustRemovalRecords();
  await purgeStaleOrganizationEmailChallenges();
  await eraseDecidedTakedownRequestEmails();
  await purgeStaleRegistrantReminders();
  await purgeUnnamedRepostDrafts();
  await purgeExpiredConnectedApps();
  await alertStaleInstagramWorker();
  await expireInstagramWorkerDrafts();
  await purgeInstagramSeenPosts();

  if (!isR2Available()) {
    logger.warn("retention.purge.skipped_storage_unavailable", {
      scheduledFor: job.data.scheduledFor,
    });
    reportRetentionPurgeStepFailure({ step: "storage_check", failure: "storage_unavailable" });
    return;
  }

  await purgeStaleReadingDocumentsInStorage();
  await purgeUnusedPosterImagesInStorage();
  await purgeUnusedGuidebookFilesInStorage();
  await purgeUnusedClaimDocumentsInStorage();
  await purgeUnsentPaymentProofsInStorage();
  await purgeDeletedInstagramWorkerDraftsWithPosters();

  const documents = await sweepDueRegistrationDocuments();

  logger.info("retention.purge.completed", {
    scheduledFor: job.data.scheduledFor,
    documents,
  });
};
