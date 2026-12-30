// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const storage = vi.hoisted(() => ({
  objects: [] as Array<{ key: string; lastModified: Date | null }>,
  failingKeys: new Set<string>(),
  listed: [] as string[],
  deleted: [] as string[],
}));

vi.mock("@/server/runtime/assert-server-only", () => ({ assertServerOnly: vi.fn() }));
vi.mock("@/lib/logger", () => ({ logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn() } }));
vi.mock("@/server/storage/r2.client", () => ({
  listObjects: async (prefix: string) => {
    storage.listed.push(prefix);
    return storage.objects.filter((object) => object.key.startsWith(prefix));
  },
  deleteObject: async (key: string) => {
    if (storage.failingKeys.has(key)) throw new Error("storage refused the delete");
    storage.deleted.push(key);
  },
}));

import { logger } from "@/lib/logger";
import {
  purgeStaleReadingDocuments,
  READING_DOCUMENT_MAX_AGE_MS,
} from "@/server/reposts/repost-reading-document-purge";

const NOW = new Date("2026-12-03T10:00:00.000Z");
const MINUTE_MS = 60 * 1000;

const storeObject = (key: string, ageMs: number | null): void => {
  storage.objects.push({
    key,
    lastModified: ageMs === null ? null : new Date(NOW.getTime() - ageMs),
  });
};

beforeEach(() => {
  storage.objects.length = 0;
  storage.failingKeys.clear();
  storage.listed.length = 0;
  storage.deleted.length = 0;
  vi.clearAllMocks();
});

describe("purgeStaleReadingDocuments", () => {
  it("deletes an object left for more than an hour and keeps a younger one", async () => {
    storeObject("repost-reading-documents/c1/old.pdf", READING_DOCUMENT_MAX_AGE_MS + MINUTE_MS);
    storeObject("repost-reading-documents/c2/young.pdf", READING_DOCUMENT_MAX_AGE_MS - MINUTE_MS);

    const outcome = await purgeStaleReadingDocuments(NOW);

    expect(READING_DOCUMENT_MAX_AGE_MS).toBe(60 * MINUTE_MS);
    expect(outcome).toEqual({ filesDeleted: 1, filesNotDeleted: 0 });
    expect(storage.deleted).toEqual(["repost-reading-documents/c1/old.pdf"]);
  });

  it("lists only the reading documents prefix and never deletes an object outside it", async () => {
    storeObject("repost-reading-documents/c1/old.pdf", 2 * READING_DOCUMENT_MAX_AGE_MS);
    storeObject("repost-posters/c1/old.png", 2 * READING_DOCUMENT_MAX_AGE_MS);
    storeObject("resumes/u1/old.pdf", 2 * READING_DOCUMENT_MAX_AGE_MS);

    await purgeStaleReadingDocuments(NOW);

    expect(storage.listed).toEqual(["repost-reading-documents/"]);
    expect(storage.deleted).toEqual(["repost-reading-documents/c1/old.pdf"]);
  });

  it("keeps an object whose age is unknown", async () => {
    storeObject("repost-reading-documents/c1/unknown.pdf", null);

    const outcome = await purgeStaleReadingDocuments(NOW);

    expect(outcome).toEqual({ filesDeleted: 0, filesNotDeleted: 0 });
    expect(storage.deleted).toEqual([]);
  });

  it("counts a file it could not delete and goes on", async () => {
    storeObject("repost-reading-documents/c1/stuck.pdf", 2 * READING_DOCUMENT_MAX_AGE_MS);
    storeObject("repost-reading-documents/c2/old.pdf", 2 * READING_DOCUMENT_MAX_AGE_MS);
    storage.failingKeys.add("repost-reading-documents/c1/stuck.pdf");

    const outcome = await purgeStaleReadingDocuments(NOW);

    expect(outcome).toEqual({ filesDeleted: 1, filesNotDeleted: 1 });
  });

  it("logs a failed delete by its key only, counts only what it deleted and goes on", async () => {
    const failingKey = "repost-reading-documents/c1/stuck.pdf";
    storeObject(failingKey, 2 * READING_DOCUMENT_MAX_AGE_MS);
    storeObject("repost-reading-documents/c2/old.pdf", 2 * READING_DOCUMENT_MAX_AGE_MS);
    storage.failingKeys.add(failingKey);

    const outcome = await purgeStaleReadingDocuments(NOW);

    expect(outcome.filesDeleted).toBe(1);
    expect(storage.deleted).toEqual(["repost-reading-documents/c2/old.pdf"]);
    expect(logger.error).toHaveBeenCalledExactlyOnceWith(
      "repost.reading.document-purge-delete-failed",
      { fileKey: failingKey },
    );
  });
});
