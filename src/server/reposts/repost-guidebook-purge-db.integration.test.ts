// @vitest-environment node

// The daily removal of unused guidebook files, run through the retention job against real rows.
// Drafts are made and taken down through the repost services and files are attached through
// attachGuidebookFile. Storage is replaced where it is imported, so no request leaves the test. A
// row is written directly only where each such place says so. Every case runs in a transaction that
// is always rolled back.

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
  headObject: async (fileKey: string) => {
    const lastModified = state.objects.get(fileKey);
    return lastModified ? { sizeBytes: 2000, contentType: null, lastModified } : null;
  },
  // Every stored object here is a PDF by its first bytes.
  readObjectHead: async () => new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37]),
  listObjects: async (prefix: string) =>
    [...state.objects]
      .filter(([fileKey]) => fileKey.startsWith(prefix))
      .map(([key, lastModified]) => ({ key, lastModified })),
  deleteObject: async (fileKey: string) => {
    if (state.failingKeys.has(fileKey)) throw new Error("storage refused the delete");
    state.objects.delete(fileKey);
  },
}));

import { logger } from "@/lib/logger";
import {
  processRetentionPurgeJob,
  type RetentionPurgeJob,
} from "@/server/async/jobs/retention-purge";
import { removeRegistrationContacts } from "@/server/reposts/repost-category-store";
import { purgeUnusedGuidebookFiles } from "@/server/reposts/repost-guidebook-purge";
import { guidebookKeyPrefix } from "@/server/reposts/repost-guidebook-store";
import { attachGuidebookFile } from "@/server/reposts/repost-guidebook-upload";
import {
  createStaffRepostDraft,
  takedownRepostAsStaff,
} from "@/server/reposts/repost-staff-service";

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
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
  for (const spy of Object.values(loggerSpies)) spy.mockImplementation(() => undefined);
});

const storeFile = (fileKey: string, ageMs: number): string => {
  state.objects.set(fileKey, new Date(Date.now() - ageMs));
  return fileKey;
};

const newGuidebookKey = (competitionId: string): string =>
  `${guidebookKeyPrefix(competitionId)}${randomUUID()}.pdf`;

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
      emailVerified: new Date(),
      candidateVerifiedAt: new Date(),
    })
    .returning({ id: schema.users.id });
  if (!row) throw new Error("No staff row");
  return row.id;
};

const makeStaffDraft = (
  tx: Database,
  staffId: string,
  cabang: {
    registrationUrl?: string;
    registrationInstructions?: string;
    feeState?: "stated";
    feeBasis?: "per_person";
    feeWaves?: { name: string; amount: number; endsOn: null }[];
  } = {},
) =>
  createStaffRepostDraft(
    staffId,
    {
      title: `Lomba Uji Panduan ${randomUUID()}`,
      categories: [
        {
          title: "Cabang Poster",
          registrationEnd: { date: "2027-06-30", time: null },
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
          topics: ["design"],
          description: null,
          audienceNotStated: false,
          topicsNotStated: false,
          ...cabang,
        },
      ],
    },
    tx,
  );

type AttachedFile = { id: string; fileKey: string };

// The file is attached while it is new. Its row and its object then age, both planted directly.
const attachAgedFile = async (
  tx: Database,
  staffId: string,
  competitionId: string,
  ageMs: number,
): Promise<AttachedFile> => {
  const fileKey = storeFile(newGuidebookKey(competitionId), 0);
  const file = await attachGuidebookFile(
    { kind: "staff", userId: staffId },
    competitionId,
    { fileKey, fileName: "panduan.pdf" },
    tx,
  );
  await tx
    .update(schema.repostGuidebookFiles)
    .set({ uploadedAt: new Date(Date.now() - ageMs) })
    .where(eq(schema.repostGuidebookFiles.id, file.id));
  storeFile(fileKey, ageMs);
  return { id: file.id, fileKey };
};

// Planted directly: the pointer a save writes. The purge reads nothing else of the save.
const nameOnCabang = async (tx: Database, competitionId: string, fileId: string): Promise<void> => {
  await tx
    .update(schema.competitionCategories)
    .set({ guidebookFileId: fileId })
    .where(eq(schema.competitionCategories.competitionId, competitionId));
};

// Planted directly: publishing needs a complete repost, and the takedown reads only the status. The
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
      registrationEndHasTime: false,
    })
    .where(eq(schema.competitions.id, competitionId));
};

const fileIdsOf = async (tx: Database, competitionId: string): Promise<string[]> => {
  const rows = await tx
    .select({ id: schema.repostGuidebookFiles.id })
    .from(schema.repostGuidebookFiles)
    .where(eq(schema.repostGuidebookFiles.competitionId, competitionId));
  return rows.map((row) => row.id);
};

const guidebookPurgeOutcome = (): unknown =>
  loggerSpies.info.mock.calls.find(
    ([event]) => event === "retention.purge.guidebook_files_completed",
  )?.[1];

describe.skipIf(skipWithoutDatabase)("the daily purge of guidebook files, real database", () => {
  it("deletes a file row older than a day that no cabang names, and its object", async () => {
    await inRollback(async (tx) => {
      const staffId = await seedStaff(tx);
      const draft = await makeStaffDraft(tx, staffId);
      const unused = await attachAgedFile(tx, staffId, draft.id, 25 * HOUR_MS);

      await processRetentionPurgeJob(job);

      expect(await fileIdsOf(tx, draft.id)).toEqual([]);
      expect(state.objects.has(unused.fileKey)).toBe(false);
      expect(guidebookPurgeOutcome()).toMatchObject({ fileRowsRemoved: 1 });
    });
  });

  it("keeps the row and the object a cabang names, however old, also of a repost staff took down", async () => {
    await inRollback(async (tx) => {
      const staffId = await seedStaff(tx);
      const live = await makeStaffDraft(tx, staffId);
      const liveFile = await attachAgedFile(tx, staffId, live.id, 300 * HOUR_MS);
      await nameOnCabang(tx, live.id, liveFile.id);
      const takenDown = await makeStaffDraft(tx, staffId);
      const takenDownFile = await attachAgedFile(tx, staffId, takenDown.id, 300 * HOUR_MS);
      await nameOnCabang(tx, takenDown.id, takenDownFile.id);
      await plantStatusPublished(tx, takenDown.id);
      await takedownRepostAsStaff(staffId, takenDown.id, "Diturunkan.", tx);

      await processRetentionPurgeJob(job);

      for (const [competitionId, file] of [
        [live.id, liveFile],
        [takenDown.id, takenDownFile],
      ] as const) {
        expect(await fileIdsOf(tx, competitionId)).toEqual([file.id]);
        expect(state.objects.has(file.fileKey)).toBe(true);
      }
    });
  });

  // Planted directly: a takedown of the given kind, as old as the given number of days, on a draft
  // that holds one named file.
  const plantTakenDownWithAFile = async (
    tx: Database,
    staffId: string,
    kind: "organizer_request" | "staff",
    days: number,
  ): Promise<{ competitionId: string; file: AttachedFile }> => {
    const draft = await makeStaffDraft(tx, staffId);
    const file = await attachAgedFile(tx, staffId, draft.id, 25 * HOUR_MS);
    await nameOnCabang(tx, draft.id, file.id);
    await plantStatusPublished(tx, draft.id);
    await tx
      .update(schema.competitions)
      .set({ takenDownAt: new Date(Date.now() - days * DAY_MS), takenDownKind: kind })
      .where(eq(schema.competitions.id, draft.id));
    return { competitionId: draft.id, file };
  };

  const namedFileIdsOf = async (tx: Database, competitionId: string): Promise<unknown[]> => {
    const rows = await tx
      .select({ fileId: schema.competitionCategories.guidebookFileId })
      .from(schema.competitionCategories)
      .where(eq(schema.competitionCategories.competitionId, competitionId));
    return rows.map((row) => row.fileId);
  };

  it("leaves the file of a takedown for the organiser at 29 days", async () => {
    await inRollback(async (tx) => {
      const staffId = await seedStaff(tx);
      const { competitionId, file } = await plantTakenDownWithAFile(
        tx,
        staffId,
        "organizer_request",
        29,
      );

      await processRetentionPurgeJob(job);

      expect(await fileIdsOf(tx, competitionId)).toEqual([file.id]);
      expect(await namedFileIdsOf(tx, competitionId)).toEqual([file.id]);
      expect(state.objects.has(file.fileKey)).toBe(true);
      expect(guidebookPurgeOutcome()).toMatchObject({ filesOfFinalTakedownsRemoved: 0 });
    });
  });

  it("deletes the row, the pointer and the object of a takedown for the organiser at 30 days", async () => {
    await inRollback(async (tx) => {
      const staffId = await seedStaff(tx);
      const { competitionId, file } = await plantTakenDownWithAFile(
        tx,
        staffId,
        "organizer_request",
        30,
      );

      await processRetentionPurgeJob(job);

      expect(await fileIdsOf(tx, competitionId)).toEqual([]);
      expect(await namedFileIdsOf(tx, competitionId)).toEqual([null]);
      expect(state.objects.has(file.fileKey)).toBe(false);
      expect(guidebookPurgeOutcome()).toMatchObject({ filesOfFinalTakedownsRemoved: 1 });
    });
  });

  it("leaves the file of a staff takedown of any age", async () => {
    await inRollback(async (tx) => {
      const staffId = await seedStaff(tx);
      const { competitionId, file } = await plantTakenDownWithAFile(tx, staffId, "staff", 400);

      await processRetentionPurgeJob(job);

      expect(await fileIdsOf(tx, competitionId)).toEqual([file.id]);
      expect(state.objects.has(file.fileKey)).toBe(true);
    });
  });

  it("deletes the text and the chat links of a takedown for the organiser that holds no file, and finds nothing the next time", async () => {
    await inRollback(async (tx) => {
      const staffId = await seedStaff(tx);
      const chatLink = "https://wa.me/6281200000000";
      const draft = await makeStaffDraft(tx, staffId, {
        registrationUrl: chatLink,
        registrationInstructions: "Kirim email ke panitia.",
      });
      await plantStatusPublished(tx, draft.id);
      // Planted directly: an older repost also holds its link on the row, and the takedown is old.
      await tx
        .update(schema.competitions)
        .set({
          registrationUrl: chatLink,
          registrationUrlKey: "wa.me/6281200000000",
          takenDownAt: new Date(Date.now() - 30 * DAY_MS),
          takenDownKind: "organizer_request",
        })
        .where(eq(schema.competitions.id, draft.id));

      await processRetentionPurgeJob(job);

      const [cabang] = await tx
        .select()
        .from(schema.competitionCategories)
        .where(eq(schema.competitionCategories.competitionId, draft.id));
      expect(cabang).toMatchObject({
        registrationUrl: null,
        registrationUrlKey: null,
        registrationInstructions: null,
      });
      const [row] = await tx
        .select()
        .from(schema.competitions)
        .where(eq(schema.competitions.id, draft.id));
      expect(row).toMatchObject({ registrationUrl: null, registrationUrlKey: null });
      expect(guidebookPurgeOutcome()).toMatchObject({ finalTakedownRepostsEmptied: 1 });

      loggerSpies.info.mockClear();
      await processRetentionPurgeJob(job);

      expect(guidebookPurgeOutcome()).toMatchObject({ finalTakedownRepostsEmptied: 0 });
    });
  });

  it("deletes the notes of the reader of a takedown that holds nothing else, and finds nothing the next time", async () => {
    await inRollback(async (tx) => {
      const staffId = await seedStaff(tx);
      const draft = await makeStaffDraft(tx, staffId);
      await plantStatusPublished(tx, draft.id);
      // Planted directly: only the reader writes its notes, and the takedown is old.
      await tx
        .update(schema.competitions)
        .set({
          workerReviewNotes: { checks: [], notes: ["Nomor di postingan: 081200000000"] },
          takenDownAt: new Date(Date.now() - 30 * DAY_MS),
          takenDownKind: "organizer_request",
        })
        .where(eq(schema.competitions.id, draft.id));

      await processRetentionPurgeJob(job);

      const [row] = await tx
        .select()
        .from(schema.competitions)
        .where(eq(schema.competitions.id, draft.id));
      expect(row?.workerReviewNotes).toBeNull();
      expect(guidebookPurgeOutcome()).toMatchObject({ finalTakedownRepostsEmptied: 1 });

      loggerSpies.info.mockClear();
      await processRetentionPurgeJob(job);

      expect(guidebookPurgeOutcome()).toMatchObject({ finalTakedownRepostsEmptied: 0 });
    });
  });

  const priceNamesOf = async (tx: Database, competitionId: string): Promise<unknown[]> => {
    const rows = await tx
      .select({ name: schema.competitionCategoryFeeWaves.name })
      .from(schema.competitionCategoryFeeWaves)
      .innerJoin(
        schema.competitionCategories,
        eq(schema.competitionCategories.id, schema.competitionCategoryFeeWaves.categoryId),
      )
      .where(eq(schema.competitionCategories.competitionId, competitionId));
    return rows.map((row) => row.name);
  };

  it("gives the price name of a takedown that holds nothing else its neutral name, and finds nothing the next time", async () => {
    await inRollback(async (tx) => {
      const staffId = await seedStaff(tx);
      const name = "Transfer BCA 1234567890 a.n. Budi";
      const draft = await makeStaffDraft(tx, staffId, {
        feeState: "stated",
        feeBasis: "per_person",
        feeWaves: [{ name, amount: 75000, endsOn: null }],
      });
      await plantStatusPublished(tx, draft.id);
      // Planted directly: the takedown is old.
      await tx
        .update(schema.competitions)
        .set({
          takenDownAt: new Date(Date.now() - 30 * DAY_MS),
          takenDownKind: "organizer_request",
        })
        .where(eq(schema.competitions.id, draft.id));

      await processRetentionPurgeJob(job);

      expect(await priceNamesOf(tx, draft.id)).toEqual(["Harga 1"]);
      expect(guidebookPurgeOutcome()).toMatchObject({ finalTakedownRepostsEmptied: 1 });

      loggerSpies.info.mockClear();
      await processRetentionPurgeJob(job);

      expect(guidebookPurgeOutcome()).toMatchObject({ finalTakedownRepostsEmptied: 0 });
    });
  });

  it("leaves the price name of a hosted competition as it is", async () => {
    await inRollback(async (tx) => {
      const staffId = await seedStaff(tx);
      const draft = await makeStaffDraft(tx, staffId);
      const [repost] = await tx
        .select({ institutionId: schema.competitions.institutionId })
        .from(schema.competitions)
        .where(eq(schema.competitions.id, draft.id));
      // Planted directly: no hosted save stores a price name.
      const [hosted] = await tx
        .insert(schema.competitions)
        .values({
          institutionId: repost!.institutionId,
          createdByUserId: staffId,
          slug: `hosted-${randomUUID()}`,
          title: "Lomba Hosted Uji",
        })
        .returning({ id: schema.competitions.id });
      const [cabang] = await tx
        .insert(schema.competitionCategories)
        .values({ competitionId: hosted!.id, position: 0, title: "Cabang Hosted" })
        .returning({ id: schema.competitionCategories.id });
      await tx.insert(schema.competitionCategoryFeeWaves).values({
        categoryId: cabang!.id,
        position: 0,
        amount: 75000,
        name: "Harga panitia",
      });

      const emptied = await removeRegistrationContacts(tx as never, [hosted!.id]);

      expect(emptied).toEqual([]);
      expect(await priceNamesOf(tx, hosted!.id)).toEqual(["Harga panitia"]);
    });
  });

  it("keeps a row and an object younger than a day", async () => {
    await inRollback(async (tx) => {
      const staffId = await seedStaff(tx);
      const draft = await makeStaffDraft(tx, staffId);
      const young = await attachAgedFile(tx, staffId, draft.id, 23 * HOUR_MS);
      const youngObject = storeFile(newGuidebookKey(draft.id), 23 * HOUR_MS);

      await processRetentionPurgeJob(job);

      expect(await fileIdsOf(tx, draft.id)).toEqual([young.id]);
      expect([...state.objects.keys()].sort()).toEqual([young.fileKey, youngObject].sort());
    });
  });

  it("deletes a stored file older than a day that no row names", async () => {
    await inRollback(async (tx) => {
      const staffId = await seedStaff(tx);
      const draft = await makeStaffDraft(tx, staffId);
      const unnamed = storeFile(newGuidebookKey(draft.id), 25 * HOUR_MS);

      await processRetentionPurgeJob(job);

      expect(state.objects.has(unnamed)).toBe(false);
      expect(guidebookPurgeOutcome()).toMatchObject({ filesDeleted: 1, filesUnknown: 0 });
    });
  });

  it("leaves a key it cannot place and counts it", async () => {
    await inRollback(async (tx) => {
      const staffId = await seedStaff(tx);
      const draft = await makeStaffDraft(tx, staffId);
      const nested = storeFile(`${guidebookKeyPrefix(draft.id)}a/b.pdf`, 25 * HOUR_MS);
      const flat = storeFile(`repost-guidebooks/${draft.id}.pdf`, 25 * HOUR_MS);
      const unknown = storeFile(newGuidebookKey(randomUUID()), 48 * HOUR_MS);

      await processRetentionPurgeJob(job);

      expect([...state.objects.keys()].sort()).toEqual([nested, flat, unknown].sort());
      expect(guidebookPurgeOutcome()).toMatchObject({ filesDeleted: 0, filesUnknown: 3 });
    });
  });

  it("counts a file it could not delete and goes on, among the unreferenced files", async () => {
    await inRollback(async (tx) => {
      const staffId = await seedStaff(tx);
      const draft = await makeStaffDraft(tx, staffId);
      const stuck = storeFile(newGuidebookKey(draft.id), 25 * HOUR_MS);
      storeFile(newGuidebookKey(draft.id), 25 * HOUR_MS);
      state.failingKeys.add(stuck);

      await processRetentionPurgeJob(job);

      expect(guidebookPurgeOutcome()).toMatchObject({ filesNotDeleted: 1, filesDeleted: 1 });
    });
  });

  it("counts a file it could not delete and goes on, among the unused file rows", async () => {
    await inRollback(async (tx) => {
      const staffId = await seedStaff(tx);
      const draft = await makeStaffDraft(tx, staffId);
      const stuck = await attachAgedFile(tx, staffId, draft.id, 25 * HOUR_MS);
      const next = await attachAgedFile(tx, staffId, draft.id, 25 * HOUR_MS);
      // Planted directly: an object this young is left by the step over unreferenced files.
      storeFile(stuck.fileKey, 23 * HOUR_MS);
      state.failingKeys.add(stuck.fileKey);

      await processRetentionPurgeJob(job);

      expect(state.objects.has(next.fileKey)).toBe(false);
      expect(guidebookPurgeOutcome()).toMatchObject({ filesNotDeleted: 1, fileRowsRemoved: 2 });
    });
  });

  it("counts a file it could not delete and goes on, among the final takedowns", async () => {
    await inRollback(async (tx) => {
      const staffId = await seedStaff(tx);
      const stuck = await plantTakenDownWithAFile(tx, staffId, "organizer_request", 30);
      const next = await plantTakenDownWithAFile(tx, staffId, "organizer_request", 30);
      // Planted directly: an object this young is left by the step over unreferenced files.
      storeFile(stuck.file.fileKey, 23 * HOUR_MS);
      state.failingKeys.add(stuck.file.fileKey);

      await processRetentionPurgeJob(job);

      expect(state.objects.has(next.file.fileKey)).toBe(false);
      expect(guidebookPurgeOutcome()).toMatchObject({
        filesNotDeleted: 1,
        filesOfFinalTakedownsRemoved: 2,
      });
    });
  });

  it("counts a repost of a final takedown that could not be emptied as one and goes on", async () => {
    await inRollback(async (tx) => {
      const staffId = await seedStaff(tx);
      await plantTakenDownWithAFile(tx, staffId, "organizer_request", 30);
      await plantTakenDownWithAFile(tx, staffId, "organizer_request", 30);
      // The first transaction this purge opens empties the first repost of a final takedown.
      const transaction = vi.spyOn(tx, "transaction");
      transaction.mockRejectedValueOnce(new Error("the repost could not be locked"));

      const outcome = await purgeUnusedGuidebookFiles(tx, new Date());
      transaction.mockRestore();

      expect(outcome).toMatchObject({ filesNotDeleted: 1, finalTakedownRepostsEmptied: 1 });
    });
  });

  it("logs a failed delete and goes on to the next file", async () => {
    await inRollback(async (tx) => {
      const staffId = await seedStaff(tx);
      const draft = await makeStaffDraft(tx, staffId);
      const stuck = storeFile(newGuidebookKey(draft.id), 25 * HOUR_MS);
      const next = storeFile(newGuidebookKey(draft.id), 25 * HOUR_MS);
      state.failingKeys.add(stuck);

      await processRetentionPurgeJob(job);

      expect([...state.objects.keys()]).toEqual([stuck]);
      expect(state.objects.has(next)).toBe(false);
      expect(loggerSpies.error).toHaveBeenCalledWith("repost.guidebook.purge-delete-failed", {
        fileKey: stuck,
        error: "storage refused the delete",
      });
      expect(guidebookPurgeOutcome()).toMatchObject({ filesDeleted: 1 });
    });
  });
});
