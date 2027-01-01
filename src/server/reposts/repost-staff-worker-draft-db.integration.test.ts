// @vitest-environment node

// The staff list and the staff page of a draft the Instagram worker made, against real rows. Drafts
// are made through createStaffRepostDraft and removed through deleteStaffRepostDraft. A row is
// planted directly only where no production path reaches it, and each such place says so. Every
// case runs in a transaction that is always rolled back, and the transaction is handed to the code
// as its Database.

import { TransactionRollbackError, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, describe, expect, it } from "vitest";
import type { Database } from "@/server/db/client";
import * as schema from "@/server/db/schema";
import { INSTAGRAM_WORKER_USER_ID } from "@/server/instagram-worker/instagram-worker-account";
import type { RepostCabangInput } from "@/server/reposts/repost-category-fields";
import type { RepostInput } from "@/server/reposts/repost-fields";
import type { ReadingCheck } from "@/server/reposts/repost-reading-checks";
import {
  countStaffRepostsAwaitingReview,
  countStaffRepostsIncomplete,
  listStaffRepostPage,
  type StaffRepostListRow,
  type StaffRepostListView,
} from "@/server/reposts/repost-staff-list-query";
import {
  clearWorkerMissingImages,
  createStaffRepostDraft,
  deleteStaffRepostDraft,
  getStaffRepostDetail,
  type WorkerDraftColumns,
} from "@/server/reposts/repost-staff-service";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";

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
const NOW = new Date("2026-12-22T02:00:00Z");

const CHECK: ReadingCheck = {
  field: "registration_close",
  cabangIndex: null,
  cabangLabel: null,
  reason: "sources_differ",
  candidates: [
    { source: "poster", value: "2027-01-22" },
    { source: "caption", value: "2027-01-20" },
  ],
  suggestion: null,
};

const COLUMNS = (
  notes: WorkerDraftColumns["workerReviewNotes"],
  duplicateId: string | null,
): WorkerDraftColumns => ({
  repostOrigin: "instagram_worker",
  possibleDuplicateOfId: duplicateId,
  workerReviewNotes: notes,
  organizerInstagramHandle: null,
});

// Planted directly: no sign-up path creates a platform_ops account.
const seedStaff = async (tx: Database): Promise<string> => {
  const suffix = crypto.randomUUID();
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

const makeWorkerDraft = async (
  tx: Database,
  title: string,
  notes: WorkerDraftColumns["workerReviewNotes"],
  duplicateId: string | null,
) => createStaffRepostDraft(WORKER, { title }, tx, NOW, COLUMNS(notes, duplicateId));

const makeStaffDraft = async (tx: Database, staffId: string, title: string) =>
  createStaffRepostDraft(staffId, { title }, tx, NOW);

// Planted directly: publishing needs a complete repost, and these cases read only the status. The
// columns the table requires of a published repost are set with it.
const plantStatusPublished = async (tx: Database, competitionId: string): Promise<void> => {
  const part = crypto.randomUUID();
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
      registrationEndAt: new Date("2027-01-20T16:59:59Z"),
      registrationEndHasTime: false,
    })
    .where(eq(schema.competitions.id, competitionId));
};

const NO_NOTES = { checks: [], notes: [] };

// Every row of a view, on one page large enough to hold them all.
const rowsOfView = async (
  tx: Database,
  view: StaffRepostListView,
): Promise<StaffRepostListRow[]> => {
  const { rows } = await listStaffRepostPage(
    {
      view,
      filters: { text: "", status: null, origin: null },
      page: 1,
      pageSize: 10_000,
      now: NOW,
    },
    tx,
  );
  return rows;
};

describe.skipIf(skipWithoutDatabase)(
  "the staff repost list with the Instagram worker's drafts",
  () => {
    it("lists a worker draft with its mark and a staff draft without one", async () => {
      await inRollback(async (tx) => {
        const staffId = await seedStaff(tx);
        const workerDraft = await makeWorkerDraft(tx, "Olimpiade Sains Uji Tinjau", NO_NOTES, null);
        const staffDraft = await makeStaffDraft(tx, staffId, "Lomba Poster Uji Tinjau");

        const listed = await rowsOfView(tx, "all");

        expect(listed.find((item) => item.id === workerDraft.id)?.repostOrigin).toBe(
          "instagram_worker",
        );
        expect(listed.find((item) => item.id === staffDraft.id)?.repostOrigin).toBeNull();
      });
    });

    it("the review view lists the worker's drafts still in draft, and its count matches", async () => {
      await inRollback(async (tx) => {
        const staffId = await seedStaff(tx);
        const countBefore = await countStaffRepostsAwaitingReview(tx);
        const makeReadyWorkerDraft = () =>
          createStaffRepostDraft(
            WORKER,
            inputWith(completeCabang()),
            tx,
            NOW,
            COLUMNS(NO_NOTES, null),
          );
        const first = await makeReadyWorkerDraft();
        const second = await makeReadyWorkerDraft();
        const published = await makeReadyWorkerDraft();
        await clearWorkerMissingImages(WORKER, first.id, tx);
        await clearWorkerMissingImages(WORKER, second.id, tx);
        await plantStatusPublished(tx, published.id);
        const deleted = await makeWorkerDraft(tx, "Olimpiade Sains Uji Hapus", NO_NOTES, null);
        await deleteStaffRepostDraft(staffId, deleted.id, tx, NOW);
        const staffDraft = await makeStaffDraft(tx, staffId, "Lomba Poster Uji Tinjau");

        const waiting = await rowsOfView(tx, "awaiting_review");
        const waitingIds = waiting.map((item) => item.id);

        expect(waitingIds).toContain(first.id);
        expect(waitingIds).toContain(second.id);
        expect(waitingIds).not.toContain(published.id);
        expect(waitingIds).not.toContain(deleted.id);
        expect(waitingIds).not.toContain(staffDraft.id);
        for (const item of waiting) {
          expect(item.repostOrigin).toBe("instagram_worker");
          expect(item.status).toBe("draft");
        }
        expect(await countStaffRepostsAwaitingReview(tx)).toBe(countBefore + 2);
      });
    });

    it("lists a worker draft with missing fields only under Kurang lengkap, and one without only under Perlu ditinjau", async () => {
      await inRollback(async (tx) => {
        const incompleteBefore = await countStaffRepostsIncomplete(tx);
        const awaitingBefore = await countStaffRepostsAwaitingReview(tx);
        const lacking = await createStaffRepostDraft(
          WORKER,
          inputWith(completeCabang({ audience: [] })),
          tx,
          NOW,
          COLUMNS(NO_NOTES, null),
        );
        const ready = await createStaffRepostDraft(
          WORKER,
          inputWith(completeCabang()),
          tx,
          NOW,
          COLUMNS(NO_NOTES, null),
        );
        await clearWorkerMissingImages(WORKER, ready.id, tx);

        const incomplete = await rowsOfView(tx, "incomplete");
        const awaiting = await rowsOfView(tx, "awaiting_review");

        const incompleteIds = incomplete.map((item) => item.id);
        const awaitingIds = awaiting.map((item) => item.id);
        expect(incompleteIds).toContain(lacking.id);
        expect(incompleteIds).not.toContain(ready.id);
        expect(awaitingIds).toContain(ready.id);
        expect(awaitingIds).not.toContain(lacking.id);
        expect(incomplete.find((item) => item.id === lacking.id)?.workerMissingFields).toEqual([
          "categories.0.audience",
          "images",
        ]);
        expect(await countStaffRepostsIncomplete(tx)).toBe(incompleteBefore + 1);
        expect(await countStaffRepostsAwaitingReview(tx)).toBe(awaitingBefore + 1);
      });
    });
  },
);

describe.skipIf(skipWithoutDatabase)("the staff page of a draft the Instagram worker made", () => {
  const NOTES = {
    checks: [CHECK],
    notes: [
      "Ambil poster dari akun penyelenggara",
      "Sumber awal: https://www.instagram.com/p/UJI1/",
    ],
  };

  const titleOfDuplicate = "Lomba Poster Uji Tinjau";

  it("gives a worker draft its checks, its notes and the staff page of a possible duplicate staff draft", async () => {
    await inRollback(async (tx) => {
      const staffId = await seedStaff(tx);
      const staffDraft = await makeStaffDraft(tx, staffId, titleOfDuplicate);
      const workerDraft = await makeWorkerDraft(
        tx,
        "Olimpiade Sains Uji Tinjau",
        NOTES,
        staffDraft.id,
      );

      const detail = await getStaffRepostDetail(workerDraft.id, tx);

      expect(detail.workerReview).toEqual({
        checks: [CHECK],
        notes: NOTES.notes,
        possibleDuplicate: {
          kind: "staff_draft",
          title: titleOfDuplicate,
          href: `/admin/reposts/${staffDraft.id}`,
        },
      });
    });
  });

  it("links a published possible duplicate to its public page", async () => {
    await inRollback(async (tx) => {
      const staffId = await seedStaff(tx);
      const staffDraft = await makeStaffDraft(tx, staffId, titleOfDuplicate);
      await plantStatusPublished(tx, staffDraft.id);
      const workerDraft = await makeWorkerDraft(
        tx,
        "Olimpiade Sains Uji Tinjau",
        NOTES,
        staffDraft.id,
      );
      const [listing] = await tx
        .select({ slug: schema.competitions.slug, institutionSlug: schema.institutions.slug })
        .from(schema.competitions)
        .innerJoin(
          schema.institutions,
          eq(schema.institutions.id, schema.competitions.institutionId),
        )
        .where(eq(schema.competitions.id, staffDraft.id));
      if (!listing) throw new Error("No listing row");

      const detail = await getStaffRepostDetail(workerDraft.id, tx);

      expect(detail.workerReview?.possibleDuplicate).toEqual({
        kind: "published",
        title: titleOfDuplicate,
        href: `/competitions/${listing.institutionSlug}/${listing.slug}`,
      });
    });
  });

  it("names a possible duplicate that was deleted as gone", async () => {
    await inRollback(async (tx) => {
      const staffId = await seedStaff(tx);
      const staffDraft = await makeStaffDraft(tx, staffId, titleOfDuplicate);
      const workerDraft = await makeWorkerDraft(
        tx,
        "Olimpiade Sains Uji Tinjau",
        NOTES,
        staffDraft.id,
      );
      await deleteStaffRepostDraft(staffId, staffDraft.id, tx, NOW);

      const detail = await getStaffRepostDetail(workerDraft.id, tx);

      expect(detail.workerReview?.possibleDuplicate).toEqual({ kind: "gone" });
    });
  });

  it("a repost a person started carries no worker review", async () => {
    await inRollback(async (tx) => {
      const staffId = await seedStaff(tx);
      const staffDraft = await makeStaffDraft(tx, staffId, titleOfDuplicate);

      const detail = await getStaffRepostDetail(staffDraft.id, tx);

      expect(detail.workerReview).toBeNull();
    });
  });

  it("reads stored notes it cannot use as no notes", async () => {
    await inRollback(async (tx) => {
      const workerDraft = await makeWorkerDraft(tx, "Olimpiade Sains Uji Tinjau", NO_NOTES, null);
      // Planted directly: the worker never writes a column in a shape that is not its own.
      await tx
        .update(schema.competitions)
        .set({ workerReviewNotes: "teks" })
        .where(eq(schema.competitions.id, workerDraft.id));

      const fromText = await getStaffRepostDetail(workerDraft.id, tx);

      expect(fromText.workerReview).toMatchObject({ checks: [], notes: [] });

      await tx
        .update(schema.competitions)
        .set({ workerReviewNotes: { checks: "x", notes: [1, "Poster tidak bisa diambil"] } })
        .where(eq(schema.competitions.id, workerDraft.id));

      const fromMixed = await getStaffRepostDetail(workerDraft.id, tx);

      expect(fromMixed.workerReview).toMatchObject({
        checks: [],
        notes: ["Poster tidak bisa diambil"],
      });
    });
  });
});

const completeCabang = (overrides: Partial<RepostCabangInput> = {}): RepostCabangInput => ({
  title: "Cabang Uji",
  registrationEnd: { date: "2027-01-20", time: null },
  submissionDeadline: null,
  audience: ["sma_smk"],
  mode: "individual",
  minTeamSize: null,
  maxTeamSize: null,
  feeState: "free",
  feeBasis: null,
  feeWaves: [],
  prizeTotalAmount: null,
  prizeFirstAmount: null,
  topics: ["olympiad"],
  description: null,
  audienceNotStated: false,
  topicsNotStated: false,
  registrationUrl: `https://lomba.example/daftar/${crypto.randomUUID()}`,
  ...overrides,
});

const inputWith = (cabang: RepostCabangInput): RepostInput => ({
  title: "Olimpiade Sains Uji Lengkap",
  organizerDisplayName: "Himpunan Uji",
  categories: [cabang],
});

const missingFieldsOf = async (tx: Database, competitionId: string): Promise<unknown> => {
  const [row] = await tx
    .select({ workerMissingFields: schema.competitions.workerMissingFields })
    .from(schema.competitions)
    .where(eq(schema.competitions.id, competitionId));
  if (!row) throw new Error("No listing row");
  return row.workerMissingFields;
};

describe.skipIf(skipWithoutDatabase)("what a worker draft records as missing", () => {
  const makeDraftFrom = (tx: Database, input: RepostInput) =>
    createStaffRepostDraft(WORKER, input, tx, NOW, COLUMNS(NO_NOTES, null));

  it("a worker draft records what the publish check lacks, apart from the source", async () => {
    await inRollback(async (tx) => {
      const complete = await makeDraftFrom(tx, inputWith(completeCabang()));
      const noAudience = await makeDraftFrom(tx, inputWith(completeCabang({ audience: [] })));

      expect(complete.workerMissingFields).toEqual(["images"]);
      expect(await missingFieldsOf(tx, complete.id)).toEqual(["images"]);
      expect(noAudience.workerMissingFields).toEqual(["categories.0.audience", "images"]);
      expect(await missingFieldsOf(tx, noAudience.id)).toEqual(["categories.0.audience", "images"]);
    });
  });

  it("a past close gets a key of its own", async () => {
    await inRollback(async (tx) => {
      const past = completeCabang({ registrationEnd: { date: "2026-12-21", time: null } });

      const draft = await makeDraftFrom(tx, inputWith(past));

      expect(draft.workerMissingFields).toEqual(
        expect.arrayContaining(["categories.0.registrationEndPast"]),
      );
    });
  });

  it("a staff draft keeps no missing fields", async () => {
    await inRollback(async (tx) => {
      const staffId = await seedStaff(tx);

      const draft = await createStaffRepostDraft(staffId, inputWith(completeCabang()), tx, NOW);

      expect(draft.workerMissingFields).toBeNull();
      expect(await missingFieldsOf(tx, draft.id)).toBeNull();
    });
  });

  it("clearing the images key empties a complete draft", async () => {
    await inRollback(async (tx) => {
      const complete = await makeDraftFrom(tx, inputWith(completeCabang()));
      const noAudience = await makeDraftFrom(tx, inputWith(completeCabang({ audience: [] })));

      const afterComplete = await clearWorkerMissingImages(WORKER, complete.id, tx);
      const afterNoAudience = await clearWorkerMissingImages(WORKER, noAudience.id, tx);

      expect(afterComplete).toBeNull();
      expect(await missingFieldsOf(tx, complete.id)).toBeNull();
      expect(afterNoAudience).toEqual(["categories.0.audience"]);
      expect(await missingFieldsOf(tx, noAudience.id)).toEqual(["categories.0.audience"]);
    });
  });
});
