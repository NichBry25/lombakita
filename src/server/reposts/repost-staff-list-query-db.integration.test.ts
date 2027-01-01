// @vitest-environment node

// The search, the filters and the pages of the staff repost list, against real rows. Drafts are made
// through createStaffRepostDraft. A row is planted directly only where no production path reaches
// it, and each such place says so. Every case runs in a transaction that is always rolled back, and
// the transaction is handed to the code as its Database.

import { TransactionRollbackError, eq, inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, describe, expect, it } from "vitest";
import { repostListStatusOf } from "@/components/reposts/repost-list-status";
import {
  REPOST_LIST_WORDS,
  type RepostListStatusKey,
} from "@/lib/language/words/repost-list-words";
import type { Database } from "@/server/db/client";
import * as schema from "@/server/db/schema";
import { INSTAGRAM_WORKER_USER_ID } from "@/server/instagram-worker/instagram-worker-account";
import type { RepostCabangInput } from "@/server/reposts/repost-category-fields";
import type { RepostInput } from "@/server/reposts/repost-fields";
import {
  listStaffRepostPage,
  type StaffRepostPageQuery,
} from "@/server/reposts/repost-staff-list-query";
import {
  clearWorkerMissingImages,
  createStaffRepostDraft,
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
const PAST = new Date("2026-12-01T16:59:59Z");
const AHEAD = new Date("2027-01-20T16:59:59Z");

const WORKER_COLUMNS: WorkerDraftColumns = {
  repostOrigin: "instagram_worker",
  possibleDuplicateOfId: null,
  workerReviewNotes: { checks: [], notes: [] },
  organizerInstagramHandle: null,
};

// A word of its own, so that a search meets the rows of its own case only.
const freshWord = (): string => crypto.randomUUID().slice(0, 8);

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

const makeStaffDraft = (tx: Database, staffId: string, input: RepostInput) =>
  createStaffRepostDraft(staffId, input, tx, NOW);

const makeWorkerDraft = (tx: Database, input: RepostInput) =>
  createStaffRepostDraft(WORKER, input, tx, NOW, WORKER_COLUMNS);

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
      registrationEndAt: AHEAD,
      registrationEndHasTime: false,
    })
    .where(eq(schema.competitions.id, competitionId));
};

// Planted directly: the facts a list reads, set without the steps that lead to them.
const plantFacts = async (
  tx: Database,
  competitionId: string,
  facts: Partial<typeof schema.competitions.$inferInsert>,
): Promise<void> => {
  await tx.update(schema.competitions).set(facts).where(eq(schema.competitions.id, competitionId));
};

const queryPage = (tx: Database, query: Partial<StaffRepostPageQuery>) =>
  listStaffRepostPage(
    {
      view: "all",
      filters: { text: "", status: null, origin: null },
      page: 1,
      pageSize: 50,
      now: NOW,
      ...query,
    },
    tx,
  );

const searchFor = (tx: Database, text: string) =>
  queryPage(tx, { filters: { text, status: null, origin: null } });

const idsOf = (result: { rows: { id: string }[] }): string[] => result.rows.map((row) => row.id);

describe.skipIf(skipWithoutDatabase)("the read of the staff repost list", () => {
  it("a part of the title in other letters finds the repost", async () => {
    await inRollback(async (tx) => {
      const staffId = await seedStaff(tx);
      const word = freshWord();
      const draft = await makeStaffDraft(tx, staffId, { title: `Olimpiade Biologi ${word}` });

      const found = await searchFor(tx, `IOLOGI ${word.toUpperCase()}`);

      expect(idsOf(found)).toEqual([draft.id]);
      expect(found.total).toBe(1);
    });
  });

  it("the name of a cabang and the name of the organiser find it too, and another repost stays out", async () => {
    await inRollback(async (tx) => {
      const staffId = await seedStaff(tx);
      const word = freshWord();
      const wanted = await makeStaffDraft(tx, staffId, {
        title: `Lomba Nasional ${freshWord()}`,
        organizerDisplayName: `Himpunan Kimia ${word}`,
        categories: [completeCabang({ title: `Debat ${word}` })],
      });
      await makeStaffDraft(tx, staffId, {
        title: `Lomba Lain ${freshWord()}`,
        organizerDisplayName: "Himpunan Uji",
        categories: [completeCabang()],
      });

      const byCabang = await searchFor(tx, `debat ${word}`);
      const byOrganizer = await searchFor(tx, `kimia ${word}`);

      expect(idsOf(byCabang)).toEqual([wanted.id]);
      expect(byCabang.total).toBe(1);
      expect(idsOf(byOrganizer)).toEqual([wanted.id]);
      expect(byOrganizer.total).toBe(1);
    });
  });

  it("a typed % or _ is no wildcard", async () => {
    await inRollback(async (tx) => {
      const staffId = await seedStaff(tx);
      const word = freshWord();
      const percent = await makeStaffDraft(tx, staffId, { title: `${word} Diskon 100% Uji` });
      await makeStaffDraft(tx, staffId, { title: `${word} Diskon 1000 Uji` });
      const underscore = await makeStaffDraft(tx, staffId, { title: `Tim_A ${word}` });
      await makeStaffDraft(tx, staffId, { title: `TimXA ${word}` });

      const byPercent = await searchFor(tx, `${word} Diskon 100%`);
      const byUnderscore = await searchFor(tx, `tim_a ${word}`);

      expect(idsOf(byPercent)).toEqual([percent.id]);
      expect(idsOf(byUnderscore)).toEqual([underscore.id]);
    });
  });

  it("each status filter gives exactly the rows whose shown status it names", async () => {
    await inRollback(async (tx) => {
      const staffId = await seedStaff(tx);
      const word = freshWord();
      const makeRow = async (name: string): Promise<string> => {
        const draft = await makeStaffDraft(tx, staffId, { title: `${name} ${word}` });
        return draft.id;
      };
      const draft = await makeRow("Draf");
      const draftPastClose = await makeRow("Draf Lewat");
      await plantFacts(tx, draftPastClose, {
        registrationEndAt: PAST,
        registrationEndHasTime: false,
      });
      const live = await makeRow("Tayang");
      await plantStatusPublished(tx, live);
      const closedNow = await makeRow("Tutup");
      await plantStatusPublished(tx, closedNow);
      await plantFacts(tx, closedNow, { registrationEndAt: NOW });
      const takenDown = await makeRow("Turun");
      await plantStatusPublished(tx, takenDown);
      await plantFacts(tx, takenDown, { takenDownAt: PAST, takenDownKind: "staff" });
      const claimed = await makeRow("Klaim");
      await plantStatusPublished(tx, claimed);
      await plantFacts(tx, claimed, { claimedAt: PAST });
      const claimedAndTakenDown = await makeRow("Klaim Turun");
      // No production path makes a draft that is claimed or taken down, and the table allows it.
      await plantFacts(tx, claimedAndTakenDown, {
        claimedAt: PAST,
        takenDownAt: PAST,
        takenDownKind: "staff",
      });
      const planted = [
        draft,
        draftPastClose,
        live,
        closedNow,
        takenDown,
        claimed,
        claimedAndTakenDown,
      ];
      const stored = await tx
        .select()
        .from(schema.competitions)
        .where(inArray(schema.competitions.id, planted));
      const statuses = Object.keys(REPOST_LIST_WORDS.id.statuses) as RepostListStatusKey[];

      for (const status of statuses) {
        const found = await queryPage(tx, { filters: { text: word, status, origin: null } });

        const shownAs = REPOST_LIST_WORDS.id.statuses[status];
        const expected = stored
          .filter((repost) => repostListStatusOf(repost, NOW, "id").label === shownAs)
          .map((repost) => repost.id);
        expect(expected.length, status).toBeGreaterThan(0);
        expect(idsOf(found).sort(), status).toEqual(expected.sort());
        expect(found.total, status).toBe(expected.length);
      }
    });
  });

  it("the origin filter separates the drafts of the reader from those of staff", async () => {
    await inRollback(async (tx) => {
      const staffId = await seedStaff(tx);
      const word = freshWord();
      const ofReader = await makeWorkerDraft(tx, { title: `Dari Pembaca ${word}` });
      const ofStaff = await makeStaffDraft(tx, staffId, { title: `Dari Staf ${word}` });

      const fromInstagram = await queryPage(tx, {
        filters: { text: word, status: null, origin: "instagram" },
      });
      const typedByStaff = await queryPage(tx, {
        filters: { text: word, status: null, origin: "staff" },
      });

      expect(idsOf(fromInstagram)).toEqual([ofReader.id]);
      expect(idsOf(typedByStaff)).toEqual([ofStaff.id]);
    });
  });

  it("pages hold every row once", async () => {
    await inRollback(async (tx) => {
      const staffId = await seedStaff(tx);
      const word = freshWord();
      const ids: string[] = [];
      for (const position of [1, 2, 3, 4, 5]) {
        const draft = await makeStaffDraft(tx, staffId, { title: `Sama ${word} ${position}` });
        ids.push(draft.id);
      }
      const sortedIds = [...ids].sort();
      // Written from the highest id down, so that the order the rows are stored in is not the answer.
      for (const id of [...sortedIds].reverse()) {
        await plantFacts(tx, id, { updatedAt: NOW });
      }

      const pages = [];
      for (const page of [1, 2, 3]) {
        const filters = { text: word, status: null, origin: null };
        pages.push(await queryPage(tx, { filters, page, pageSize: 2 }));
      }

      expect(pages.flatMap(idsOf)).toEqual(sortedIds);
      expect(pages.map((result) => result.total)).toEqual([5, 5, 5]);
    });
  });

  it("drafts stand first, and the newest change first among them", async () => {
    await inRollback(async (tx) => {
      const staffId = await seedStaff(tx);
      const word = freshWord();
      const published = await makeStaffDraft(tx, staffId, { title: `Tayang ${word}` });
      const oneDraft = await makeStaffDraft(tx, staffId, { title: `Draf Satu ${word}` });
      const otherDraft = await makeStaffDraft(tx, staffId, { title: `Draf Dua ${word}` });
      // The older change goes to the lower id, so that the id alone would give another order.
      const [oldDraftId, newerDraftId] = [oneDraft.id, otherDraft.id].sort() as [string, string];
      await plantStatusPublished(tx, published.id);
      await plantFacts(tx, published.id, { updatedAt: new Date("2026-12-21T00:00:00Z") });
      await plantFacts(tx, oldDraftId, { updatedAt: new Date("2026-12-19T00:00:00Z") });
      await plantFacts(tx, newerDraftId, { updatedAt: new Date("2026-12-20T00:00:00Z") });

      const found = await searchFor(tx, word);

      expect(idsOf(found)).toEqual([newerDraftId, oldDraftId, published.id]);
    });
  });

  it("the two other views stay inside their own drafts when a text is given", async () => {
    await inRollback(async (tx) => {
      const staffId = await seedStaff(tx);
      const word = freshWord();
      const inputNamed = (name: string, cabang: RepostCabangInput): RepostInput => ({
        title: `${name} ${word}`,
        organizerDisplayName: "Himpunan Uji",
        categories: [cabang],
      });
      const ready = await makeWorkerDraft(tx, inputNamed("Siap", completeCabang()));
      await clearWorkerMissingImages(WORKER, ready.id, tx);
      const lacking = await makeWorkerDraft(
        tx,
        inputNamed("Kurang", completeCabang({ audience: [] })),
      );
      await makeStaffDraft(tx, staffId, inputNamed("Staf", completeCabang()));
      const published = await makeWorkerDraft(tx, inputNamed("Tayang", completeCabang()));
      await plantStatusPublished(tx, published.id);

      const filters = { text: word, status: null, origin: null };
      const awaiting = await queryPage(tx, { view: "awaiting_review", filters });
      const incomplete = await queryPage(tx, { view: "incomplete", filters });

      expect(idsOf(awaiting)).toEqual([ready.id]);
      expect(awaiting.total).toBe(1);
      expect(idsOf(incomplete)).toEqual([lacking.id]);
      expect(incomplete.total).toBe(1);
    });
  });
});
