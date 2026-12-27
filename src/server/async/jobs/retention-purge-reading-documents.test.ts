// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const storage = vi.hoisted(() => ({
  objects: [] as Array<{ key: string; lastModified: Date | null }>,
  deleted: [] as string[],
}));

vi.mock("@/server/runtime/assert-server-only", () => ({ assertServerOnly: vi.fn() }));
vi.mock("@/lib/logger", () => ({ logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn() } }));
vi.mock("@/server/storage/r2.client", () => ({
  isR2Available: () => true,
  listObjects: async (prefix: string) =>
    storage.objects.filter((object) => object.key.startsWith(prefix)),
  deleteObject: async (key: string) => {
    storage.deleted.push(key);
  },
}));
vi.mock("@/server/db/client", () => ({ getDb: vi.fn() }));
vi.mock("@/server/host-trust/removed-host-identity", () => ({
  purgeExpiredHostTrustRemovals: vi.fn().mockResolvedValue(0),
}));
vi.mock("@/server/host-trust/organization-email-challenge-purge", () => ({
  purgeOrganizationEmailChallengesOlderThanADay: vi.fn().mockResolvedValue(0),
}));
vi.mock("@/server/reposts/repost-takedown-email-erase", () => ({
  eraseDecidedTakedownRequesterEmails: vi.fn().mockResolvedValue(0),
}));
vi.mock("@/server/reposts/repost-poster-purge", () => ({
  purgeUnusedPosterImages: vi.fn().mockResolvedValue({}),
}));
vi.mock("@/server/reposts/repost-guidebook-purge", () => ({
  purgeUnusedGuidebookFiles: vi.fn().mockResolvedValue({}),
}));
vi.mock("@/server/registration-documents/registration-document-service", () => ({
  listCompetitionsDueForDocumentPurge: vi.fn().mockResolvedValue([]),
  purgeDocumentsForCompetition: vi.fn(),
}));

import { processRetentionPurgeJob, type RetentionPurgeJob } from "./retention-purge";

const job = { data: { scheduledFor: "0 3 * * *" } } as RetentionPurgeJob;
const HOUR_MS = 60 * 60 * 1000;
const MINUTE_MS = 60 * 1000;
const COMPETITION_ID = "00000000-0000-4000-8000-000000000001";

const storeReadingDocument = (name: string, ageMs: number): string => {
  const key = `repost-reading-documents/${COMPETITION_ID}/${name}`;
  storage.objects.push({ key, lastModified: new Date(Date.now() - ageMs) });
  return key;
};

beforeEach(() => {
  storage.objects.length = 0;
  storage.deleted.length = 0;
});

// The purge step runs here for real, so a wrong name or argument between the job and the step fails.
describe("processRetentionPurgeJob with the real reading document purge", () => {
  it("deletes a reading document older than an hour and keeps a younger one", async () => {
    const old = storeReadingDocument("old.pdf", 2 * HOUR_MS);
    storeReadingDocument("fresh.pdf", 5 * MINUTE_MS);

    await processRetentionPurgeJob(job);

    expect(storage.deleted).toEqual([old]);
  });
});
