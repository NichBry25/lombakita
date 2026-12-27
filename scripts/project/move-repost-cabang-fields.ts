/**
 * Moves the sign-up link, guidebook link, dates, place, prizes and general description of each
 * repost that still holds them on its own row to its cabang. Without --apply it reads in a
 * read-only transaction and only lists counts. It prints the database host, counts and ids, and no
 * text of a repost. Each repost is moved in a transaction of its own, so it can run again after a
 * stop.
 *
 * Run:  DATABASE_URL=<connection string> npm run move:repost-cabang-fields
 * Then: DATABASE_URL=<connection string> npm run move:repost-cabang-fields -- --apply --reposts=<n> --cabang=<n>
 *
 * DATABASE_URL is read from the shell only, so a run cannot read a local database by falling back
 * to .env.local.
 */

import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import type { Database } from "@/server/db/client";
import * as schema from "@/server/db/schema";
import {
  loadUnmovedReposts,
  moveUnmovedReposts,
  unmovedCountsOf,
  UnmovedCountsChangedError,
  type MoveReport,
} from "@/server/reposts/repost-cabang-move";
import { hasFlag, readFlagValue } from "@/server/scripts/env-file";
import { refuseUnreadableDatabase } from "../lib/database-read-failure";
import { readPostgresDatabaseHost } from "../lib/postgres-database-host";

type ExpectedCounts = { reposts: number; cabang: number };

const USAGE =
  "Use no argument to list, or --apply --reposts=<n> --cabang=<n> with the counts of the list. Nothing was moved.";

const isWholeNumber = (value: string | undefined): boolean =>
  value !== undefined && /^\d+$/.test(value);

/** The counts a move was asked for, or null for a list. */
const readExpectedCounts = (args: string[]): ExpectedCounts | null => {
  if (args.length === 0) return null;

  const reposts = readFlagValue(args, "--reposts");
  const cabang = readFlagValue(args, "--cabang");
  const isMove =
    args.length === 3 &&
    hasFlag(args, "--apply") &&
    isWholeNumber(reposts) &&
    isWholeNumber(cabang);
  if (!isMove) throw new Error(USAGE);
  return { reposts: Number(reposts), cabang: Number(cabang) };
};

const printList = async (db: Database): Promise<void> => {
  const unmoved = await db
    .transaction(loadUnmovedReposts, { accessMode: "read only" })
    .catch(refuseUnreadableDatabase);
  const { reposts, cabang, hiddenDescriptions } = unmovedCountsOf(unmoved);

  console.log(`Reposts to move: ${reposts}`);
  console.log(`Cabang of these reposts: ${cabang}`);
  console.log(
    `Reposts whose general description is shown nowhere afterwards: ${hiddenDescriptions}`,
  );
  console.log(
    reposts === 0
      ? "Nothing is left to move."
      : `Nothing was changed. To move them run: npm run move:repost-cabang-fields -- --apply --reposts=${reposts} --cabang=${cabang}`,
  );
};

const refuseFailedMove = (error: unknown): never => {
  if (error instanceof UnmovedCountsChangedError) throw error;
  return refuseUnreadableDatabase(error);
};

const printReport = ({ moved, skipped, failed }: MoveReport): void => {
  console.log(`Moved: ${moved}`);
  console.log(`Skipped, saved or moved meanwhile: ${skipped}`);
  console.log(`Not moved: ${failed.length}`);
  for (const { id, code } of failed) {
    console.log(`Repost ${id} was not moved (${code ?? "no database code"})`);
  }
};

const moveAndPrint = async (db: Database, expected: ExpectedCounts): Promise<void> => {
  const report = await moveUnmovedReposts(db, expected).catch(refuseFailedMove);
  printReport(report);
  if (report.failed.length > 0) {
    throw new Error("Run the list again after the named reposts are looked at.");
  }
};

const main = async (): Promise<void> => {
  const expected = readExpectedCounts(process.argv.slice(2));
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) throw new Error("DATABASE_URL is not set");

  const host = readPostgresDatabaseHost(databaseUrl);
  console.log(`Database host: ${host}`);

  const sql = postgres(databaseUrl, { max: 1, prepare: false });
  try {
    const db = drizzle(sql, { schema });
    if (expected === null) {
      await printList(db);
    } else {
      await moveAndPrint(db, expected);
    }
  } finally {
    await sql.end();
  }
};

// The message alone, because a connection error object can carry the connection string.
main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
