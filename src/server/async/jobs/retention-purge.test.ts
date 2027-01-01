// @vitest-environment node

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const {
  mockIsR2Available,
  mockListDocumentsDue,
  mockPurgeDocuments,
  mockGetDb,
  mockPurgeRecords,
  mockPurgeChallenges,
  mockPurgeRegistrantReminders,
  mockEraseRequesterEmails,
  mockPurgeReadingDocuments,
  mockPurgePosterImages,
  mockPurgeGuidebookFiles,
  mockPurgeClaimDocuments,
  mockPurgeUnsentProofs,
  mockPurgeUnnamedDrafts,
  mockAlertInstagramWorkerStale,
  mockExpireWorkerDrafts,
  mockListDeletedWorkerDraftsDue,
  mockPurgeDeletedWorkerDraft,
  mockPurgeOldSeenPosts,
  mockCaptureWorkerProblem,
  mockPurgeConnectedApps,
  mockReportStepFailure,
} = vi.hoisted(() => ({
  mockIsR2Available: vi.fn(),
  mockListDocumentsDue: vi.fn(),
  mockPurgeDocuments: vi.fn(),
  mockGetDb: vi.fn(),
  mockPurgeRecords: vi.fn(),
  mockPurgeChallenges: vi.fn(),
  mockPurgeRegistrantReminders: vi.fn(),
  mockEraseRequesterEmails: vi.fn(),
  mockPurgeReadingDocuments: vi.fn(),
  mockPurgePosterImages: vi.fn(),
  mockPurgeGuidebookFiles: vi.fn(),
  mockPurgeClaimDocuments: vi.fn(),
  mockPurgeUnsentProofs: vi.fn(),
  mockPurgeUnnamedDrafts: vi.fn(),
  mockAlertInstagramWorkerStale: vi.fn(),
  mockExpireWorkerDrafts: vi.fn(),
  mockListDeletedWorkerDraftsDue: vi.fn(),
  mockPurgeDeletedWorkerDraft: vi.fn(),
  mockPurgeOldSeenPosts: vi.fn(),
  mockCaptureWorkerProblem: vi.fn(),
  mockPurgeConnectedApps: vi.fn(),
  mockReportStepFailure: vi.fn(),
}));

vi.mock("@/server/runtime/assert-server-only", () => ({ assertServerOnly: vi.fn() }));
vi.mock("@/lib/logger", () => ({
  logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn() },
}));
vi.mock("@/server/storage/r2.client", () => ({ isR2Available: mockIsR2Available }));
vi.mock("@/server/registration-documents/registration-document-service", () => ({
  listCompetitionsDueForDocumentPurge: mockListDocumentsDue,
  purgeDocumentsForCompetition: mockPurgeDocuments,
}));
vi.mock("@/server/db/client", () => ({ getDb: mockGetDb }));
vi.mock("@/server/host-trust/removed-host-identity", () => ({
  purgeExpiredHostTrustRemovals: mockPurgeRecords,
}));
vi.mock("@/server/host-trust/organization-email-challenge-purge", () => ({
  purgeOrganizationEmailChallengesOlderThanADay: mockPurgeChallenges,
}));
vi.mock("@/server/registrant-reminders/registrant-reminder-purge", () => ({
  purgeRegistrantRemindersDueMoreThanSevenDaysAgo: mockPurgeRegistrantReminders,
}));
vi.mock("@/server/reposts/repost-takedown-email-erase", () => ({
  eraseDecidedTakedownRequesterEmails: mockEraseRequesterEmails,
}));
vi.mock("@/server/reposts/repost-reading-document-purge", () => ({
  purgeStaleReadingDocuments: mockPurgeReadingDocuments,
}));
vi.mock("@/server/reposts/repost-poster-purge", () => ({
  purgeUnusedPosterImages: mockPurgePosterImages,
}));
vi.mock("@/server/reposts/repost-guidebook-purge", () => ({
  purgeUnusedGuidebookFiles: mockPurgeGuidebookFiles,
}));
vi.mock("@/server/reposts/repost-claim-purge", () => ({
  purgeUnusedClaimDocuments: mockPurgeClaimDocuments,
}));
vi.mock("@/server/finance/payment-proof-purge", () => ({
  purgeUnsentPaymentProofs: mockPurgeUnsentProofs,
}));
vi.mock("@/server/reposts/repost-unnamed-draft-purge", () => ({
  purgeAbandonedUnnamedRepostDrafts: mockPurgeUnnamedDrafts,
}));
vi.mock("@/server/connected-apps/connected-app-purge", () => ({
  purgeExpiredConnectedAppRecords: mockPurgeConnectedApps,
}));
vi.mock("@/server/instagram-worker/instagram-worker-alert", () => ({
  alertIfInstagramWorkerStale: mockAlertInstagramWorkerStale,
}));
vi.mock("@/server/instagram-worker/instagram-worker-draft-retention", () => ({
  expireUnreviewedInstagramWorkerDrafts: mockExpireWorkerDrafts,
  listDeletedInstagramWorkerDraftsDue: mockListDeletedWorkerDraftsDue,
  purgeDeletedInstagramWorkerDraft: mockPurgeDeletedWorkerDraft,
  purgeOldInstagramSeenPosts: mockPurgeOldSeenPosts,
}));
vi.mock("@/server/observability/worker-sentry", () => ({
  captureInstagramWorkerProblem: mockCaptureWorkerProblem,
  reportRetentionPurgeStepFailure: mockReportStepFailure,
}));

import { logger } from "@/lib/logger";
import { processRetentionPurgeJob, type RetentionPurgeJob } from "./retention-purge";

const job = { data: { scheduledFor: "0 3 * * *" } } as RetentionPurgeJob;
const JOB_DB = { name: "job-db" };

beforeEach(() => {
  mockIsR2Available.mockReturnValue(true);
  mockListDocumentsDue.mockResolvedValue([]);
  mockPurgeDocuments.mockResolvedValue({});
  mockGetDb.mockReturnValue(JOB_DB);
  mockPurgeRecords.mockResolvedValue(0);
  mockPurgeChallenges.mockResolvedValue(0);
  mockPurgeRegistrantReminders.mockResolvedValue(0);
  mockEraseRequesterEmails.mockResolvedValue(0);
  mockPurgeReadingDocuments.mockResolvedValue({ filesDeleted: 0, filesNotDeleted: 0 });
  mockPurgePosterImages.mockResolvedValue({
    imageRowsRemoved: 0,
    filesDeleted: 0,
    filesUnknown: 0,
  });
  mockPurgeGuidebookFiles.mockResolvedValue({
    filesOfFinalTakedownsRemoved: 0,
    fileRowsRemoved: 0,
    filesDeleted: 0,
    filesUnknown: 0,
  });
  mockPurgeClaimDocuments.mockResolvedValue({
    filesDeleted: 0,
    filesUnknown: 0,
    filesKeptFromBeforeStart: 0,
  });
  mockPurgeUnsentProofs.mockResolvedValue({
    filesDeleted: 0,
    filesUnknown: 0,
    filesKeptFromBeforeStart: 0,
  });
  mockPurgeUnnamedDrafts.mockResolvedValue({ draftsDeleted: 0, filesNotDeleted: 0 });
  mockAlertInstagramWorkerStale.mockResolvedValue(false);
  mockExpireWorkerDrafts.mockResolvedValue({ draftsDeleted: 0, filesNotDeleted: 0 });
  mockListDeletedWorkerDraftsDue.mockResolvedValue([]);
  mockPurgeDeletedWorkerDraft.mockResolvedValue(true);
  mockPurgeOldSeenPosts.mockResolvedValue(0);
  mockPurgeConnectedApps.mockResolvedValue({});
});
afterEach(() => vi.clearAllMocks());

describe("processRetentionPurgeJob", () => {
  it("purges the unnamed repost drafts with the job's database, with or without storage", async () => {
    mockIsR2Available.mockReturnValue(false);

    await processRetentionPurgeJob(job);

    expect(mockPurgeUnnamedDrafts).toHaveBeenCalledTimes(1);
    expect(mockPurgeUnnamedDrafts.mock.calls[0]?.[0]).toBe(JOB_DB);
  });

  it("purges the connected app records with the job's database before the storage check", async () => {
    const outcome = { callsDeleted: 1, grantsDeleted: 2, codesDeleted: 3, tokensDeleted: 4 };
    mockPurgeConnectedApps.mockResolvedValue(outcome);
    mockIsR2Available.mockReturnValue(false);

    await processRetentionPurgeJob(job);

    expect(mockPurgeConnectedApps).toHaveBeenCalledExactlyOnceWith(JOB_DB, expect.any(Date));
    expect(logger.info).toHaveBeenCalledWith("retention.purge.connected_apps_completed", outcome);
  });

  it("logs a failed purge of the connected app records without its message and goes on", async () => {
    mockPurgeConnectedApps.mockRejectedValue(new Error("params: planted-value"));
    mockListDocumentsDue.mockResolvedValue(["comp_4"]);

    await expect(processRetentionPurgeJob(job)).resolves.toBeUndefined();

    expect(logger.error).toHaveBeenCalledWith("retention.purge.connected_apps_failed", {
      error: "Error",
    });
    expect(mockPurgeDocuments).toHaveBeenCalledExactlyOnceWith("comp_4");
  });

  it("purges the unsent transfer proofs with the job's database and logs what it did", async () => {
    const outcome = { filesDeleted: 1, filesUnknown: 2, filesKeptFromBeforeStart: 3 };
    mockPurgeUnsentProofs.mockResolvedValue(outcome);

    await processRetentionPurgeJob(job);

    expect(mockPurgeUnsentProofs.mock.calls[0]?.[0]).toBe(JOB_DB);
    expect(logger.info).toHaveBeenCalledWith("retention.purge.payment_proofs_completed", outcome);
  });

  it("logs a failed purge of the transfer proofs and goes on with the next step", async () => {
    mockPurgeUnsentProofs.mockRejectedValue(new Error("list refused"));

    await processRetentionPurgeJob(job);

    expect(logger.error).toHaveBeenCalledWith("retention.purge.payment_proofs_failed", {
      error: "list refused",
    });
    expect(mockListDocumentsDue).toHaveBeenCalledTimes(1);
  });

  it("purges the unused poster images with the job's database and logs what it did", async () => {
    const outcome = { imageRowsRemoved: 1, filesDeleted: 2, filesUnknown: 3 };
    mockPurgePosterImages.mockResolvedValue(outcome);

    await processRetentionPurgeJob(job);

    expect(mockPurgePosterImages).toHaveBeenCalledTimes(1);
    expect(mockPurgePosterImages.mock.calls[0]?.[0]).toBe(JOB_DB);
    expect(logger.info).toHaveBeenCalledWith("retention.purge.poster_images_completed", outcome);
  });

  it("leaves the poster images alone without storage", async () => {
    mockIsR2Available.mockReturnValue(false);

    await processRetentionPurgeJob(job);

    expect(mockPurgePosterImages).not.toHaveBeenCalled();
  });

  it("logs a failed poster image purge and goes on to the document purge", async () => {
    mockPurgePosterImages.mockRejectedValue(new Error("r2_timeout"));
    mockListDocumentsDue.mockResolvedValue(["comp_1"]);

    await expect(processRetentionPurgeJob(job)).resolves.toBeUndefined();

    expect(logger.error).toHaveBeenCalledWith("retention.purge.poster_images_failed", {
      error: "r2_timeout",
    });
    expect(mockPurgeDocuments).toHaveBeenCalledWith("comp_1");
  });

  it("purges the unused guidebook files with the job's database and logs what it did", async () => {
    const outcome = {
      filesOfFinalTakedownsRemoved: 4,
      fileRowsRemoved: 1,
      filesDeleted: 2,
      filesUnknown: 3,
    };
    mockPurgeGuidebookFiles.mockResolvedValue(outcome);

    await processRetentionPurgeJob(job);

    expect(mockPurgeGuidebookFiles).toHaveBeenCalledTimes(1);
    expect(mockPurgeGuidebookFiles.mock.calls[0]?.[0]).toBe(JOB_DB);
    expect(logger.info).toHaveBeenCalledWith("retention.purge.guidebook_files_completed", outcome);
  });

  it("leaves the guidebook files alone without storage", async () => {
    mockIsR2Available.mockReturnValue(false);

    await processRetentionPurgeJob(job);

    expect(mockPurgeGuidebookFiles).not.toHaveBeenCalled();
  });

  it("logs a failed guidebook file purge and goes on to the document purge", async () => {
    mockPurgeGuidebookFiles.mockRejectedValue(new Error("r2_timeout"));
    mockListDocumentsDue.mockResolvedValue(["comp_1"]);

    await expect(processRetentionPurgeJob(job)).resolves.toBeUndefined();

    expect(logger.error).toHaveBeenCalledWith("retention.purge.guidebook_files_failed", {
      error: "r2_timeout",
    });
    expect(mockPurgeDocuments).toHaveBeenCalledWith("comp_1");
  });

  it("logs a failed claim document purge and goes on to the document purge", async () => {
    mockPurgeClaimDocuments.mockRejectedValue(new Error("r2_timeout"));
    mockListDocumentsDue.mockResolvedValue(["comp_1"]);

    await expect(processRetentionPurgeJob(job)).resolves.toBeUndefined();

    expect(logger.error).toHaveBeenCalledWith("retention.purge.claim_documents_failed", {
      error: "r2_timeout",
    });
    expect(mockPurgeDocuments).toHaveBeenCalledWith("comp_1");
  });

  it("purges every competition the document due-list returns", async () => {
    mockListDocumentsDue.mockResolvedValue(["comp_1", "comp_2"]);

    await processRetentionPurgeJob(job);

    expect(mockPurgeDocuments).toHaveBeenCalledTimes(2);
    expect(mockPurgeDocuments).toHaveBeenCalledWith("comp_1");
    expect(mockPurgeDocuments).toHaveBeenCalledWith("comp_2");
  });

  // The reason the job swallows per-competition errors rather than letting BullMQ retry: a retry
  // would re-walk the competitions that already succeeded.
  it("continues past a competition that fails, and does not rethrow", async () => {
    mockListDocumentsDue.mockResolvedValue(["bad", "good"]);
    mockPurgeDocuments.mockRejectedValueOnce(new Error("r2_timeout")).mockResolvedValue({});

    await expect(processRetentionPurgeJob(job)).resolves.toBeUndefined();

    expect(mockPurgeDocuments).toHaveBeenCalledTimes(2);
    expect(mockPurgeDocuments).toHaveBeenLastCalledWith("good");
  });

  // Skipping rather than failing: retrying against absent storage would spin the queue, and
  // the shortest retention window is 24 hours, so a skipped sweep is collected by the next daily run.
  it("skips the competition sweep when storage is unavailable", async () => {
    mockIsR2Available.mockReturnValue(false);
    mockListDocumentsDue.mockResolvedValue(["comp_1"]);

    await processRetentionPurgeJob(job);

    expect(mockListDocumentsDue).not.toHaveBeenCalled();
    expect(mockPurgeDocuments).not.toHaveBeenCalled();
  });

  it("is a no-op when nothing is due", async () => {
    await expect(processRetentionPurgeJob(job)).resolves.toBeUndefined();
    expect(mockPurgeDocuments).not.toHaveBeenCalled();
  });

  it("purges the trust removal records first, on the job's database", async () => {
    mockListDocumentsDue.mockResolvedValue(["comp_1"]);

    await processRetentionPurgeJob(job);

    expect(mockPurgeRecords).toHaveBeenCalledExactlyOnceWith(JOB_DB);
    const purgeOrder = mockPurgeRecords.mock.invocationCallOrder[0] ?? Infinity;
    const storageCheckOrder = mockIsR2Available.mock.invocationCallOrder[0] ?? 0;
    expect(purgeOrder).toBeLessThan(storageCheckOrder);
    expect(mockPurgeDocuments).toHaveBeenCalledExactlyOnceWith("comp_1");
  });

  it("purges the trust removal records when storage is unavailable", async () => {
    mockIsR2Available.mockReturnValue(false);

    await processRetentionPurgeJob(job);

    expect(mockPurgeRecords).toHaveBeenCalledExactlyOnceWith(JOB_DB);
    expect(mockListDocumentsDue).not.toHaveBeenCalled();
  });

  it("still runs the competition sweep when the record purge fails, logs it and does not rethrow", async () => {
    mockPurgeRecords.mockRejectedValue(new Error("records_down"));
    mockListDocumentsDue.mockResolvedValue(["comp_3"]);

    await expect(processRetentionPurgeJob(job)).resolves.toBeUndefined();

    expect(mockPurgeDocuments).toHaveBeenCalledExactlyOnceWith("comp_3");
    expect(logger.error).toHaveBeenCalledWith("retention.purge.host_trust_removals_failed", {
      error: "records_down",
    });
  });

  it("purges the organisation email code records on the job's database before the storage check", async () => {
    await processRetentionPurgeJob(job);

    expect(mockPurgeChallenges).toHaveBeenCalledExactlyOnceWith(JOB_DB);
    const purgeOrder = mockPurgeChallenges.mock.invocationCallOrder[0] ?? Infinity;
    const storageCheckOrder = mockIsR2Available.mock.invocationCallOrder[0] ?? 0;
    expect(purgeOrder).toBeLessThan(storageCheckOrder);
  });

  it("purges the code records when storage is unavailable", async () => {
    mockIsR2Available.mockReturnValue(false);

    await processRetentionPurgeJob(job);

    expect(mockPurgeChallenges).toHaveBeenCalledExactlyOnceWith(JOB_DB);
    expect(mockListDocumentsDue).not.toHaveBeenCalled();
  });

  it("still runs the other purges when the code record purge fails, logs it and does not rethrow", async () => {
    mockPurgeChallenges.mockRejectedValue(new Error("challenges_down"));
    mockListDocumentsDue.mockResolvedValue(["comp_4"]);

    await expect(processRetentionPurgeJob(job)).resolves.toBeUndefined();

    expect(mockPurgeDocuments).toHaveBeenCalledExactlyOnceWith("comp_4");
    expect(logger.error).toHaveBeenCalledWith(
      "retention.purge.organization_email_challenges_failed",
      { error: "challenges_down" },
    );
  });

  it("purges the registrant reminders on the job's database before the storage check", async () => {
    await processRetentionPurgeJob(job);

    expect(mockPurgeRegistrantReminders).toHaveBeenCalledExactlyOnceWith(JOB_DB);
    const purgeOrder = mockPurgeRegistrantReminders.mock.invocationCallOrder[0] ?? Infinity;
    const storageCheckOrder = mockIsR2Available.mock.invocationCallOrder[0] ?? 0;
    expect(purgeOrder).toBeLessThan(storageCheckOrder);
  });

  it("purges the registrant reminders when storage is unavailable", async () => {
    mockIsR2Available.mockReturnValue(false);

    await processRetentionPurgeJob(job);

    expect(mockPurgeRegistrantReminders).toHaveBeenCalledExactlyOnceWith(JOB_DB);
    expect(mockListDocumentsDue).not.toHaveBeenCalled();
  });

  it("still runs the other purges when the registrant reminder purge fails, logs it and does not rethrow", async () => {
    mockPurgeRegistrantReminders.mockRejectedValue(new Error("reminders_down"));

    await expect(processRetentionPurgeJob(job)).resolves.toBeUndefined();

    expect(mockListDocumentsDue).toHaveBeenCalledOnce();
    expect(logger.error).toHaveBeenCalledWith("retention.purge.registrant_reminders_failed", {
      error: "reminders_down",
    });
  });

  it("checks the Instagram worker for a stale run with the job's database and the current time before the storage check", async () => {
    await processRetentionPurgeJob(job);

    expect(mockAlertInstagramWorkerStale).toHaveBeenCalledExactlyOnceWith(JOB_DB, expect.any(Date));
    const checkOrder = mockAlertInstagramWorkerStale.mock.invocationCallOrder[0] ?? Infinity;
    const storageCheckOrder = mockIsR2Available.mock.invocationCallOrder[0] ?? 0;
    expect(checkOrder).toBeLessThan(storageCheckOrder);
    expect(logger.info).toHaveBeenCalledWith(
      "retention.purge.instagram_worker_stale_check_completed",
      { stale: false },
    );
  });

  it("checks the Instagram worker for a stale run when storage is unavailable", async () => {
    mockIsR2Available.mockReturnValue(false);

    await processRetentionPurgeJob(job);

    expect(mockAlertInstagramWorkerStale).toHaveBeenCalledOnce();
    expect(mockListDocumentsDue).not.toHaveBeenCalled();
  });

  it("still runs the other steps when the stale check fails, logs it and does not rethrow", async () => {
    mockAlertInstagramWorkerStale.mockRejectedValue(new Error("stale_down"));

    await expect(processRetentionPurgeJob(job)).resolves.toBeUndefined();

    expect(mockListDocumentsDue).toHaveBeenCalledOnce();
    expect(logger.error).toHaveBeenCalledWith(
      "retention.purge.instagram_worker_stale_check_failed",
      { error: "stale_down" },
    );
  });

  it("erases the takedown request emails on the job's database with the current time before the storage check, and logs the count", async () => {
    mockEraseRequesterEmails.mockResolvedValue(3);

    await processRetentionPurgeJob(job);

    expect(mockEraseRequesterEmails).toHaveBeenCalledExactlyOnceWith(JOB_DB, expect.any(Date));
    const eraseOrder = mockEraseRequesterEmails.mock.invocationCallOrder[0] ?? Infinity;
    const storageCheckOrder = mockIsR2Available.mock.invocationCallOrder[0] ?? 0;
    expect(eraseOrder).toBeLessThan(storageCheckOrder);
    expect(logger.info).toHaveBeenCalledWith(
      "retention.purge.takedown_requester_emails_completed",
      { recordsErased: 3 },
    );
  });

  it("erases the takedown request emails when storage is unavailable", async () => {
    mockIsR2Available.mockReturnValue(false);

    await processRetentionPurgeJob(job);

    expect(mockEraseRequesterEmails).toHaveBeenCalledOnce();
    expect(mockListDocumentsDue).not.toHaveBeenCalled();
  });

  it("still runs the document sweep when the erase fails, logs it and does not rethrow", async () => {
    mockEraseRequesterEmails.mockRejectedValue(new Error("erase_down"));
    mockListDocumentsDue.mockResolvedValue(["comp_5"]);

    await expect(processRetentionPurgeJob(job)).resolves.toBeUndefined();

    expect(mockPurgeDocuments).toHaveBeenCalledExactlyOnceWith("comp_5");
    expect(logger.error).toHaveBeenCalledWith("retention.purge.takedown_requester_emails_failed", {
      error: "erase_down",
    });
  });

  it("still erases the takedown request emails when the code record purge fails", async () => {
    mockPurgeChallenges.mockRejectedValue(new Error("challenges_down"));

    await expect(processRetentionPurgeJob(job)).resolves.toBeUndefined();

    expect(mockEraseRequesterEmails).toHaveBeenCalledOnce();
  });

  it("deletes the stale reading documents with the current time after the storage check, and logs the count", async () => {
    mockPurgeReadingDocuments.mockResolvedValue({ filesDeleted: 2, filesNotDeleted: 0 });

    await processRetentionPurgeJob(job);

    expect(mockPurgeReadingDocuments).toHaveBeenCalledExactlyOnceWith(expect.any(Date));
    const purgeOrder = mockPurgeReadingDocuments.mock.invocationCallOrder[0] ?? 0;
    const storageCheckOrder = mockIsR2Available.mock.invocationCallOrder[0] ?? Infinity;
    expect(purgeOrder).toBeGreaterThan(storageCheckOrder);
    expect(logger.info).toHaveBeenCalledWith("retention.purge.reading_documents_completed", {
      documentsDeleted: 2,
    });
  });

  it("does not touch the reading documents when storage is unavailable", async () => {
    mockIsR2Available.mockReturnValue(false);

    await processRetentionPurgeJob(job);

    expect(mockPurgeReadingDocuments).not.toHaveBeenCalled();
  });

  it("still runs the document sweep when the reading document purge fails, logs it and does not rethrow", async () => {
    mockPurgeReadingDocuments.mockRejectedValue(new Error("listing_down"));
    mockListDocumentsDue.mockResolvedValue(["comp_6"]);

    await expect(processRetentionPurgeJob(job)).resolves.toBeUndefined();

    expect(mockPurgeDocuments).toHaveBeenCalledExactlyOnceWith("comp_6");
    expect(logger.error).toHaveBeenCalledWith("retention.purge.reading_documents_failed", {
      error: "listing_down",
    });
  });

  it("deletes the expired worker drafts and the old seen posts on the job's database after the stale check and before the storage check", async () => {
    mockExpireWorkerDrafts.mockResolvedValue({ draftsDeleted: 2, filesNotDeleted: 0 });
    mockPurgeOldSeenPosts.mockResolvedValue(5);

    await processRetentionPurgeJob(job);

    expect(mockExpireWorkerDrafts).toHaveBeenCalledExactlyOnceWith(JOB_DB, expect.any(Date));
    expect(mockPurgeOldSeenPosts).toHaveBeenCalledExactlyOnceWith(JOB_DB, expect.any(Date));
    const staleOrder = mockAlertInstagramWorkerStale.mock.invocationCallOrder[0] ?? Infinity;
    const expireOrder = mockExpireWorkerDrafts.mock.invocationCallOrder[0] ?? Infinity;
    const seenOrder = mockPurgeOldSeenPosts.mock.invocationCallOrder[0] ?? Infinity;
    const storageCheckOrder = mockIsR2Available.mock.invocationCallOrder[0] ?? 0;
    expect(staleOrder).toBeLessThan(expireOrder);
    expect(expireOrder).toBeLessThan(seenOrder);
    expect(seenOrder).toBeLessThan(storageCheckOrder);
    expect(logger.info).toHaveBeenCalledWith("retention.purge.instagram_worker_drafts_expired", {
      draftsDeleted: 2,
      filesNotDeleted: 0,
    });
    expect(logger.info).toHaveBeenCalledWith("retention.purge.instagram_seen_posts_completed", {
      rowsDeleted: 5,
    });
  });

  it("runs the two worker database purges when storage is unavailable, and lists no deleted draft", async () => {
    mockIsR2Available.mockReturnValue(false);

    await processRetentionPurgeJob(job);

    expect(mockExpireWorkerDrafts).toHaveBeenCalledOnce();
    expect(mockPurgeOldSeenPosts).toHaveBeenCalledOnce();
    expect(mockListDeletedWorkerDraftsDue).not.toHaveBeenCalled();
    expect(mockPurgeDeletedWorkerDraft).not.toHaveBeenCalled();
  });

  it("purges each deleted worker draft the due-list returns, after the reading documents and before the document sweep", async () => {
    mockListDeletedWorkerDraftsDue.mockResolvedValue(["d1", "d2"]);

    await processRetentionPurgeJob(job);

    expect(mockListDeletedWorkerDraftsDue).toHaveBeenCalledExactlyOnceWith(
      JOB_DB,
      expect.any(Date),
    );
    const listedAt = mockListDeletedWorkerDraftsDue.mock.calls[0]?.[1];
    expect(mockPurgeDeletedWorkerDraft).toHaveBeenCalledTimes(2);
    expect(mockPurgeDeletedWorkerDraft).toHaveBeenCalledWith(JOB_DB, "d1", listedAt);
    expect(mockPurgeDeletedWorkerDraft).toHaveBeenCalledWith(JOB_DB, "d2", listedAt);
    const storageCheckOrder = mockIsR2Available.mock.invocationCallOrder[0] ?? Infinity;
    const readingDocumentsOrder = mockPurgeReadingDocuments.mock.invocationCallOrder[0] ?? Infinity;
    const listOrder = mockListDeletedWorkerDraftsDue.mock.invocationCallOrder[0] ?? Infinity;
    const documentListOrder = mockListDocumentsDue.mock.invocationCallOrder[0] ?? 0;
    expect(storageCheckOrder).toBeLessThan(readingDocumentsOrder);
    expect(readingDocumentsOrder).toBeLessThan(listOrder);
    expect(listOrder).toBeLessThan(documentListOrder);
    expect(logger.info).toHaveBeenCalledWith("retention.purge.instagram_worker_drafts_purged", {
      competitionsDue: 2,
      competitionsPurged: 2,
      competitionsFailed: 0,
    });
    expect(mockCaptureWorkerProblem).not.toHaveBeenCalled();
  });

  it("keeps going past a draft whose purge fails and reports it once", async () => {
    mockListDeletedWorkerDraftsDue.mockResolvedValue(["d1", "d2"]);
    mockPurgeDeletedWorkerDraft
      .mockRejectedValueOnce(new Error("r2_timeout"))
      .mockResolvedValue(true);

    await expect(processRetentionPurgeJob(job)).resolves.toBeUndefined();

    expect(mockPurgeDeletedWorkerDraft).toHaveBeenCalledWith(JOB_DB, "d2", expect.any(Date));
    expect(logger.error).toHaveBeenCalledWith("retention.purge.competition_failed", {
      sweep: "instagram_worker_drafts",
      competitionId: "d1",
      error: "r2_timeout",
    });
    expect(mockCaptureWorkerProblem).toHaveBeenCalledExactlyOnceWith({
      kind: "draft_purge_failed",
      level: "error",
      runId: null,
    });
    expect(mockListDocumentsDue).toHaveBeenCalledOnce();
  });

  it.each([
    ["host_trust_removals", mockPurgeRecords],
    ["organization_email_challenges", mockPurgeChallenges],
    ["takedown_requester_emails", mockEraseRequesterEmails],
    ["registrant_reminders", mockPurgeRegistrantReminders],
    ["unnamed_repost_drafts", mockPurgeUnnamedDrafts],
    ["connected_apps", mockPurgeConnectedApps],
    ["instagram_worker_stale_check", mockAlertInstagramWorkerStale],
    ["reading_documents", mockPurgeReadingDocuments],
    ["poster_images", mockPurgePosterImages],
    ["guidebook_files", mockPurgeGuidebookFiles],
    ["claim_documents", mockPurgeClaimDocuments],
    ["payment_proofs", mockPurgeUnsentProofs],
  ])("reports each step that throws, once: %s", async (step, failingStep) => {
    failingStep.mockRejectedValue(new Error("connect ECONNREFUSED storage.internal.invalid:443"));

    await processRetentionPurgeJob(job);

    expect(mockReportStepFailure).toHaveBeenCalledExactlyOnceWith({ step, failure: "Error" });
  });

  it("still fails the job when the document sweep cannot list what is due, with one report that names no host", async () => {
    mockListDocumentsDue.mockRejectedValue(
      new Error("connect ECONNREFUSED redis.internal.example:6379"),
    );

    const failure = await processRetentionPurgeJob(job).then(
      () => null,
      (error: unknown) => error as Error,
    );

    expect(failure?.message).toMatch(/^registration_documents: /);
    expect(failure?.message).not.toContain("redis.internal.example");
    expect(failure?.cause).toBeUndefined();
    expect(mockReportStepFailure).not.toHaveBeenCalledWith(
      expect.objectContaining({ step: "registration_documents" }),
    );
  });

  it.each([
    ["reading_documents", mockPurgeReadingDocuments],
    ["poster_images", mockPurgePosterImages],
    ["guidebook_files", mockPurgeGuidebookFiles],
    ["claim_documents", mockPurgeClaimDocuments],
    ["payment_proofs", mockPurgeUnsentProofs],
  ])(
    "reports files that could not be deleted, once, with their number: %s",
    async (step, purge) => {
      purge.mockResolvedValue({ filesDeleted: 1, filesNotDeleted: 3 });

      await processRetentionPurgeJob(job);

      expect(mockReportStepFailure).toHaveBeenCalledExactlyOnceWith({ step, failedCount: 3 });
    },
  );

  it("reports the unnamed drafts' files that could not be deleted, once, with their number", async () => {
    const outcome = { draftsDeleted: 2, filesNotDeleted: 3 };
    mockPurgeUnnamedDrafts.mockResolvedValue(outcome);

    await processRetentionPurgeJob(job);

    expect(mockReportStepFailure).toHaveBeenCalledExactlyOnceWith({
      step: "unnamed_repost_drafts",
      failedCount: 3,
    });
    expect(logger.info).toHaveBeenCalledWith(
      "retention.purge.unnamed_repost_drafts_completed",
      outcome,
    );
  });

  it("reports the expired worker drafts' files that could not be deleted once, through the worker's report", async () => {
    const outcome = { draftsDeleted: 2, filesNotDeleted: 3 };
    mockExpireWorkerDrafts.mockResolvedValue(outcome);

    await processRetentionPurgeJob(job);

    expect(mockCaptureWorkerProblem).toHaveBeenCalledExactlyOnceWith({
      kind: "draft_expiry_failed",
      level: "error",
      runId: null,
    });
    expect(mockReportStepFailure).not.toHaveBeenCalled();
    expect(logger.info).toHaveBeenCalledWith(
      "retention.purge.instagram_worker_drafts_expired",
      outcome,
    );
  });

  it("reports a document sweep in which competitions failed once, not once per competition", async () => {
    mockListDocumentsDue.mockResolvedValue(["comp_1", "comp_2"]);
    mockPurgeDocuments.mockRejectedValue(new Error("r2_timeout"));

    await processRetentionPurgeJob(job);

    expect(mockReportStepFailure).toHaveBeenCalledExactlyOnceWith({
      step: "registration_documents",
      failedCount: 2,
    });
  });

  it("reports unavailable storage once", async () => {
    mockIsR2Available.mockReturnValue(false);

    await processRetentionPurgeJob(job);

    expect(mockReportStepFailure).toHaveBeenCalledExactlyOnceWith({
      step: "storage_check",
      failure: "storage_unavailable",
    });
  });

  it("reports nothing when every step works", async () => {
    mockListDocumentsDue.mockResolvedValue(["comp_1"]);

    await processRetentionPurgeJob(job);

    expect(mockReportStepFailure).not.toHaveBeenCalled();
    expect(mockCaptureWorkerProblem).not.toHaveBeenCalled();
  });

  it("a failed Instagram draft sweep reports once and only through its own report", async () => {
    mockListDeletedWorkerDraftsDue.mockResolvedValue(["d1", "d2"]);
    mockPurgeDeletedWorkerDraft.mockRejectedValue(new Error("r2_timeout"));

    await processRetentionPurgeJob(job);

    expect(mockCaptureWorkerProblem).toHaveBeenCalledExactlyOnceWith({
      kind: "draft_purge_failed",
      level: "error",
      runId: null,
    });
    expect(mockReportStepFailure).not.toHaveBeenCalled();
  });

  it("logs and reports each failed worker purge and still runs the other steps", async () => {
    mockExpireWorkerDrafts.mockRejectedValue(new Error("expiry_down"));
    await expect(processRetentionPurgeJob(job)).resolves.toBeUndefined();
    expect(mockListDocumentsDue).toHaveBeenCalledOnce();
    expect(logger.error).toHaveBeenCalledWith(
      "retention.purge.instagram_worker_draft_expiry_failed",
      { error: "expiry_down" },
    );
    expect(mockCaptureWorkerProblem).toHaveBeenCalledExactlyOnceWith({
      kind: "draft_expiry_failed",
      level: "error",
      runId: null,
    });

    vi.clearAllMocks();
    mockExpireWorkerDrafts.mockResolvedValue({ draftsDeleted: 0, filesNotDeleted: 0 });
    mockPurgeOldSeenPosts.mockRejectedValue(new Error("seen_down"));
    await expect(processRetentionPurgeJob(job)).resolves.toBeUndefined();
    expect(mockListDocumentsDue).toHaveBeenCalledOnce();
    expect(logger.error).toHaveBeenCalledWith("retention.purge.instagram_seen_posts_failed", {
      error: "seen_down",
    });
    expect(mockCaptureWorkerProblem).toHaveBeenCalledExactlyOnceWith({
      kind: "seen_purge_failed",
      level: "error",
      runId: null,
    });

    vi.clearAllMocks();
    mockPurgeOldSeenPosts.mockResolvedValue(0);
    mockListDeletedWorkerDraftsDue.mockRejectedValue(new Error("list_down"));
    await expect(processRetentionPurgeJob(job)).resolves.toBeUndefined();
    expect(mockListDocumentsDue).toHaveBeenCalledOnce();
    expect(logger.error).toHaveBeenCalledWith(
      "retention.purge.instagram_worker_draft_purge_failed",
      { error: "list_down" },
    );
    expect(mockCaptureWorkerProblem).toHaveBeenCalledExactlyOnceWith({
      kind: "draft_purge_failed",
      level: "error",
      runId: null,
    });
  });
});
