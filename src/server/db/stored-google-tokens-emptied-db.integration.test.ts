// @vitest-environment node
//
// What the migrations that empty the stored Google link values do to real rows. Their statements are
// read from the files and run inside a transaction that is always rolled back.

import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { inArray, isNotNull, or, sql, TransactionRollbackError } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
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
type StoredLeftovers = Pick<AccountRow, "expires_at" | "token_type" | "scope" | "session_state">;
type StoredValues = StoredTokens & StoredLeftovers;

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

const TOKENS_MIGRATION = resolve(process.cwd(), "drizzle/0130_stored_google_tokens_emptied.sql");
const LEFTOVERS_MIGRATION = resolve(
  process.cwd(),
  "drizzle/0131_stored_google_link_leftovers_emptied.sql",
);

/** Runs one migration file and returns how many rows its statement changed. */
const runMigration = async (tx: Tx, file: string): Promise<number> => {
  const statement = readFileSync(file, "utf8").trim();
  const result = await tx.execute(sql.raw(statement));
  return result.count;
};

const NO_TOKENS: StoredTokens = { access_token: null, refresh_token: null, id_token: null };

const NO_LEFTOVERS: StoredLeftovers = {
  expires_at: null,
  token_type: null,
  scope: null,
  session_state: null,
};

const NOTHING_STORED: StoredValues = { ...NO_TOKENS, ...NO_LEFTOVERS };

const EVERYTHING_STORED: StoredValues = {
  access_token: "access-token-from-google",
  refresh_token: "refresh-token-from-google",
  id_token: "id-token-from-google",
  expires_at: 1_900_000_000,
  token_type: "bearer",
  scope: "openid email profile",
  session_state: "session-state-from-google",
};

const STORED_CASES: StoredValues[] = [
  EVERYTHING_STORED,
  { ...NOTHING_STORED, access_token: EVERYTHING_STORED.access_token },
  { ...NOTHING_STORED, refresh_token: EVERYTHING_STORED.refresh_token },
  { ...NOTHING_STORED, id_token: EVERYTHING_STORED.id_token },
  { ...NOTHING_STORED, expires_at: EVERYTHING_STORED.expires_at },
  { ...NOTHING_STORED, token_type: EVERYTHING_STORED.token_type },
  { ...NOTHING_STORED, scope: EVERYTHING_STORED.scope },
  { ...NOTHING_STORED, session_state: EVERYTHING_STORED.session_state },
  NOTHING_STORED,
];

const TOKEN_COLUMNS: AnyPgColumn[] = [
  schema.accounts.access_token,
  schema.accounts.refresh_token,
  schema.accounts.id_token,
];

const EVERY_STORED_COLUMN: AnyPgColumn[] = [
  ...TOKEN_COLUMNS,
  schema.accounts.expires_at,
  schema.accounts.token_type,
  schema.accounts.scope,
  schema.accounts.session_state,
];

const plantLinkedAccount = async (tx: Tx, stored: StoredValues): Promise<AccountRow> => {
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
      ...stored,
    })
    .returning();
  return account!;
};

const plantEveryStoredCase = async (tx: Tx): Promise<AccountRow[]> => {
  const planted: AccountRow[] = [];
  for (const stored of STORED_CASES) {
    const account = await plantLinkedAccount(tx, stored);
    planted.push(account);
  }
  return planted;
};

const readPlantedRows = async (tx: Tx, planted: AccountRow[]): Promise<AccountRow[]> => {
  const plantedIds = planted.map((account) => account.providerAccountId);
  return tx
    .select()
    .from(schema.accounts)
    .where(inArray(schema.accounts.providerAccountId, plantedIds));
};

/** Every row of the table, planted or not, that holds a value in one of the columns. */
const readRowsHoldingAny = async (tx: Tx, columns: AnyPgColumn[]) => {
  const holdsAValue = columns.map((column) => isNotNull(column));
  return tx
    .select({ providerAccountId: schema.accounts.providerAccountId })
    .from(schema.accounts)
    .where(or(...holdsAValue));
};

const byProviderAccountId = (rows: AccountRow[]): AccountRow[] =>
  [...rows].sort((a, b) => a.providerAccountId.localeCompare(b.providerAccountId));

describe.skipIf(skipWithoutDatabase)("stored Google tokens emptied", () => {
  it("no row keeps a token and every other column stays as it was", async () => {
    await inRollback(async (tx) => {
      const planted = await plantEveryStoredCase(tx);

      await runMigration(tx, TOKENS_MIGRATION);

      const after = await readPlantedRows(tx, planted);
      const holdingAToken = await readRowsHoldingAny(tx, TOKEN_COLUMNS);
      const expected = planted.map((account) => ({ ...account, ...NO_TOKENS }));

      expect(byProviderAccountId(after)).toEqual(byProviderAccountId(expected));
      expect(holdingAToken).toEqual([]);
    });
  });

  it("after both files no row keeps a value of the link and its identity stays", async () => {
    await inRollback(async (tx) => {
      const planted = await plantEveryStoredCase(tx);

      await runMigration(tx, TOKENS_MIGRATION);
      await runMigration(tx, LEFTOVERS_MIGRATION);

      const after = await readPlantedRows(tx, planted);
      const holdingAValue = await readRowsHoldingAny(tx, EVERY_STORED_COLUMN);
      const expected = planted.map((account) => ({ ...account, ...NOTHING_STORED }));

      expect(byProviderAccountId(after)).toEqual(byProviderAccountId(expected));
      expect(holdingAValue).toEqual([]);
    });
  });

  it("a second run of each file changes no row", async () => {
    await inRollback(async (tx) => {
      await plantEveryStoredCase(tx);

      await runMigration(tx, TOKENS_MIGRATION);
      const changedByTokensAgain = await runMigration(tx, TOKENS_MIGRATION);
      await runMigration(tx, LEFTOVERS_MIGRATION);
      const changedByLeftoversAgain = await runMigration(tx, LEFTOVERS_MIGRATION);

      expect(changedByTokensAgain).toBe(0);
      expect(changedByLeftoversAgain).toBe(0);
    });
  });
});
