// @vitest-environment node
//
// The two prefix indexes the user search suggestions read through, against a real Postgres. The
// application connection only: nothing here needs the table owner.

import { afterAll, describe, expect, it } from "vitest";
import { drizzle } from "drizzle-orm/postgres-js";
import { sql } from "drizzle-orm";
import postgres from "postgres";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";

const appClient = TEST_DATABASE_URL ? postgres(TEST_DATABASE_URL, { max: 1 }) : null;
const appDb = appClient ? drizzle(appClient) : null;

afterAll(async () => {
  await appClient?.end();
});

type IndexRow = { indexname: string; tablename: string; indexdef: string };

const readUsersIndex = async (indexName: string): Promise<IndexRow[]> => {
  if (!appDb) throw new Error("no database");
  const rows = await appDb.execute(
    sql`select indexname, tablename, indexdef from pg_indexes where indexname = ${indexName}`,
  );
  return rows as unknown as IndexRow[];
};

describe.skipIf(skipWithoutDatabase)("users prefix indexes", () => {
  it("the two prefix indexes on users after the migration", async () => {
    const emailIndex = await readUsersIndex("users_email_lower_prefix_idx");
    const usernameIndex = await readUsersIndex("users_username_lower_prefix_idx");

    expect(emailIndex.map((row) => row.tablename)).toEqual(["users"]);
    expect(usernameIndex.map((row) => row.tablename)).toEqual(["users"]);
    expect(emailIndex[0]!.indexdef).toContain("lower(email) text_pattern_ops");
    expect(usernameIndex[0]!.indexdef).toContain("lower(username) text_pattern_ops");
  });
});
