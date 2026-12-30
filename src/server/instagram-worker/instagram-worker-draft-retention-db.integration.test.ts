// @vitest-environment node

// The retention of the Instagram worker's drafts, their posters and its seen posts, against real
// rows. Drafts are made through createStaffRepostDraft, posters through attachCompetitionImage and
// seen posts through claimInstagramPost and finishInstagramPost. Storage is replaced where it is
// imported, so no request leaves the test. A row is planted directly only where no production path
// reaches it, and each such place says so. Every case runs in a transaction that is always rolled
// back, and the transaction is handed to the code as its Database.

import { randomUUID } from "node:crypto";
import { TransactionRollbackError, count, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import sharp from "sharp";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Database } from "@/server/db/client";
import * as schema from "@/server/db/schema";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";

const state = vi.hoisted(() => ({
  storedObjects: new Map<string, { sizeBytes: number; contentType: string | null }>(),
  objectBytes: new Map<string, Uint8Array>(),
  deleteObject: vi.fn(),
}));

vi.mock("@/server/storage/r2.client", () => ({
  isR2Available: () => true,
  generatePresignedPutUrl: async (fileKey: string) => `https://r2.test/${fileKey}?signed=1`,
  generatePresignedGetUrl: async (fileKey: string) => `https://r2.test/get/${fileKey}?signed=1`,
  headObject: async (fileKey: string) => state.storedObjects.get(fileKey) ?? null,
  readObjectHead: async (fileKey: string) => state.objectBytes.get(fileKey) ?? new Uint8Array(0),
  putObject: async (fileKey: string, bytes: Uint8Array, contentType: string) => {
    state.storedObjects.set(fileKey, { sizeBytes: bytes.length, contentType });
    state.objectBytes.set(fileKey, bytes);
  },
  listObjects: async (prefix: string) =>
    [...state.storedObjects.keys()]
      .filter((fileKey) => fileKey.startsWith(prefix))
      .map((fileKey) => ({ key: fileKey, lastModified: null })),
  deleteObject: (fileKey: string) => state.deleteObject(fileKey),
}));

import { logger } from "@/lib/logger";
import {
  attachCompetitionImage,
  competitionImageKeyPrefix,
} from "@/server/competitions/competition-image-service";
import {
  claimInstagramPost,
  finishInstagramPost,
} from "@/server/instagram-worker/instagram-seen-post-store";
import { INSTAGRAM_WORKER_USER_ID } from "@/server/instagram-worker/instagram-worker-account";
import {
  expireUnreviewedInstagramWorkerDrafts,
  listDeletedInstagramWorkerDraftsDue,
  purgeDeletedInstagramWorkerDraft,
  purgeOldInstagramSeenPosts,
} from "@/server/instagram-worker/instagram-worker-draft-retention";
import type { RepostCabangInput } from "@/server/reposts/repost-category-fields";
import { guidebookKeyPrefix } from "@/server/reposts/repost-guidebook-store";
import { attachGuidebookFile } from "@/server/reposts/repost-guidebook-upload";
import {
  createStaffRepostDraft,
  deleteStaffRepostDraft,
  type WorkerDraftColumns,
} from "@/server/reposts/repost-staff-service";
import { loadHouseWorkspaceId } from "@/server/reposts/repost-store";
import { putObject } from "@/server/storage/r2.client";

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
      await test(tx as unknown as Database);
      (tx as Tx).rollback();
    });
  } catch (error) {
    if (!(error instanceof TransactionRollbackError)) throw error;
  }
};

const WORKER = INSTAGRAM_WORKER_USER_ID;
// 03:00 WIB on 23 December 2026.
const NOW = new Date("2026-12-22T20:00:00Z");
const DAY = 24 * 60 * 60 * 1000;
const daysBefore = (days: number): Date => new Date(NOW.getTime() - days * DAY);
const PNG_BYTES = new Uint8Array(
  await sharp({ create: { width: 1, height: 1, channels: 3, background: "#ffffff" } })
    .png()
    .toBuffer(),
);

const PDF_BYTES = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37]);

const loggerSpies = {
  info: vi.spyOn(logger, "info"),
  warn: vi.spyOn(logger, "warn"),
  error: vi.spyOn(logger, "error"),
};

const deleteObjectAndForget = async (fileKey: string): Promise<void> => {
  state.storedObjects.delete(fileKey);
  state.objectBytes.delete(fileKey);
};

beforeEach(() => {
  vi.clearAllMocks();
  state.storedObjects.clear();
  state.objectBytes.clear();
  state.deleteObject.mockReset();
  state.deleteObject.mockImplementation(deleteObjectAndForget);
  for (const spy of Object.values(loggerSpies)) spy.mockImplementation(() => undefined);
});

const COLUMNS = (
  notes: WorkerDraftColumns["workerReviewNotes"],
  duplicateId: string | null,
): WorkerDraftColumns => ({
  repostOrigin: "instagram_worker",
  possibleDuplicateOfId: duplicateId,
  workerReviewNotes: notes,
  organizerInstagramHandle: null,
});

const NO_NOTES = { checks: [], notes: [] };

const CABANG = (date: string): RepostCabangInput => ({
  title: "Cabang Poster",
  registrationEnd: { date, time: null },
  submissionDeadline: null,
  audience: ["umum"],
  mode: "individual",
  minTeamSize: null,
  maxTeamSize: null,
  feeState: "free",
  feeBasis: null,
  feeWaves: [],
  prizeTotalAmount: null,
  prizeFirstAmount: null,
  topics: ["design", "digital_art"],
  description: null,
  audienceNotStated: false,
  topicsNotStated: false,
});

const freshTitle = (): string => `Lomba Uji Simpan ${randomUUID()}`;

const freshPostId = (): string =>
  Array.from({ length: 17 }, () => Math.floor(Math.random() * 10)).join("");

// Planted directly: no sign-up path creates a platform_ops account.
const seedStaff = async (tx: Database): Promise<string> => {
  const suffix = randomUUID();
  const [row] = await tx
    .insert(schema.users)
    .values({
      name: `Staf ${suffix}`,
      email: `staf_${suffix}@example.test`,
      username: `staf_${suffix}`,
      role: "platform_ops",
      status: "active",
      emailVerified: NOW,
      candidateVerifiedAt: NOW,
    })
    .returning({ id: schema.users.id });
  if (!row) throw new Error("No staff row");
  return row.id;
};

// A worker draft with a close on date `closeDate`, or with no close.
const makeWorkerDraft = async (tx: Database, closeDate: string | null) =>
  createStaffRepostDraft(
    WORKER,
    { title: freshTitle(), categories: closeDate === null ? [] : [CABANG(closeDate)] },
    tx,
    NOW,
    COLUMNS(NO_NOTES, null),
  );

const makeStaffDraft = async (tx: Database, staffId: string, closeDate: string) =>
  createStaffRepostDraft(
    staffId,
    { title: freshTitle(), categories: [CABANG(closeDate)] },
    tx,
    NOW,
  );

// A poster is a key under the draft's own prefix, put in storage and then attached as the worker
// attaches the organiser's poster.
const attachPoster = async (
  tx: Database,
  draftId: string,
  actorUserId: string = WORKER,
): Promise<string> => {
  const fileKey = `${competitionImageKeyPrefix(draftId)}${randomUUID()}.png`;
  await putObject(fileKey, PNG_BYTES, "image/png");
  await attachCompetitionImage({ kind: "staff", userId: actorUserId }, draftId, fileKey, tx);
  return fileKey;
};

const storeGuidebookObject = async (competitionId: string): Promise<string> => {
  const fileKey = `${guidebookKeyPrefix(competitionId)}${randomUUID()}.pdf`;
  await putObject(fileKey, PDF_BYTES, "application/pdf");
  return fileKey;
};

// Planted directly: publishing needs a complete repost, and these cases read only the status. The
// columns the table requires of a published repost are set with it, and the close stays as made.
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
      registrationEndHasTime: false,
    })
    .where(eq(schema.competitions.id, competitionId));
};

const competitionOf = async (tx: Database, competitionId: string) => {
  const [row] = await tx
    .select()
    .from(schema.competitions)
    .where(eq(schema.competitions.id, competitionId));
  return row;
};

const imageRowsOf = (tx: Database, competitionId: string) =>
  tx
    .select()
    .from(schema.competitionImages)
    .where(eq(schema.competitionImages.competitionId, competitionId));

const categoryRowsOf = (tx: Database, competitionId: string) =>
  tx
    .select()
    .from(schema.competitionCategories)
    .where(eq(schema.competitionCategories.competitionId, competitionId));

const seenRowOf = async (tx: Database, postId: string) => {
  const [row] = await tx
    .select()
    .from(schema.instagramSeenPosts)
    .where(eq(schema.instagramSeenPosts.postId, postId));
  return row;
};

const auditRowCountOf = async (tx: Database): Promise<number> => {
  const [row] = await tx.select({ total: count() }).from(schema.platformOpsAuditLogs);
  return row?.total ?? 0;
};

describe.skipIf(skipWithoutDatabase)("the expiry of the Instagram worker's drafts", () => {
  it("deletes the guidebook files of a worker draft that expires", async () => {
    await inRollback(async (tx) => {
      const staffId = await seedStaff(tx);
      const closed = await makeWorkerDraft(tx, "2026-12-20");
      const fileKey = await storeGuidebookObject(closed.id);
      await attachGuidebookFile(
        { kind: "staff", userId: staffId },
        closed.id,
        { fileKey, fileName: "panduan.pdf" },
        tx,
      );

      const outcome = await expireUnreviewedInstagramWorkerDrafts(tx, NOW);

      const [expired] = await tx
        .select({ total: count() })
        .from(schema.competitions)
        .where(eq(schema.competitions.deletedAt, NOW));
      expect(outcome).toEqual({ draftsDeleted: expired?.total, filesNotDeleted: 0 });
      expect((await competitionOf(tx, closed.id))?.deletedAt).toEqual(NOW);
      const fileRows = await tx
        .select()
        .from(schema.repostGuidebookFiles)
        .where(eq(schema.repostGuidebookFiles.competitionId, closed.id));
      expect(fileRows).toEqual([]);
      expect(state.storedObjects.has(fileKey)).toBe(false);
    });
  });

  it("counts a guidebook file whose delete fails and still deletes the expired worker draft", async () => {
    await inRollback(async (tx) => {
      const staffId = await seedStaff(tx);
      const closed = await makeWorkerDraft(tx, "2026-12-20");
      const fileKey = await storeGuidebookObject(closed.id);
      await attachGuidebookFile(
        { kind: "staff", userId: staffId },
        closed.id,
        { fileKey, fileName: "panduan.pdf" },
        tx,
      );
      state.deleteObject.mockRejectedValueOnce(new Error("r2_down"));

      const outcome = await expireUnreviewedInstagramWorkerDrafts(tx, NOW);

      expect(outcome.filesNotDeleted).toBe(1);
      expect((await competitionOf(tx, closed.id))?.deletedAt).toEqual(NOW);
      expect(state.storedObjects.has(fileKey)).toBe(true);
    });
  });

  it("empties how to register and the chat link of a worker draft that expires", async () => {
    await inRollback(async (tx) => {
      const closed = await createStaffRepostDraft(
        WORKER,
        {
          title: freshTitle(),
          categories: [
            {
              ...CABANG("2026-12-20"),
              registrationUrl: "https://wa.me/6281200000005",
              registrationInstructions: "Kirim email ke panitia.",
            },
          ],
        },
        tx,
        NOW,
        COLUMNS(NO_NOTES, null),
      );

      await expireUnreviewedInstagramWorkerDrafts(tx, NOW);

      const [cabang] = await categoryRowsOf(tx, closed.id);
      expect(cabang).toMatchObject({
        registrationUrl: null,
        registrationUrlKey: null,
        registrationInstructions: null,
      });
    });
  });

  it("deletes a worker draft once its last close has passed and keeps one still open, with no audit row", async () => {
    await inRollback(async (tx) => {
      const closed = await makeWorkerDraft(tx, "2026-12-20");
      const open = await makeWorkerDraft(tx, "2026-12-25");
      const auditBefore = await auditRowCountOf(tx);

      await expireUnreviewedInstagramWorkerDrafts(tx, NOW);

      const closedRow = await competitionOf(tx, closed.id);
      expect(closedRow?.deletedAt).toEqual(NOW);
      expect(closedRow?.updatedAt).toEqual(NOW);
      expect((await competitionOf(tx, open.id))?.deletedAt).toBeNull();
      expect(await auditRowCountOf(tx)).toBe(auditBefore);
    });
  });

  it("deletes a worker draft with no close 30 days after it was made, and not at 29 days", async () => {
    await inRollback(async (tx) => {
      const old = await makeWorkerDraft(tx, null);
      const young = await makeWorkerDraft(tx, null);
      // Planted directly: created_at is the database's own time, and no path sets it back.
      await tx
        .update(schema.competitions)
        .set({ createdAt: daysBefore(31) })
        .where(eq(schema.competitions.id, old.id));
      await tx
        .update(schema.competitions)
        .set({ createdAt: daysBefore(29) })
        .where(eq(schema.competitions.id, young.id));

      await expireUnreviewedInstagramWorkerDrafts(tx, NOW);

      expect((await competitionOf(tx, old.id))?.deletedAt).toEqual(NOW);
      expect((await competitionOf(tx, young.id))?.deletedAt).toBeNull();
    });
  });

  it("never deletes a staff draft without the worker's mark, a published worker listing or a draft deleted before", async () => {
    await inRollback(async (tx) => {
      const staffId = await seedStaff(tx);
      const staffDraft = await makeStaffDraft(tx, staffId, "2026-12-20");
      const published = await makeWorkerDraft(tx, "2026-12-20");
      await plantStatusPublished(tx, published.id);
      const deletedEarlier = await makeWorkerDraft(tx, "2026-12-20");
      await deleteStaffRepostDraft(staffId, deletedEarlier.id, tx, daysBefore(2));

      await expireUnreviewedInstagramWorkerDrafts(tx, NOW);

      expect((await competitionOf(tx, staffDraft.id))?.deletedAt).toBeNull();
      expect((await competitionOf(tx, published.id))?.deletedAt).toBeNull();
      expect((await competitionOf(tx, deletedEarlier.id))?.deletedAt).toEqual(daysBefore(2));
    });
  });
});

describe.skipIf(skipWithoutDatabase)("the removal of the Instagram worker's deleted drafts", () => {
  it("removes the stored guidebook files of a deleted worker draft before its row", async () => {
    await inRollback(async (tx) => {
      const staffId = await seedStaff(tx);
      const draft = await makeWorkerDraft(tx, "2027-01-10");
      const fileKey = await storeGuidebookObject(draft.id);
      await deleteStaffRepostDraft(staffId, draft.id, tx, daysBefore(8));
      const rowExistedAtEachDelete: boolean[] = [];
      state.deleteObject.mockImplementation(async (deletedKey: string) => {
        rowExistedAtEachDelete.push(Boolean(await competitionOf(tx, draft.id)));
        await deleteObjectAndForget(deletedKey);
      });

      const removed = await purgeDeletedInstagramWorkerDraft(tx, draft.id, NOW);

      expect(removed).toBe(true);
      expect(state.storedObjects.has(fileKey)).toBe(false);
      expect(rowExistedAtEachDelete).toEqual([true]);
      expect(await competitionOf(tx, draft.id)).toBeUndefined();
    });
  });

  it("keeps the row when a guidebook file cannot be deleted", async () => {
    await inRollback(async (tx) => {
      const staffId = await seedStaff(tx);
      const draft = await makeWorkerDraft(tx, "2027-01-10");
      await storeGuidebookObject(draft.id);
      await deleteStaffRepostDraft(staffId, draft.id, tx, daysBefore(8));
      state.deleteObject.mockRejectedValueOnce(new Error("r2_down"));

      await expect(purgeDeletedInstagramWorkerDraft(tx, draft.id, NOW)).rejects.toThrow("r2_down");

      expect(await competitionOf(tx, draft.id)).toBeDefined();

      const secondTry = await purgeDeletedInstagramWorkerDraft(tx, draft.id, NOW);

      expect(secondTry).toBe(true);
      expect(await competitionOf(tx, draft.id)).toBeUndefined();
    });
  });

  it("removes a worker draft deleted more than 7 days ago with its posters first, and keeps one deleted 6 days ago", async () => {
    await inRollback(async (tx) => {
      const staffId = await seedStaff(tx);
      const eight = await makeWorkerDraft(tx, "2027-01-10");
      const eightPoster = await attachPoster(tx, eight.id);
      await deleteStaffRepostDraft(staffId, eight.id, tx, daysBefore(8));
      const six = await makeWorkerDraft(tx, "2027-01-10");
      const sixPoster = await attachPoster(tx, six.id);
      await deleteStaffRepostDraft(staffId, six.id, tx, daysBefore(6));
      const pointer = await createStaffRepostDraft(
        WORKER,
        { title: freshTitle() },
        tx,
        NOW,
        COLUMNS(NO_NOTES, eight.id),
      );
      const seenPostId = freshPostId();
      const claim = { postId: seenPostId, account: "infolomba", permalink: null };
      await claimInstagramPost(tx, claim, daysBefore(8));
      await finishInstagramPost(tx, seenPostId, {
        outcome: "draft_created",
        draftId: eight.id,
        duplicateOfId: null,
        judulKey: null,
        organizerKey: null,
        latestCloseAt: null,
        modelCalls: 0,
      });
      const rowExistedAtEachDelete: boolean[] = [];
      state.deleteObject.mockImplementation(async (fileKey: string) => {
        rowExistedAtEachDelete.push(Boolean(await competitionOf(tx, eight.id)));
        await deleteObjectAndForget(fileKey);
      });
      const auditBefore = await auditRowCountOf(tx);

      const due = await listDeletedInstagramWorkerDraftsDue(tx, NOW);
      const removedEight = await purgeDeletedInstagramWorkerDraft(tx, eight.id, NOW);

      expect(due).toContain(eight.id);
      expect(due).not.toContain(six.id);
      expect(removedEight).toBe(true);
      expect(await competitionOf(tx, eight.id)).toBeUndefined();
      expect(await imageRowsOf(tx, eight.id)).toHaveLength(0);
      expect(await categoryRowsOf(tx, eight.id)).toHaveLength(0);
      expect([...state.storedObjects.keys()].some((key) => key === eightPoster)).toBe(false);
      expect(state.deleteObject).toHaveBeenCalledWith(eightPoster);
      expect(rowExistedAtEachDelete).toEqual([true]);
      expect((await competitionOf(tx, pointer.id))?.possibleDuplicateOfId).toBeNull();
      const seenRow = await seenRowOf(tx, seenPostId);
      expect(seenRow).toBeDefined();
      expect(seenRow?.draftId).toBeNull();

      const removedSix = await purgeDeletedInstagramWorkerDraft(tx, six.id, NOW);

      expect(removedSix).toBe(false);
      expect(await competitionOf(tx, six.id)).toBeDefined();
      expect(await imageRowsOf(tx, six.id)).toHaveLength(1);
      expect(state.storedObjects.has(sixPoster)).toBe(true);
      expect(state.deleteObject).not.toHaveBeenCalledWith(sixPoster);
      expect(await auditRowCountOf(tx)).toBe(auditBefore);
    });
  });

  it("never removes a deleted draft without the worker's mark", async () => {
    await inRollback(async (tx) => {
      const staffId = await seedStaff(tx);
      const staffDraft = await createStaffRepostDraft(staffId, { title: freshTitle() }, tx, NOW);
      const poster = await attachPoster(tx, staffDraft.id, staffId);
      await deleteStaffRepostDraft(staffId, staffDraft.id, tx, daysBefore(8));

      const due = await listDeletedInstagramWorkerDraftsDue(tx, NOW);
      const removed = await purgeDeletedInstagramWorkerDraft(tx, staffDraft.id, NOW);

      expect(due).not.toContain(staffDraft.id);
      expect(removed).toBe(false);
      expect(await competitionOf(tx, staffDraft.id)).toBeDefined();
      expect(state.storedObjects.has(poster)).toBe(true);
      expect(state.deleteObject).not.toHaveBeenCalled();
    });
  });

  it("never removes a deleted worker row that is published or not a staff repost", async () => {
    await inRollback(async (tx) => {
      const published = await makeWorkerDraft(tx, "2027-01-10");
      const publishedPoster = await attachPoster(tx, published.id);
      await plantStatusPublished(tx, published.id);
      // Planted: no path deletes a published listing.
      await tx
        .update(schema.competitions)
        .set({ deletedAt: daysBefore(8) })
        .where(eq(schema.competitions.id, published.id));
      // Planted: no path writes the worker mark on another channel, and the channel of a row never
      // changes, so the row is inserted whole. Its poster is an object under its prefix, because the
      // purge lists storage by prefix and an image row needs a path that refuses this channel.
      const [otherChannel] = await tx
        .insert(schema.competitions)
        .values({
          institutionId: await loadHouseWorkspaceId(tx),
          createdByUserId: WORKER,
          channel: "manual_repost",
          status: "draft",
          slug: `lomba-uji-saluran-${randomUUID()}`,
          title: freshTitle(),
          repostOrigin: "instagram_worker",
          deletedAt: daysBefore(8),
        })
        .returning({ id: schema.competitions.id });
      if (!otherChannel) throw new Error("No other-channel row");
      const otherChannelPoster = `${competitionImageKeyPrefix(otherChannel.id)}${randomUUID()}.png`;
      await putObject(otherChannelPoster, PNG_BYTES, "image/png");

      const due = await listDeletedInstagramWorkerDraftsDue(tx, NOW);
      const removedPublished = await purgeDeletedInstagramWorkerDraft(tx, published.id, NOW);
      const removedOtherChannel = await purgeDeletedInstagramWorkerDraft(tx, otherChannel.id, NOW);

      expect(due).not.toContain(published.id);
      expect(due).not.toContain(otherChannel.id);
      expect(removedPublished).toBe(false);
      expect(removedOtherChannel).toBe(false);
      expect(await competitionOf(tx, published.id)).toBeDefined();
      expect(await competitionOf(tx, otherChannel.id)).toBeDefined();
      expect(await imageRowsOf(tx, published.id)).toHaveLength(1);
      expect(state.storedObjects.has(publishedPoster)).toBe(true);
      expect(state.storedObjects.has(otherChannelPoster)).toBe(true);
      expect(state.deleteObject).not.toHaveBeenCalled();
    });
  });

  it("keeps the row and its image row when a poster cannot be deleted, so the next run tries again", async () => {
    await inRollback(async (tx) => {
      const staffId = await seedStaff(tx);
      const draft = await makeWorkerDraft(tx, "2027-01-10");
      await attachPoster(tx, draft.id);
      await deleteStaffRepostDraft(staffId, draft.id, tx, daysBefore(8));
      state.deleteObject.mockRejectedValueOnce(new Error("r2_down"));

      await expect(purgeDeletedInstagramWorkerDraft(tx, draft.id, NOW)).rejects.toThrow("r2_down");

      expect(await competitionOf(tx, draft.id)).toBeDefined();
      expect(await imageRowsOf(tx, draft.id)).toHaveLength(1);

      const secondTry = await purgeDeletedInstagramWorkerDraft(tx, draft.id, NOW);

      expect(secondTry).toBe(true);
      expect(await competitionOf(tx, draft.id)).toBeUndefined();
    });
  });
});

describe.skipIf(skipWithoutDatabase)("the removal of the Instagram worker's old seen posts", () => {
  it("removes seen rows older than 30 days, unfinished claims included, and keeps younger ones", async () => {
    await inRollback(async (tx) => {
      const finishedId = freshPostId();
      const unfinishedId = freshPostId();
      const youngId = freshPostId();
      const claimOf = (postId: string) => ({ postId, account: "infolomba", permalink: null });
      await claimInstagramPost(tx, claimOf(finishedId), daysBefore(31));
      await finishInstagramPost(tx, finishedId, {
        outcome: "duplicate",
        draftId: null,
        duplicateOfId: null,
        judulKey: null,
        organizerKey: null,
        latestCloseAt: null,
        modelCalls: 0,
      });
      await claimInstagramPost(tx, claimOf(unfinishedId), daysBefore(31));
      await claimInstagramPost(tx, claimOf(youngId), daysBefore(29));

      const removed = await purgeOldInstagramSeenPosts(tx, NOW);

      expect(removed).toBeGreaterThanOrEqual(2);
      expect(await seenRowOf(tx, finishedId)).toBeUndefined();
      expect(await seenRowOf(tx, unfinishedId)).toBeUndefined();
      expect(await seenRowOf(tx, youngId)).toBeDefined();
    });
  });
});
