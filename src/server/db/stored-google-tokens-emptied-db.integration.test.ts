// @vitest-environment node
//
// What the migration that empties the stored Google tokens does to real rows. Its statement is read
// from the file and run inside a transaction that is always rolled back.

import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { inArray, isNotNull, or, sql, TransactionRollbackError } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, describe, expect, it } from "vitest";
import * as schema from "@/server/db/schema";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";

const client = TEST_DATABASE_URL ? postgres(TEST_DATABASE_URL, { max: 1 }) : null;
const db = client ? drizzle(client, { schema }) : null;

afterAll(async () => {
  await client?.end();
});

type Tx = Parameters<Parameters<NonNullable<typeof db>["transaction"]>[0]>[0];
type AccountRow = typeof schema.accounts.$inferSelect;
type StoredTokens = Pick<AccountRow, "access_token" | "refresh_token" | "id_token">;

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

const MIGRATION_FILE = resolve(process.cwd(), "drizzle/0130_stored_google_tokens_emptied.sql");

/** Runs the migration and returns how many rows its statement changed. */
const runMigration = async (tx: Tx): Promise<number> => {
  const statement = readFileSync(MIGRATION_FILE, "utf8").trim();
  const result = await tx.execute(sql.raw(statement));
  return result.count;
};

const NO_TOKENS: StoredTokens = { access_token: null, refresh_token: null, id_token: null };

const ALL_TOKENS: StoredTokens = {
  access_token: "access-token-from-google",
  refresh_token: "refresh-token-from-google",
  id_token: "id-token-from-google",
};

const TOKEN_CASES: StoredTokens[] = [
  ALL_TOKENS,
  { ...NO_TOKENS, access_token: ALL_TOKENS.access_token },
  { ...NO_TOKENS, refresh_token: ALL_TOKENS.refresh_token },
  { ...NO_TOKENS, id_token: ALL_TOKENS.id_token },
  NO_TOKENS,
];

const plantLinkedAccount = async (tx: Tx, tokens: StoredTokens): Promise<AccountRow> => {
  const suffix = randomUUID();
  const [user] = await tx
    .insert(schema.users)
    .values({
      email: `stored-tokens-${suffix}@example.test`,
      username: `stored-tokens-${suffix}`,
      role: "candidate",
      candidateVerifiedAt: new Date(),
    })
    .returning({ id: schema.users.id });
  const [account] = await tx
    .insert(schema.accounts)
    .values({
      userId: user!.id,
      type: "oauth",
      provider: "google",
      providerAccountId: `google-sub-${suffix}`,
      expires_at: 1_900_000_000,
      token_type: "bearer",
      scope: "openid email profile",
      session_state: "session-state-from-google",
      ...tokens,
    })
    .returning();
  return account!;
};

const plantEveryTokenCase = async (tx: Tx): Promise<AccountRow[]> => {
  const planted: AccountRow[] = [];
  for (const tokens of TOKEN_CASES) {
    const account = await plantLinkedAccount(tx, tokens);
    planted.push(account);
  }
  return planted;
};

const byProviderAccountId = (rows: AccountRow[]): AccountRow[] =>
  [...rows].sort((a, b) => a.providerAccountId.localeCompare(b.providerAccountId));

describe.skipIf(skipWithoutDatabase)("stored Google tokens emptied", () => {
  it("no row keeps a token and every other column stays as it was", async () => {
    await inRollback(async (tx) => {
      const planted = await plantEveryTokenCase(tx);
      const plantedIds = planted.map((account) => account.providerAccountId);

      await runMigration(tx);

      const after = await tx
        .select()
        .from(schema.accounts)
        .where(inArray(schema.accounts.providerAccountId, plantedIds));
      const holdingAToken = await tx
        .select({ providerAccountId: schema.accounts.providerAccountId })
        .from(schema.accounts)
        .where(
          or(
            isNotNull(schema.accounts.access_token),
            isNotNull(schema.accounts.refresh_token),
            isNotNull(schema.accounts.id_token),
          ),
        );
      const expected = planted.map((account) => ({ ...account, ...NO_TOKENS }));

      expect(byProviderAccountId(after)).toEqual(byProviderAccountId(expected));
      expect(holdingAToken).toEqual([]);
    });
  });

  it("a second run changes no row", async () => {
    await inRollback(async (tx) => {
      await plantEveryTokenCase(tx);
      await runMigration(tx);

      const changedBySecondRun = await runMigration(tx);

      expect(changedBySecondRun).toBe(0);
    });
  });
});
