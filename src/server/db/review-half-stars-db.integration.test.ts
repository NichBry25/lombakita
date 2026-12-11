// @vitest-environment node
//
// What the half-star migration adds, against a real Postgres: rating_halves and its check, the
// trigger that fills it for code that still writes only rating, the rating column left nullable, and
// the upvote table with its keys and index. Each case runs inside a transaction that is always
// rolled back, and a refusal runs in a nested transaction so the outer one stays usable for the next
// statement. The database is the guard here, so the writes are direct and no service builds them.
//
// The trigger case runs on the DDL connection, so a reading can drop the trigger there: dropping a
// trigger needs the table owner and the app role cannot.

import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { drizzle } from "drizzle-orm/postgres-js";
import { SQL, TransactionRollbackError, sql } from "drizzle-orm";
import postgres from "postgres";
import {
  findPostgresDriverError,
  type PostgresDriverError,
} from "@/server/db/postgres-driver-error";
import {
  TEST_DATABASE_URL,
  TEST_DDL_DATABASE_URL,
  skipWithoutDatabase,
} from "@/server/testing/database-url";

const appClient = TEST_DATABASE_URL ? postgres(TEST_DATABASE_URL, { max: 1 }) : null;
const ddlClient = TEST_DDL_DATABASE_URL ? postgres(TEST_DDL_DATABASE_URL, { max: 1 }) : null;
const appDb = appClient ? drizzle(appClient) : null;
const ddlDb = ddlClient ? drizzle(ddlClient) : null;

afterAll(async () => {
  await appClient?.end();
  await ddlClient?.end();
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

const inDdlRollback = (body: (tx: Tx) => Promise<void>): Promise<void> => inRollbackOn(ddlDb, body);

type Refusal = { code: string; constraint: string };

/** What the database refused with, or a throw when it accepted the write. */
const refusalOf = async (tx: Tx, body: (tx: Tx) => Promise<unknown>): Promise<Refusal> => {
  try {
    await tx.transaction(async (nested) => {
      await body(nested);
    });
  } catch (error) {
    const driverError = findPostgresDriverError(error);
    if (!driverError) throw error;
    const { code, constraint_name } = driverError as PostgresDriverError;
    return { code, constraint: constraint_name ?? "" };
  }
  throw new Error("expected the database to refuse this write, but it was accepted");
};

const CHECK_VIOLATION = "23514";
const UNIQUE_VIOLATION = "23505";
const FOREIGN_KEY_VIOLATION = "23503";

const MIGRATION_FILE = resolve(process.cwd(), "drizzle/0112_review_half_stars.sql");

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
    email: `half-stars-${id}@example.test`,
    username: `half_stars_${id.slice(0, 8)}`,
    candidate_verified_at: new Date().toISOString(),
  });
  return id;
};

const plantCompetition = async (tx: Tx): Promise<string> => {
  const institution = await insertRow(tx, "institutions", {
    slug: `half-stars-${uniqueSuffix()}`,
    institution_type: "company",
    display_name: `Half Stars ${uniqueSuffix()}`,
  });
  const competition = await insertRow(tx, "competitions", {
    institution_id: institution.id,
    slug: `half-stars-${uniqueSuffix()}`,
    title: "Lomba Half Stars",
    status: "draft",
  });
  return String(competition.id);
};

const plantReview = async (
  tx: Tx,
  competitionId: string,
  authorUserId: string,
  extra: Row,
): Promise<Row> =>
  insertRow(tx, "competition_reviews", {
    competition_id: competitionId,
    author_user_id: authorUserId,
    ...extra,
  });

describe.skipIf(skipWithoutDatabase)("review half stars", () => {
  it("the backfill doubles every stored rating", async () => {
    await inRollback(async (tx) => {
      const competitionId = await plantCompetition(tx);
      const authorId = await plantUser(tx);
      const review = await plantReview(tx, competitionId, authorId, { rating: 4 });
      // The migration statement has no WHERE, so rows that other writers left are cleared inside
      // this rolled-back transaction and the statement meets only the planted row.
      await tx.execute(sql`delete from competition_reviews where id <> ${review.id}`);
      await tx.execute(
        sql`update competition_reviews set rating_halves = 1 where id = ${review.id}`,
      );
      const backfill = migrationStatements().filter((statement) =>
        statement.includes('UPDATE "competition_reviews"'),
      );

      expect(backfill).toHaveLength(1);
      await tx.execute(sql.raw(backfill[0]!));
      const rows = await rowsOf(
        tx,
        sql`select rating, rating_halves from competition_reviews where id = ${review.id}`,
      );

      expect(rows[0]).toEqual({ rating: 4, rating_halves: 8 });
    });
  });

  it("a write by older code that sets only rating fills rating_halves", async () => {
    await inDdlRollback(async (tx) => {
      const competitionId = await plantCompetition(tx);
      const olderCodeAuthor = await plantUser(tx);
      const newerCodeAuthor = await plantUser(tx);

      const inserted = await plantReview(tx, competitionId, olderCodeAuthor, { rating: 3 });
      const afterInsert = inserted.rating_halves;
      await tx.execute(sql`update competition_reviews set rating = 5 where id = ${inserted.id}`);
      const afterRatingUpdate = (
        await rowsOf(
          tx,
          sql`select rating_halves from competition_reviews where id = ${inserted.id}`,
        )
      )[0]!.rating_halves;
      await tx.execute(sql`update competition_reviews set body = 'Seru' where id = ${inserted.id}`);
      const afterBodyUpdate = (
        await rowsOf(
          tx,
          sql`select rating_halves from competition_reviews where id = ${inserted.id}`,
        )
      )[0]!.rating_halves;
      const newerCodeRow = await plantReview(tx, competitionId, newerCodeAuthor, {
        rating_halves: 7,
      });

      expect({
        afterInsert,
        afterRatingUpdate,
        afterBodyUpdate,
        newerCode: { ratingHalves: newerCodeRow.rating_halves, rating: newerCodeRow.rating },
      }).toEqual({
        afterInsert: 6,
        afterRatingUpdate: 10,
        afterBodyUpdate: 10,
        newerCode: { ratingHalves: 7, rating: null },
      });
    });
  });

  it("the columns and checks after the migration", async () => {
    await inRollback(async (tx) => {
      const columns = await rowsOf(
        tx,
        sql`select column_name, data_type, is_nullable from information_schema.columns
          where table_name = 'competition_reviews' and column_name in ('rating', 'rating_halves')
          order by column_name`,
      );
      const oldCheck = await rowsOf(
        tx,
        sql`select conname from pg_constraint where conname = 'competition_reviews_rating_range_chk'`,
      );
      const competitionId = await plantCompetition(tx);
      const firstAuthor = await plantUser(tx);
      const secondAuthor = await plantUser(tx);
      const thirdAuthor = await plantUser(tx);
      const refusedZero = await refusalOf(tx, (nested) =>
        plantReview(nested, competitionId, firstAuthor, { rating_halves: 0 }),
      );
      const refusedEleven = await refusalOf(tx, (nested) =>
        plantReview(nested, competitionId, firstAuthor, { rating_halves: 11 }),
      );
      const lowest = await plantReview(tx, competitionId, secondAuthor, { rating_halves: 1 });
      const highest = await plantReview(tx, competitionId, thirdAuthor, { rating_halves: 10 });
      const index = await rowsOf(
        tx,
        sql`select indexdef from pg_indexes
          where indexname = 'competition_review_upvotes_user_id_idx'
            and tablename = 'competition_review_upvotes'`,
      );

      expect(columns).toEqual([
        { column_name: "rating", data_type: "integer", is_nullable: "YES" },
        { column_name: "rating_halves", data_type: "integer", is_nullable: "NO" },
      ]);
      expect(oldCheck).toEqual([]);
      expect(refusedZero).toEqual({
        code: CHECK_VIOLATION,
        constraint: "competition_reviews_rating_halves_range_chk",
      });
      expect(refusedEleven).toEqual({
        code: CHECK_VIOLATION,
        constraint: "competition_reviews_rating_halves_range_chk",
      });
      expect([lowest.rating_halves, highest.rating_halves]).toEqual([1, 10]);
      expect(index).toHaveLength(1);
      expect(String(index[0]!.indexdef)).toContain("(user_id)");
    });
  });

  it("an upvote is one row per review and account and goes with either", async () => {
    await inRollback(async (tx) => {
      const competitionId = await plantCompetition(tx);
      const writerId = await plantUser(tx);
      const voterId = await plantUser(tx);
      const review = await plantReview(tx, competitionId, writerId, { rating_halves: 6 });
      const upvote = await insertRow(tx, "competition_review_upvotes", {
        review_id: review.id,
        user_id: voterId,
      });

      const duplicate = await refusalOf(tx, (nested) =>
        insertRow(nested, "competition_review_upvotes", { review_id: review.id, user_id: voterId }),
      );
      const unknownReview = await refusalOf(tx, (nested) =>
        insertRow(nested, "competition_review_upvotes", {
          review_id: randomUUID(),
          user_id: voterId,
        }),
      );
      const unknownUser = await refusalOf(tx, (nested) =>
        insertRow(nested, "competition_review_upvotes", {
          review_id: review.id,
          user_id: randomUUID(),
        }),
      );

      expect(upvote.created_at).not.toBeNull();
      expect(duplicate).toEqual({
        code: UNIQUE_VIOLATION,
        constraint: "competition_review_upvotes_review_id_user_id_pk",
      });
      expect(unknownReview).toEqual({
        code: FOREIGN_KEY_VIOLATION,
        constraint: "competition_review_upvotes_review_id_competition_reviews_id_fk",
      });
      expect(unknownUser).toEqual({
        code: FOREIGN_KEY_VIOLATION,
        constraint: "competition_review_upvotes_user_id_users_id_fk",
      });

      await tx.execute(sql`delete from users where id = ${voterId}`);
      const afterVoterDeleted = {
        upvotes: await rowsOf(
          tx,
          sql`select 1 from competition_review_upvotes where review_id = ${review.id}`,
        ),
        reviews: await rowsOf(tx, sql`select 1 from competition_reviews where id = ${review.id}`),
      };
      expect(afterVoterDeleted.upvotes).toEqual([]);
      expect(afterVoterDeleted.reviews).toHaveLength(1);

      const secondVoterId = await plantUser(tx);
      await insertRow(tx, "competition_review_upvotes", {
        review_id: review.id,
        user_id: secondVoterId,
      });
      await tx.execute(sql`delete from competition_reviews where id = ${review.id}`);
      const afterReviewDeleted = await rowsOf(
        tx,
        sql`select 1 from competition_review_upvotes where user_id = ${secondVoterId}`,
      );
      expect(afterReviewDeleted).toEqual([]);
    });
  });
});
