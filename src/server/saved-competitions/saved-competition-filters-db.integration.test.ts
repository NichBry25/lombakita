// @vitest-environment node
//
// The saved list's search and status filters against a real Postgres: each keeps only the
// candidate's own saves, Cari matches the title or the organizer, and the status reads the
// registration window. Everything is planted inside a transaction that is always rolled back.

import { TransactionRollbackError, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, describe, expect, it } from "vitest";
import * as schema from "@/server/db/schema";
import type { Database } from "@/server/db/client";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";
import { plantCabangFromCompetition } from "@/server/testing/hosted-cabang-seed";
import {
  listSavedCompetitionNames,
  listSavedCompetitions,
} from "@/server/saved-competitions/saved-competition-service";

const client = TEST_DATABASE_URL ? postgres(TEST_DATABASE_URL, { max: 1 }) : null;
const db = client ? drizzle(client, { schema }) : null;

afterAll(async () => {
  await client?.end();
});

const inRollback = async (test: (tx: Database) => Promise<void>): Promise<void> => {
  if (!db) throw new Error("no database");
  try {
    await db.transaction(async (tx) => {
      await test(tx as unknown as Database);
      tx.rollback();
    });
  } catch (error) {
    if (!(error instanceof TransactionRollbackError)) throw error;
  }
};

const NOW = new Date("2026-12-10T00:00:00Z");
const DAY = 24 * 60 * 60 * 1000;
const freshPart = () => `${Date.now()}${Math.random().toString(36).slice(2, 7)}`;

const seedCandidate = async (tx: Database, label: string) => {
  const suffix = freshPart();
  const [row] = await tx
    .insert(schema.users)
    .values({
      email: `${label}_${suffix}@example.test`,
      username: `${label}_${suffix}`,
      role: "candidate",
      candidateVerifiedAt: new Date(),
    })
    .returning({ id: schema.users.id });
  return row!.id;
};

const seedCompetition = async (
  tx: Database,
  title: string,
  organizer: string,
  registrationEndAt: Date,
) => {
  const suffix = freshPart();
  const [institution] = await tx
    .insert(schema.institutions)
    .values({
      slug: `saved-filter-inst-${suffix}`,
      institutionType: "company",
      displayName: organizer,
      verificationStatus: "verified",
    })
    .returning({ id: schema.institutions.id });
  const [competition] = await tx
    .insert(schema.competitions)
    .values({
      institutionId: institution!.id,
      slug: `saved-filter-${suffix}`,
      title,
      description: "Deskripsi lomba untuk pengujian.",
      mode: "individual",
      status: "published",
      publishedAt: new Date("2026-11-01T00:00:00Z"),
      registrationStartAt: new Date("2026-11-01T00:00:00Z"),
      registrationEndAt,
      eventStartAt: new Date("2027-06-01T00:00:00Z"),
      eventEndAt: new Date("2027-06-02T00:00:00Z"),
      resultAnnouncementAt: new Date("2027-07-01T00:00:00Z"),
    })
    .returning({ id: schema.competitions.id });
  await plantCabangFromCompetition(tx, competition!.id);
  return competition!.id;
};

const save = (tx: Database, userId: string, competitionId: string) =>
  tx.insert(schema.competitionSaves).values({ userId, competitionId });

type Planted = { own: string; other: string };

// Own saves: one open (closes in 30 days), one closing (closes in 3 days), one closed. The other
// candidate saves a competition named like an own one, so a dropped user scope shows up.
const plant = async (tx: Database): Promise<Planted> => {
  const own = await seedCandidate(tx, "saved_filter_own");
  const other = await seedCandidate(tx, "saved_filter_other");
  const open = await seedCompetition(
    tx,
    "Olimpiade Kopi Terbuka",
    "Himpunan Kopi",
    new Date(NOW.getTime() + 30 * DAY),
  );
  const closing = await seedCompetition(
    tx,
    "Lomba Esai Senja",
    "Klub Literasi",
    new Date(NOW.getTime() + 3 * DAY),
  );
  const closed = await seedCompetition(
    tx,
    "Hackathon Lampau",
    "Komunitas Kode",
    new Date(NOW.getTime() - 2 * DAY),
  );
  const foreign = await seedCompetition(
    tx,
    "Olimpiade Kopi Orang Lain",
    "Himpunan Kopi Lain",
    new Date(NOW.getTime() + 30 * DAY),
  );
  await save(tx, own, open);
  await save(tx, own, closing);
  await save(tx, own, closed);
  await save(tx, other, foreign);
  return { own, other };
};

const titlesOf = (result: { data: { title: string }[] }) =>
  result.data.map((item) => item.title).sort();

describe.skipIf(skipWithoutDatabase)("the saved list's search and status filters", () => {
  it("with no filter keeps the three own saves and none of the other candidate's", async () => {
    await inRollback(async (tx) => {
      const { own } = await plant(tx);
      const result = await listSavedCompetitions(own, { now: NOW }, tx);
      expect(titlesOf(result)).toEqual([
        "Hackathon Lampau",
        "Lomba Esai Senja",
        "Olimpiade Kopi Terbuka",
      ]);
      expect(result.meta.total).toBe(3);
    });
  });

  it("Cari matches the title or the organizer, and never the other candidate's save", async () => {
    await inRollback(async (tx) => {
      const { own } = await plant(tx);
      const byTitle = await listSavedCompetitions(own, { text: "kopi", now: NOW }, tx);
      expect(titlesOf(byTitle)).toEqual(["Olimpiade Kopi Terbuka"]);
      expect(byTitle.meta.total).toBe(1);
      const byOrganizer = await listSavedCompetitions(own, { text: "literasi", now: NOW }, tx);
      expect(titlesOf(byOrganizer)).toEqual(["Lomba Esai Senja"]);
    });
  });

  it("the status keeps the open, the closing within 7 days, or the closed registration", async () => {
    await inRollback(async (tx) => {
      const { own } = await plant(tx);
      const open = await listSavedCompetitions(own, { registrationWindow: "open", now: NOW }, tx);
      const closing = await listSavedCompetitions(
        own,
        { registrationWindow: "closing", now: NOW },
        tx,
      );
      const closed = await listSavedCompetitions(
        own,
        { registrationWindow: "closed", now: NOW },
        tx,
      );
      expect(titlesOf(open)).toEqual(["Olimpiade Kopi Terbuka"]);
      expect(titlesOf(closing)).toEqual(["Lomba Esai Senja"]);
      expect(titlesOf(closed)).toEqual(["Hackathon Lampau"]);
    });
  });

  it("a page size of 2 gives two saves on page 1, one on page 2, and a total of 3", async () => {
    await inRollback(async (tx) => {
      const { own } = await plant(tx);
      const first = await listSavedCompetitions(own, { limit: 2, page: 1, now: NOW }, tx);
      const second = await listSavedCompetitions(own, { limit: 2, page: 2, now: NOW }, tx);
      expect(first.data).toHaveLength(2);
      expect(second.data).toHaveLength(1);
      expect(first.meta).toMatchObject({ total: 3, totalPages: 2 });
    });
  });

  it("suggests only the titles and organizers of the candidate's own saves", async () => {
    await inRollback(async (tx) => {
      const { own } = await plant(tx);
      const names = await listSavedCompetitionNames(own, tx);
      expect(names.titles).toEqual([
        "Hackathon Lampau",
        "Lomba Esai Senja",
        "Olimpiade Kopi Terbuka",
      ]);
      expect([...names.organizers].sort()).toEqual([
        "Himpunan Kopi",
        "Klub Literasi",
        "Komunitas Kode",
      ]);
    });
  });

  it("finds a saved repost by the organiser its card names, and suggests that name", async () => {
    await inRollback(async (tx) => {
      const { own } = await plant(tx);
      // Planted directly as a draft: the repost routes build a whole repost, and only the channel
      // and the organiser line matter here.
      const [house] = await tx
        .insert(schema.institutions)
        .values({
          slug: `saved-filter-house-${freshPart()}`,
          institutionType: "company",
          displayName: "Rumah Lombakita",
          verificationStatus: "verified",
        })
        .returning({ id: schema.institutions.id });
      const [repost] = await tx
        .insert(schema.competitions)
        .values({
          institutionId: house!.id,
          createdByUserId: own,
          channel: "manual_repost",
          status: "draft",
          slug: `saved-filter-repost-${freshPart()}`,
          title: "Lomba Fisika Terapan",
          organizerDisplayName: "HIMA Fisika UI",
        })
        .returning({ id: schema.competitions.id });
      await save(tx, own, repost!.id);

      const byShownName = await listSavedCompetitions(own, { text: "hima", now: NOW }, tx);
      const byHouseName = await listSavedCompetitions(own, { text: "rumah", now: NOW }, tx);
      const names = await listSavedCompetitionNames(own, tx);

      expect(titlesOf(byShownName)).toEqual(["Lomba Fisika Terapan"]);
      expect(byShownName.data[0]?.institutionName).toBe("HIMA Fisika UI");
      expect(titlesOf(byHouseName)).toEqual([]);
      expect(names.organizers).toContain("HIMA Fisika UI");
      expect(names.organizers).not.toContain("Rumah Lombakita");
    });
  });

  it("reads a NUL in the typed text as a space, and a NUL alone as no search", async () => {
    await inRollback(async (tx) => {
      const { own } = await plant(tx);

      const between = await listSavedCompetitions(own, { text: "kopi\u0000terbuka", now: NOW }, tx);
      const alone = await listSavedCompetitions(own, { text: "\u0000", now: NOW }, tx);

      expect(titlesOf(between)).toEqual(["Olimpiade Kopi Terbuka"]);
      expect(alone.meta.total).toBe(3);
    });
  });

  it("reads a typed % or _ as itself, not as a wildcard", async () => {
    await inRollback(async (tx) => {
      const { own } = await plant(tx);

      const percent = await listSavedCompetitions(own, { text: "%", now: NOW }, tx);
      const underscore = await listSavedCompetitions(own, { text: "_", now: NOW }, tx);

      expect(percent.meta.total).toBe(0);
      expect(underscore.meta.total).toBe(0);
    });
  });

  it("puts a lomba of two cabang in the same phase as the public list, and a cancelled one in none", async () => {
    await inRollback(async (tx) => {
      const { own } = await plant(tx);
      const twoCabang = await seedCompetition(
        tx,
        "Lomba Sains Dua Cabang",
        "Himpunan Sains",
        new Date(NOW.getTime() + 30 * DAY),
      );
      await tx
        .update(schema.competitionCategories)
        .set({ registrationEndAt: new Date(NOW.getTime() + 3 * DAY) })
        .where(eq(schema.competitionCategories.competitionId, twoCabang));
      await tx.insert(schema.competitionCategories).values({
        competitionId: twoCabang,
        position: 1,
        title: "Kimia",
        registrationEndAt: new Date(NOW.getTime() + 30 * DAY),
        registrationEndHasTime: false,
      });
      const cancelled = await seedCompetition(
        tx,
        "Lomba Batal",
        "Klub Batal",
        new Date(NOW.getTime() + 30 * DAY),
      );
      await tx
        .update(schema.competitions)
        .set({ cancelledAt: new Date(NOW.getTime() - DAY), cancellationReason: "fraud" })
        .where(eq(schema.competitions.id, cancelled));
      await save(tx, own, twoCabang);
      await save(tx, own, cancelled);

      const closing = await listSavedCompetitions(
        own,
        { registrationWindow: "closing", now: NOW },
        tx,
      );
      const open = await listSavedCompetitions(own, { registrationWindow: "open", now: NOW }, tx);

      expect(titlesOf(closing)).toEqual(["Lomba Esai Senja", "Lomba Sains Dua Cabang"]);
      expect(titlesOf(open)).toEqual(["Lomba Sains Dua Cabang", "Olimpiade Kopi Terbuka"]);
    });
  });
});
