// @vitest-environment node
//
// The checks on price names, the typed website, the place of a cabang and the text on how to
// register, and the statement that empties stored review notes, against a real Postgres. Each case
// runs inside a transaction that is always rolled back, on the DDL connection, and a refusal runs in
// a nested transaction so the outer one stays usable. The database is the guard here, so the writes
// are direct.

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { drizzle } from "drizzle-orm/postgres-js";
import { TransactionRollbackError, sql } from "drizzle-orm";
import postgres from "postgres";
import * as schema from "@/server/db/schema";
import { findPostgresDriverError } from "@/server/db/postgres-driver-error";
import { TEST_DDL_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";

const client = TEST_DDL_DATABASE_URL ? postgres(TEST_DDL_DATABASE_URL, { max: 1 }) : null;
const db = client ? drizzle(client, { schema }) : null;

afterAll(async () => {
  await client?.end();
});

type Tx = Parameters<Parameters<NonNullable<typeof db>["transaction"]>[0]>[0];
type Row = Record<string, unknown>;

const inRollback = async (body: (tx: Tx) => Promise<void>): Promise<void> => {
  if (!db) throw new Error("no database");
  try {
    await db.transaction(async (tx) => {
      await body(tx);
      tx.rollback();
    });
  } catch (error) {
    if (!(error instanceof TransactionRollbackError)) throw error;
  }
};

/** The constraint the database refused with, or a throw when it accepted the write. */
const refusingConstraintOf = async (tx: Tx, body: (tx: Tx) => Promise<unknown>) => {
  try {
    await tx.transaction(async (nested) => {
      await body(nested);
    });
  } catch (error) {
    const driverError = findPostgresDriverError(error);
    if (!driverError) throw error;
    return driverError.constraint_name ?? "";
  }
  throw new Error("expected the database to refuse this write, but it was accepted");
};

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
  const rows = (await tx.execute(
    sql`insert into ${sql.identifier(table)} (${columnList}) values (${valueList}) returning *`,
  )) as unknown as Row[];
  return rows[0]!;
};

let seq = 0;
const uniqueSuffix = (): string => `${Date.now()}_${seq++}`;

const plantInstitution = async (tx: Tx): Promise<unknown> => {
  const suffix = uniqueSuffix();
  const row = await insertRow(tx, "institutions", {
    slug: `looser-${suffix}`,
    institution_type: "company",
    display_name: `Looser ${suffix}`,
  });
  return row.id;
};

const competitionRow = (institutionId: unknown, extra: Row = {}): Row => ({
  institution_id: institutionId,
  slug: `looser-${uniqueSuffix()}`,
  title: "Lomba Data Longgar",
  status: "draft",
  ...extra,
});

const publishedRepostRow = (institutionId: unknown, extra: Row = {}): Row => {
  const suffix = uniqueSuffix();
  return competitionRow(institutionId, {
    status: "published",
    channel: "staff_repost",
    organizer_display_name: "Penyelenggara Contoh",
    source_platform: "instagram",
    source_account: "@penyelenggara",
    source_taken_on: "2026-12-01",
    original_post_url: `https://example.com/${suffix}`,
    original_post_url_key: `example.com/${suffix}`,
    registration_url: `https://example.com/daftar/${suffix}`,
    registration_url_key: `example.com/daftar/${suffix}`,
    registration_end_at: "2027-01-31T16:59:00.000Z",
    registration_end_has_time: true,
    ...extra,
  });
};

const plantCabang = async (tx: Tx, extra: Row = {}): Promise<unknown> => {
  const institutionId = await plantInstitution(tx);
  const competition = await insertRow(
    tx,
    "competitions",
    competitionRow(institutionId, { channel: "staff_repost" }),
  );
  const cabang = await insertRow(tx, "competition_categories", {
    competition_id: competition.id,
    position: 0,
    title: "Cabang",
    ...extra,
  });
  return cabang.id;
};

const waveRow = (categoryId: unknown, position: number, extra: Row = {}): Row => ({
  category_id: categoryId,
  position,
  amount: 50_000,
  ...extra,
});

const insertWave =
  (categoryId: unknown, position: number, extra: Row = {}) =>
  (tx: Tx) =>
    insertRow(tx, "competition_category_fee_waves", waveRow(categoryId, position, extra));

const notesMigrationStatement = (): string => {
  const file = resolve(process.cwd(), "drizzle/0134_repost_looser_data.sql");
  const statements = readFileSync(file, "utf8").split("--> statement-breakpoint");
  const statement = statements.find((entry) => entry.includes('SET "worker_review_notes" = NULL'));
  if (!statement) throw new Error("The migration holds no statement that empties review notes");
  return statement;
};

describe.skipIf(skipWithoutDatabase)("looser repost data schema", () => {
  it("a price name is absent, or not blank and at most 80 characters", async () => {
    await inRollback(async (tx) => {
      const categoryId = await plantCabang(tx);
      const nameCheck = "competition_category_fee_waves_name_chk";

      await insertWave(categoryId, 0, { name: "a".repeat(80), ends_on: "2027-01-01" })(tx);
      const blank = insertWave(categoryId, 1, { name: "   " });
      expect(await refusingConstraintOf(tx, blank)).toBe(nameCheck);
      const long = insertWave(categoryId, 1, { name: "a".repeat(81) });
      expect(await refusingConstraintOf(tx, long)).toBe(nameCheck);
    });
  });

  it("a cabang holds prices at positions 0 to 9", async () => {
    await inRollback(async (tx) => {
      const categoryId = await plantCabang(tx);

      await insertWave(categoryId, 9)(tx);

      const beyond = insertWave(categoryId, 10, { name: "Umum" });
      expect(await refusingConstraintOf(tx, beyond)).toBe(
        "competition_category_fee_waves_position_chk",
      );
    });
  });

  it("only a price with neither a name nor a last day is limited to one per cabang", async () => {
    await inRollback(async (tx) => {
      const categoryId = await plantCabang(tx);

      await insertWave(categoryId, 0)(tx);
      await insertWave(categoryId, 1, { name: "Pelajar" })(tx);
      await insertWave(categoryId, 2, { name: "Umum" })(tx);

      expect(await refusingConstraintOf(tx, insertWave(categoryId, 3))).toBe(
        "competition_category_fee_waves_one_open_ended_idx",
      );
    });
  });

  it("only a staff repost holds a typed website", async () => {
    await inRollback(async (tx) => {
      const institutionId = await plantInstitution(tx);
      const typed = { organizer_website_typed_url: "https://example.com" };
      const staffRepost = competitionRow(institutionId, { channel: "staff_repost", ...typed });

      await insertRow(tx, "competitions", staffRepost);

      for (const channel of ["hosted", "manual_repost"]) {
        const refused = (nested: Tx) =>
          insertRow(nested, "competitions", competitionRow(institutionId, { channel, ...typed }));
        expect(await refusingConstraintOf(tx, refused)).toBe(
          "competitions_organizer_website_typed_url_chk",
        );
      }
    });
  });

  it("a cabang holds a place while its format is not known, and none when online", async () => {
    await inRollback(async (tx) => {
      await plantCabang(tx, { location_city: "Bandung" });

      const online = (nested: Tx) =>
        plantCabang(nested, { location_city: "Bandung", location: "online" });

      expect(await refusingConstraintOf(tx, online)).toBe("competition_categories_city_chk");
    });
  });

  it("a published repost holds a place while its format is not known, and none when online", async () => {
    await inRollback(async (tx) => {
      const institutionId = await plantInstitution(tx);
      await insertRow(
        tx,
        "competitions",
        publishedRepostRow(institutionId, { location_city: "Bandung" }),
      );

      const online = (nested: Tx) => {
        const extra = { location_city: "Bandung", location: "online" };
        return insertRow(nested, "competitions", publishedRepostRow(institutionId, extra));
      };

      expect(await refusingConstraintOf(tx, online)).toBe("competitions_repost_published_city_chk");
    });
  });

  it("the text on how to register holds at most 2000 characters", async () => {
    await inRollback(async (tx) => {
      await plantCabang(tx, { registration_instructions: "a".repeat(2000) });

      const long = (nested: Tx) =>
        plantCabang(nested, { registration_instructions: "a".repeat(2001) });

      expect(await refusingConstraintOf(tx, long)).toBe(
        "competition_categories_registration_instructions_chk",
      );
    });
  });

  it("empties the review notes of a published repost and keeps those of a draft", async () => {
    await inRollback(async (tx) => {
      const institutionId = await plantInstitution(tx);
      const notesText = '["Catatan pembaca"]';
      const notes = { repost_origin: "instagram_worker", worker_review_notes: notesText };
      const draft = await insertRow(
        tx,
        "competitions",
        competitionRow(institutionId, { channel: "staff_repost", ...notes }),
      );
      const published = await insertRow(
        tx,
        "competitions",
        publishedRepostRow(institutionId, notes),
      );

      await tx.execute(sql.raw(notesMigrationStatement()));

      const rows = (await tx.execute(
        sql`select id, worker_review_notes::text as notes from competitions where id in (${draft.id}, ${published.id})`,
      )) as unknown as Row[];
      const notesById = new Map(rows.map((row) => [row.id, row.notes]));
      expect(notesById.get(draft.id)).toBe(notesText);
      expect(notesById.get(published.id)).toBeNull();
    });
  });
});
