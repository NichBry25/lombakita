// @vitest-environment node

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const {
  mockIsR2Available,
  mockListDocumentsDue,
  mockPurgeDocuments,
  mockGetDb,
  mockPurgeRecords,
  mockPurgeChallenges,
  mockEraseRequesterEmails,
} = vi.hoisted(() => ({
  mockIsR2Available: vi.fn(),
  mockListDocumentsDue: vi.fn(),
  mockPurgeDocuments: vi.fn(),
  mockGetDb: vi.fn(),
  mockPurgeRecords: vi.fn(),
  mockPurgeChallenges: vi.fn(),
  mockEraseRequesterEmails: vi.fn(),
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
vi.mock("@/server/reposts/repost-takedown-email-erase", () => ({
  eraseDecidedTakedownRequesterEmails: mockEraseRequesterEmails,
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
  mockEraseRequesterEmails.mockResolvedValue(0);
});
afterEach(() => vi.clearAllMocks());

describe("processRetentionPurgeJob", () => {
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
});
