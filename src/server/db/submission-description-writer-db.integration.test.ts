// @vitest-environment node
//
// What the submission description writer migration adds, against a real Postgres: the nullable
// description_by_id column, its foreign key into users that clears the writer when the account is
// deleted, its index, and a migration that writes no row. Each case runs inside a transaction that
// is always rolled back. The database is the guard here, so the writes are direct and no service
// builds them. The application connection only: nothing here needs the table owner.

import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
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

const inRollbackOn = async (
  database: Database | null,
  body: (tx: Tx) => Promise<void>,
): Promise<void> => {
  if (!database) throw new Error("no database");
  try {
    await database.transaction(async (tx) => {
      await body(tx);
      tx.rollback();
    });
  } catch (error) {
    if (!(error instanceof TransactionRollbackError)) throw error;
  }
};

const inRollback = (body: (tx: Tx) => Promise<void>): Promise<void> => inRollbackOn(appDb, body);

const MIGRATION_FILE = resolve(process.cwd(), "drizzle/0115_submission_description_writer.sql");

const migrationStatements = (): string[] =>
  readFileSync(MIGRATION_FILE, "utf8")
    .split("--> statement-breakpoint")
    .map((statement) => statement.trim());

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

const plantUser = async (tx: Tx): Promise<string> => {
  const id = randomUUID();
  await insertRow(tx, "users", {
    id,
    email: `description-writer-${id}@example.test`,
    username: `description_writer_${id.slice(0, 8)}`,
    candidate_verified_at: new Date().toISOString(),
  });
  return id;
};

const plantCompetitionWithCabang = async (
  tx: Tx,
): Promise<{ competitionId: string; categoryId: string }> => {
  const institution = await insertRow(tx, "institutions", {
    slug: `description-writer-${uniqueSuffix()}`,
    institution_type: "company",
    display_name: `Description Writer ${uniqueSuffix()}`,
  });
  const competition = await insertRow(tx, "competitions", {
    institution_id: institution.id,
    slug: `description-writer-${uniqueSuffix()}`,
    title: "Lomba Description Writer",
    status: "draft",
  });
  const cabang = await insertRow(tx, "competition_categories", {
    competition_id: competition.id,
    position: 0,
    title: "Cabang Description Writer",
  });
  return { competitionId: String(competition.id), categoryId: String(cabang.id) };
};

const plantSubmission = async (
  tx: Tx,
  cabang: { competitionId: string; categoryId: string },
  uploaderId: string,
  description: string | null,
  descriptionById: string | null,
): Promise<Row> => {
  const registration = await insertRow(tx, "competition_registrations", {
    competition_id: cabang.competitionId,
    category_id: cabang.categoryId,
    student_id: uploaderId,
  });
  return insertRow(tx, "competition_submissions", {
    registration_id: registration.id,
    submitted_by_id: uploaderId,
    file_key: "submissions/description-writer.pdf",
    file_name: "description-writer.pdf",
    description,
    description_by_id: descriptionById,
  });
};

describe.skipIf(skipWithoutDatabase)("submission description writer", () => {
  it("the description writer column, its key and its index after the migration", async () => {
    await inRollback(async (tx) => {
      const columns = await rowsOf(
        tx,
        sql`select data_type, is_nullable from information_schema.columns
          where table_name = 'competition_submissions' and column_name = 'description_by_id'`,
      );
      const constraints = await rowsOf(
        tx,
        sql`select confdeltype::text as confdeltype from pg_constraint
          where conname = 'competition_submissions_description_by_id_users_id_fk'`,
      );
      const indexes = await rowsOf(
        tx,
        sql`select indexdef from pg_indexes
          where indexname = 'competition_submissions_description_by_id_idx'`,
      );

      expect(columns).toEqual([{ data_type: "text", is_nullable: "YES" }]);
      expect(constraints).toEqual([{ confdeltype: "n" }]);
      expect(indexes).toHaveLength(1);
      expect(String(indexes[0]!.indexdef)).toContain("(description_by_id)");
    });
  });

  it("the migration writes no row", () => {
    const statements = migrationStatements();
    const writing = statements.filter((statement) => /^(update|insert|delete)\b/i.test(statement));

    expect(statements.length).toBeGreaterThan(0);
    expect(writing).toEqual([]);
  });

  it("deleting the writer's account keeps the row and clears the writer", async () => {
    await inRollback(async (tx) => {
      const cabang = await plantCompetitionWithCabang(tx);
      const uploaderId = await plantUser(tx);
      const writerId = await plantUser(tx);
      const submission = await plantSubmission(tx, cabang, uploaderId, "Catatan W", writerId);

      await tx.execute(sql`delete from users where id = ${writerId}`);

      const after = await rowsOf(
        tx,
        sql`select submitted_by_id, description, description_by_id
          from competition_submissions where id = ${submission.id}`,
      );
      expect(after).toEqual([
        { submitted_by_id: uploaderId, description: "Catatan W", description_by_id: null },
      ]);
    });
  });
});
