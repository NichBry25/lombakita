// @vitest-environment node
//
// The saved language of an account, against a real Postgres. Each case runs inside a transaction
// that is always rolled back. The database type is what refuses a word outside the list.

import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { drizzle } from "drizzle-orm/postgres-js";
import { SQL, TransactionRollbackError, eq, sql } from "drizzle-orm";
import postgres from "postgres";
import {
  APP_LANGUAGES,
  DEFAULT_APP_LANGUAGE,
  type AppLanguage,
} from "@/lib/language/app-languages";
import { findPostgresDriverError } from "@/server/db/postgres-driver-error";
import { users } from "@/server/db/schema";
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

/** The Postgres code the database refused with, or a throw when it accepted the write. */
const refusalCodeOf = async (tx: Tx, body: (tx: Tx) => Promise<unknown>): Promise<string> => {
  try {
    await tx.transaction(async (nested) => {
      await body(nested);
    });
  } catch (error) {
    const driverError = findPostgresDriverError(error);
    if (!driverError) throw error;
    return driverError.code;
  }
  throw new Error("expected the database to refuse this write, but it was accepted");
};

const INVALID_TEXT_REPRESENTATION = "22P02";
const NOT_NULL_VIOLATION = "23502";

const rowsOf = async (tx: Tx, query: SQL): Promise<Row[]> =>
  (await tx.execute(query)) as unknown as Row[];

const insertAccount = async (tx: Tx, chosen: { language?: AppLanguage } = {}): Promise<string> => {
  const suffix = randomUUID();
  const [account] = await tx
    .insert(users)
    .values({
      email: `account-language-${suffix}@example.test`,
      username: `account_language_${suffix.slice(0, 8)}`,
      candidateVerifiedAt: new Date(),
      ...chosen,
    })
    .returning({ id: users.id });
  return account!.id;
};

const readStoredLanguage = async (tx: Tx, userId: string): Promise<AppLanguage> => {
  const [account] = await tx
    .select({ language: users.language })
    .from(users)
    .where(eq(users.id, userId));
  return account!.language;
};

describe.skipIf(skipWithoutDatabase)("account language schema", () => {
  it("an account made without a language holds id", async () => {
    await inRollback(async (tx) => {
      const userId = await insertAccount(tx);

      expect(await readStoredLanguage(tx, userId)).toBe("id");
    });
  });

  it("an account can hold id and en", async () => {
    await inRollback(async (tx) => {
      const userId = await insertAccount(tx);

      await tx.update(users).set({ language: "en" }).where(eq(users.id, userId));
      expect(await readStoredLanguage(tx, userId)).toBe("en");

      await tx.update(users).set({ language: "id" }).where(eq(users.id, userId));
      expect(await readStoredLanguage(tx, userId)).toBe("id");
    });
  });

  it("a language outside the list is refused", async () => {
    await inRollback(async (tx) => {
      const userId = await insertAccount(tx, { language: "en" });

      const code = await refusalCodeOf(tx, (nested) =>
        nested.execute(sql`update users set language = 'fr' where id = ${userId}`),
      );

      expect(code).toBe(INVALID_TEXT_REPRESENTATION);
      expect(await readStoredLanguage(tx, userId)).toBe("en");
    });
  });

  it("an account cannot hold no language", async () => {
    await inRollback(async (tx) => {
      const userId = await insertAccount(tx, { language: "en" });

      const code = await refusalCodeOf(tx, (nested) =>
        nested.execute(sql`update users set language = null where id = ${userId}`),
      );

      expect(code).toBe(NOT_NULL_VIOLATION);
      expect(await readStoredLanguage(tx, userId)).toBe("en");
    });
  });

  it("the list in code equals the list in the database", async () => {
    await inRollback(async (tx) => {
      const rows = await rowsOf(
        tx,
        sql`select pg_enum.enumlabel
            from pg_enum
            join pg_type on pg_type.oid = pg_enum.enumtypid
            where pg_type.typname = 'app_language'
            order by pg_enum.enumsortorder`,
      );
      const labels = rows.map((row) => row.enumlabel);

      expect(labels).toEqual([...APP_LANGUAGES]);
    });
  });

  it("the column is required and defaults to the default language", async () => {
    await inRollback(async (tx) => {
      const [column] = await rowsOf(
        tx,
        sql`select is_nullable, column_default from information_schema.columns
            where table_schema = 'public'
              and table_name = 'users'
              and column_name = 'language'`,
      );

      expect(column?.is_nullable).toBe("NO");
      expect(column?.column_default).toMatch(new RegExp(`^'${DEFAULT_APP_LANGUAGE}'`));
    });
  });
});
