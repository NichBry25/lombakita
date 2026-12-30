// @vitest-environment node

// The daily removal of unused poster images, run through the retention job against real rows. Drafts
// are made, deleted and taken down through the repost services and posters are attached through
// attachCompetitionImage. Storage is replaced where it is imported, so no request leaves the test. A
// row is planted directly only where no short production path reaches it, and each such place says
// so. Every case runs in a transaction that is always rolled back.

import { randomUUID } from "node:crypto";
import { TransactionRollbackError, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Database } from "@/server/db/client";
import * as schema from "@/server/db/schema";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";

const state = vi.hoisted(() => ({
  transaction: null as unknown,
  objects: new Map<string, Date>(),
  failingKeys: new Set<string>(),
  onDelete: null as null | ((fileKey: string) => Promise<void>),
}));

vi.mock("@/server/async/enqueue", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/async/enqueue")>();
  const spiedEnqueues = Object.fromEntries(
    Object.keys(actual)
      .filter((name) => name.startsWith("enqueue"))
      .map((name) => [name, vi.fn(async () => ({}))]),
  );
  return { ...actual, ...spiedEnqueues };
});

vi.mock("@/server/db/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/db/client")>();
  return { ...actual, getDb: () => state.transaction ?? actual.getDb() };
});

vi.mock("@/server/storage/r2.client", () => ({
  isR2Available: () => true,
  generatePresignedGetUrl: async (fileKey: string) => `https://r2.test/get/${fileKey}?signed=1`,
  headObject: async (fileKey: string) => {
    const lastModified = state.objects.get(fileKey);
    return lastModified ? { sizeBytes: 2000, contentType: "image/png", lastModified } : null;
  },
  listObjects: async (prefix: string) =>
    [...state.objects]
      .filter(([fileKey]) => fileKey.startsWith(prefix))
      .map(([key, lastModified]) => ({ key, lastModified })),
  deleteObject: async (fileKey: string) => {
    if (state.failingKeys.has(fileKey)) throw new Error("storage refused the delete");
    state.objects.delete(fileKey);
    await state.onDelete?.(fileKey);
  },
}));

import { logger } from "@/lib/logger";
import {
  processRetentionPurgeJob,
  type RetentionPurgeJob,
} from "@/server/async/jobs/retention-purge";
import {
  attachCompetitionImage,
  competitionImageKeyPrefix,
  type CompetitionImageActor,
} from "@/server/competitions/competition-image-service";
import { INSTAGRAM_WORKER_USER_ID } from "@/server/instagram-worker/instagram-worker-account";
import {
  createManualRepostDraft,
  deleteManualRepostDraft,
} from "@/server/reposts/repost-manual-service";
import {
  createStaffRepostDraft,
  deleteStaffRepostDraft,
  takedownRepostAsStaff,
  type WorkerDraftColumns,
} from "@/server/reposts/repost-staff-service";

const HOUR_MS = 60 * 60 * 1000;
const job = { data: { scheduledFor: "0 3 * * *" } } as RetentionPurgeJob;

const client = TEST_DATABASE_URL ? postgres(TEST_DATABASE_URL, { max: 1 }) : null;
const db = client ? drizzle(client, { schema }) : null;
afterAll(async () => {
  await client?.end();
});

type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];

const inRollback = async (test: (tx: Database) => Promise<void>): Promise<void> => {
  if (!db) throw new Error("No test database");
  try {
    await db.transaction(async (tx) => {
      state.transaction = tx;
      await test(tx as unknown as Database);
      (tx as Tx).rollback();
    });
  } catch (error) {
    if (!(error instanceof TransactionRollbackError)) throw error;
  } finally {
    state.transaction = null;
  }
};

const loggerSpies = {
  info: vi.spyOn(logger, "info"),
  warn: vi.spyOn(logger, "warn"),
  error: vi.spyOn(logger, "error"),
};

beforeEach(() => {
  vi.clearAllMocks();
  state.transaction = null;
  state.objects.clear();
  state.failingKeys.clear();
  state.onDelete = null;
  for (const spy of Object.values(loggerSpies)) spy.mockImplementation(() => undefined);
});

const storeFile = (fileKey: string, ageMs: number): string => {
  state.objects.set(fileKey, new Date(Date.now() - ageMs));
  return fileKey;
};

const newPosterKey = (competitionId: string): string =>
  `${competitionImageKeyPrefix(competitionId)}${randomUUID()}.png`;

const storeOldPosterFile = (competitionId: string): string =>
  storeFile(newPosterKey(competitionId), 25 * HOUR_MS);

// Planted directly: no sign-up path creates a platform_ops account.
const seedUser = async (tx: Database, role: "candidate" | "platform_ops"): Promise<string> => {
  const suffix = randomUUID();
  const [row] = await tx
    .insert(schema.users)
    .values({
      name: `Akun ${suffix}`,
      email: `akun_${suffix}@example.test`,
      username: `akun_${suffix}`,
      role,
      status: "active",
      emailVerified: new Date(),
      candidateVerifiedAt: new Date(),
    })
    .returning({ id: schema.users.id });
  if (!row) throw new Error("No user row");
  return row.id;
};

const freshTitle = (): string => `Lomba Uji Gambar ${randomUUID()}`;

const makeStaffDraft = (
  tx: Database,
  actorUserId: string,
  workerColumns: WorkerDraftColumns | null = null,
) => createStaffRepostDraft(actorUserId, { title: freshTitle() }, tx, new Date(), workerColumns);

const WORKER_COLUMNS: WorkerDraftColumns = {
  repostOrigin: "instagram_worker",
  possibleDuplicateOfId: null,
  workerReviewNotes: { checks: [], notes: [] },
  organizerInstagramHandle: null,
};

// The file is attached while it is new and then ages, as an attached poster does.
const attachOldPoster = async (
  tx: Database,
  competitionId: string,
  actor: CompetitionImageActor,
): Promise<string> => {
  const fileKey = storeFile(newPosterKey(competitionId), 0);
  await attachCompetitionImage(actor, competitionId, fileKey, tx);
  return storeFile(fileKey, 25 * HOUR_MS);
};

// Planted directly: a poster row on a competition that no attach route can give one.
const plantPosterRow = async (tx: Database, competitionId: string): Promise<string> => {
  const fileKey = storeOldPosterFile(competitionId);
  await tx.insert(schema.competitionImages).values({ competitionId, r2Key: fileKey, position: 0 });
  return fileKey;
};

// Planted directly: publishing needs a complete repost, and the purge reads only the status. The
// columns the table requires of a published repost are set with it.
const plantStatusPublished = async (tx: Database, competitionId: string): Promise<void> => {
  const part = randomUUID();
  const registrationUrl = `https://lomba.example/daftar/${part}`;
  const originalPostUrl = `https://www.instagram.com/p/${part}/`;
  await tx
    .update(schema.competitions)
    .set({
      status: "published",
      sourcePlatform: "instagram",
      sourceAccount: "@himpunanuji",
      originalPostUrl,
      originalPostUrlKey: originalPostUrl,
      registrationUrl,
      registrationUrlKey: registrationUrl,
      registrationEndAt: new Date(Date.now() + 240 * HOUR_MS),
      registrationEndHasTime: false,
    })
    .where(eq(schema.competitions.id, competitionId));
};

// Planted directly: a hosted competition, which no route in this file creates.
const plantHostedCompetition = async (
  tx: Database,
  deletedAt: Date | null = null,
): Promise<string> => {
  const suffix = randomUUID().slice(0, 8);
  const [institution] = await tx
    .insert(schema.institutions)
    .values({ displayName: `Ruang ${suffix}`, slug: `ruang-${suffix}`, institutionType: "company" })
    .returning({ id: schema.institutions.id });
  if (!institution) throw new Error("No workspace row");
  const [row] = await tx
    .insert(schema.competitions)
    .values({
      institutionId: institution.id,
      slug: `lomba-${suffix}`,
      title: freshTitle(),
      status: "draft",
      deletedAt,
    })
    .returning({ id: schema.competitions.id });
  if (!row) throw new Error("No competition row");
  return row.id;
};

const imageKeysOf = async (tx: Database, competitionId: string): Promise<string[]> => {
  const rows = await tx
    .select({ r2Key: schema.competitionImages.r2Key })
    .from(schema.competitionImages)
    .where(eq(schema.competitionImages.competitionId, competitionId));
  return rows.map((row) => row.r2Key);
};

const posterPurgeOutcome = (): unknown =>
  loggerSpies.info.mock.calls.find(
    ([event]) => event === "retention.purge.poster_images_completed",
  )?.[1];

describe.skipIf(skipWithoutDatabase)("the daily removal of unused poster images", () => {
  it("deletes a file older than a day that no image row names, and keeps a named file and a young one", async () => {
    await inRollback(async (tx) => {
      const staffId = await seedUser(tx, "platform_ops");
      const draft = await makeStaffDraft(tx, staffId);
      const named = await attachOldPoster(tx, draft.id, { kind: "staff", userId: staffId });
      const unused = storeOldPosterFile(draft.id);
      const young = storeFile(newPosterKey(draft.id), 23 * HOUR_MS);

      await processRetentionPurgeJob(job);

      expect([...state.objects.keys()].sort()).toEqual([named, young].sort());
      expect(state.objects.has(unused)).toBe(false);
      expect(posterPurgeOutcome()).toMatchObject({ filesDeleted: 1, filesUnknown: 0 });
    });
  });

  it("never deletes a file of an unknown competition or with an odd key, and counts both", async () => {
    await inRollback(async (tx) => {
      const staffId = await seedUser(tx, "platform_ops");
      const draft = await makeStaffDraft(tx, staffId);
      const unknown = storeOldPosterFile(randomUUID());
      const nested = storeFile(`${competitionImageKeyPrefix(draft.id)}a/b.png`, 25 * HOUR_MS);
      const tailless = storeFile(competitionImageKeyPrefix(draft.id), 25 * HOUR_MS);
      const flat = storeFile(`repost-posters/${draft.id}.png`, 25 * HOUR_MS);

      await processRetentionPurgeJob(job);

      expect([...state.objects.keys()].sort()).toEqual([unknown, nested, tailless, flat].sort());
      expect(posterPurgeOutcome()).toMatchObject({ filesDeleted: 0, filesUnknown: 4 });
    });
  });

  it("removes the image rows of a deleted manual or staff draft and then their files", async () => {
    await inRollback(async (tx) => {
      const staffId = await seedUser(tx, "platform_ops");
      const posterId = await seedUser(tx, "candidate");
      const poster = { userId: posterId, role: "candidate" };
      const staffDraft = await makeStaffDraft(tx, staffId);
      await attachOldPoster(tx, staffDraft.id, { kind: "staff", userId: staffId });
      await deleteStaffRepostDraft(staffId, staffDraft.id, tx);
      const manualDraft = await createManualRepostDraft(poster, { title: freshTitle() }, null, tx);
      await attachOldPoster(tx, manualDraft.id, { kind: "poster", editor: poster });
      await deleteManualRepostDraft(poster, manualDraft.id, tx);

      await processRetentionPurgeJob(job);

      expect(await imageKeysOf(tx, staffDraft.id)).toEqual([]);
      expect(await imageKeysOf(tx, manualDraft.id)).toEqual([]);
      expect([...state.objects.keys()]).toEqual([]);
    });
  });

  it("keeps the images of a live, a published, a taken down, a claimed and a hosted competition and of a deleted worker draft", async () => {
    await inRollback(async (tx) => {
      const staffId = await seedUser(tx, "platform_ops");
      const staff = { kind: "staff", userId: staffId } as const;

      const live = await makeStaffDraft(tx, staffId);
      const liveKey = await attachOldPoster(tx, live.id, staff);

      const published = await makeStaffDraft(tx, staffId);
      const publishedKey = await attachOldPoster(tx, published.id, staff);
      await plantStatusPublished(tx, published.id);
      // Planted directly: the repost delete takes drafts only. Here the status alone keeps the images.
      await tx
        .update(schema.competitions)
        .set({ deletedAt: new Date() })
        .where(eq(schema.competitions.id, published.id));

      const takenDown = await makeStaffDraft(tx, staffId);
      const takenDownKey = await attachOldPoster(tx, takenDown.id, staff);
      await plantStatusPublished(tx, takenDown.id);
      await takedownRepostAsStaff(staffId, takenDown.id, "Diturunkan.", tx);

      const claimed = await makeStaffDraft(tx, staffId);
      const claimedKey = await attachOldPoster(tx, claimed.id, staff);
      await plantStatusPublished(tx, claimed.id);
      // Planted directly: the claim columns of an approved claim.
      await tx
        .update(schema.competitions)
        .set({ claimedAt: new Date(), claimedByUserId: staffId })
        .where(eq(schema.competitions.id, claimed.id));

      const hostedId = await plantHostedCompetition(tx);
      const hostedKey = await plantPosterRow(tx, hostedId);
      const deletedHostedId = await plantHostedCompetition(tx, new Date());
      const deletedHostedKey = await plantPosterRow(tx, deletedHostedId);

      const worker = await makeStaffDraft(tx, INSTAGRAM_WORKER_USER_ID, WORKER_COLUMNS);
      const workerKey = await attachOldPoster(tx, worker.id, {
        kind: "staff",
        userId: INSTAGRAM_WORKER_USER_ID,
      });
      await deleteStaffRepostDraft(staffId, worker.id, tx);

      await processRetentionPurgeJob(job);

      const kept = [
        [live.id, liveKey],
        [published.id, publishedKey],
        [takenDown.id, takenDownKey],
        [claimed.id, claimedKey],
        [hostedId, hostedKey],
        [deletedHostedId, deletedHostedKey],
        [worker.id, workerKey],
      ] as const;
      for (const [competitionId, fileKey] of kept) {
        expect(await imageKeysOf(tx, competitionId)).toEqual([fileKey]);
        expect(state.objects.has(fileKey)).toBe(true);
      }
    });
  });

  it("checks each file against the database again right before its own delete", async () => {
    await inRollback(async (tx) => {
      const staffId = await seedUser(tx, "platform_ops");
      const draft = await makeStaffDraft(tx, staffId);
      const first = storeOldPosterFile(draft.id);
      const second = storeOldPosterFile(draft.id);
      // Planted directly: a row for the second file appears while the first one is being deleted.
      state.onDelete = async (fileKey) => {
        if (fileKey !== first) return;
        await tx
          .insert(schema.competitionImages)
          .values({ competitionId: draft.id, r2Key: second, position: 0 });
      };

      await processRetentionPurgeJob(job);

      expect([...state.objects.keys()]).toEqual([second]);
    });
  });

  it("counts a file it could not delete and goes on", async () => {
    await inRollback(async (tx) => {
      const staffId = await seedUser(tx, "platform_ops");
      const draft = await makeStaffDraft(tx, staffId);
      const stuck = storeOldPosterFile(draft.id);
      storeOldPosterFile(draft.id);
      state.failingKeys.add(stuck);

      await processRetentionPurgeJob(job);

      expect(posterPurgeOutcome()).toMatchObject({ filesNotDeleted: 1, filesDeleted: 1 });
    });
  });

  it("logs a failed delete and handles the next file", async () => {
    await inRollback(async (tx) => {
      const staffId = await seedUser(tx, "platform_ops");
      const draft = await makeStaffDraft(tx, staffId);
      const stuck = storeOldPosterFile(draft.id);
      const next = storeOldPosterFile(draft.id);
      state.failingKeys.add(stuck);

      await processRetentionPurgeJob(job);

      expect([...state.objects.keys()]).toEqual([stuck]);
      expect(state.objects.has(next)).toBe(false);
      expect(loggerSpies.error).toHaveBeenCalledWith("repost.poster.purge-delete-failed", {
        fileKey: stuck,
        error: "storage refused the delete",
      });
      expect(posterPurgeOutcome()).toMatchObject({ filesDeleted: 1 });
    });
  });
});
