// @vitest-environment node
//
// The previous deployment still names competition_repost_images and repost_contacts while the
// migrations run ahead of the deploy, so each old name must still read and write the renamed table.
// Each case runs inside a transaction that is always rolled back.

import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { drizzle } from "drizzle-orm/postgres-js";
import { SQL, TransactionRollbackError, sql } from "drizzle-orm";
import postgres from "postgres";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";

const appClient = TEST_DATABASE_URL ? postgres(TEST_DATABASE_URL, { max: 1 }) : null;
const appDb = appClient ? drizzle(appClient) : null;

afterAll(async () => {
  await appClient?.end();
});

type Database = ReturnType<typeof drizzle>;
type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];
type Row = Record<string, unknown>;

const inRollback = async (body: (tx: Tx) => Promise<void>): Promise<void> => {
  if (!appDb) throw new Error("no database");
  try {
    await appDb.transaction(async (tx) => {
      await body(tx);
      tx.rollback();
    });
  } catch (error) {
    if (!(error instanceof TransactionRollbackError)) throw error;
  }
};

const rowsOf = async (tx: Tx, query: SQL): Promise<Row[]> =>
  (await tx.execute(query)) as unknown as Row[];

const insertRow = async (tx: Tx, table: string, row: Row): Promise<Row> => {
  const columns = Object.keys(row);
  const columnList = sql.join(
    columns.map((column) => sql.identifier(column)),
    sql`, `,
  );
  const valueList = sql.join(
    columns.map((column) => sql`${row[column]}`),
    sql`, `,
  );
  const rows = await rowsOf(
    tx,
    sql`insert into ${sql.identifier(table)} (${columnList}) values (${valueList}) returning *`,
  );
  return rows[0]!;
};

let seq = 0;
const uniqueSuffix = (): string => `${Date.now()}_${seq++}`;

const plantInstitution = async (tx: Tx): Promise<string> => {
  const suffix = uniqueSuffix();
  const row = await insertRow(tx, "institutions", {
    slug: `shared-listing-${suffix}`,
    institution_type: "company",
    display_name: `Shared Listing ${suffix}`,
  });
  return String(row.id);
};

const plantDraftRepost = async (tx: Tx, institutionId: string): Promise<string> => {
  const row = await insertRow(tx, "competitions", {
    institution_id: institutionId,
    slug: `repost-${uniqueSuffix()}`,
    title: "Lomba Repost",
    status: "draft",
    channel: "staff_repost",
  });
  return String(row.id);
};

const countIn = async (tx: Tx, table: string, competitionId: string): Promise<number> => {
  const rows = await rowsOf(
    tx,
    sql`select count(*)::int as count from ${sql.identifier(table)} where competition_id = ${competitionId}`,
  );
  return Number(rows[0]!.count);
};

describe.skipIf(skipWithoutDatabase)("shared listing views", () => {
  it("the old table names still read and write the renamed tables", async () => {
    await inRollback(async (tx) => {
      const institutionId = await plantInstitution(tx);
      const repostId = await plantDraftRepost(tx, institutionId);

      const insertedContacts = await rowsOf(
        tx,
        sql`insert into "repost_contacts" ("id", "competition_id", "name", "phone", "role_label", "sort_order", "created_at") values (default, ${repostId}, ${"Budi"}, null, null, 0, default), (default, ${repostId}, ${"Sari"}, null, null, 1, default) returning "id"`,
      );
      const contactIds = insertedContacts.map((row) => String(row.id));
      const contactsInNewTable = await rowsOf(
        tx,
        sql`select id from competition_contacts where competition_id = ${repostId}`,
      );

      expect(insertedContacts).toHaveLength(2);
      expect(new Set(contactIds).size).toBe(2);
      expect(contactsInNewTable.map((row) => String(row.id)).sort()).toEqual(
        [...contactIds].sort(),
      );

      await tx.execute(
        sql`update "repost_contacts" set "name" = ${"Tono"} where "id" = ${contactIds[0]}`,
      );
      const renamedContact = await rowsOf(
        tx,
        sql`select name from competition_contacts where id = ${contactIds[0]}`,
      );

      expect(renamedContact[0]!.name).toBe("Tono");

      const deletedContacts = await rowsOf(
        tx,
        sql`delete from "repost_contacts" where "competition_id" = ${repostId} returning "id"`,
      );

      expect(deletedContacts.map((row) => String(row.id)).sort()).toEqual([...contactIds].sort());
      expect(await countIn(tx, "competition_contacts", repostId)).toBe(0);

      const imageId = randomUUID();
      const imageKey = `repost-posters/${repostId}/a.jpg`;
      const imageCreatedAt = "2026-12-01T00:00:00.000Z";
      const insertedImages = await rowsOf(
        tx,
        sql`insert into "competition_repost_images" ("id", "competition_id", "r2_key", "position", "created_at") values (${imageId}, ${repostId}, ${imageKey}, 0, ${imageCreatedAt}) returning *`,
      );
      const imagesInNewTable = await rowsOf(
        tx,
        sql`select * from competition_images where id = ${imageId}`,
      );

      expect(insertedImages).toHaveLength(1);
      expect(imagesInNewTable).toHaveLength(1);
      expect(imagesInNewTable[0]!.id).toBe(imageId);
      expect(imagesInNewTable[0]!.competition_id).toBe(repostId);
      expect(imagesInNewTable[0]!.r2_key).toBe(imageKey);
      expect(imagesInNewTable[0]!.position).toBe(0);
      expect(new Date(imagesInNewTable[0]!.created_at as string | Date).toISOString()).toBe(
        imageCreatedAt,
      );

      await tx.execute(
        sql`update "competition_repost_images" set "position" = 1 where "id" = ${imageId}`,
      );
      const movedImage = await rowsOf(
        tx,
        sql`select position from competition_images where id = ${imageId}`,
      );

      expect(movedImage[0]!.position).toBe(1);

      const deletedImages = await rowsOf(
        tx,
        sql`delete from "competition_repost_images" where "id" = ${imageId} returning "id"`,
      );

      expect(deletedImages.map((row) => String(row.id))).toEqual([imageId]);
      expect(await countIn(tx, "competition_images", repostId)).toBe(0);
    });
  });
});
