// @vitest-environment node

// The account's own name, against real rows in a rolled-back transaction.

import { TransactionRollbackError } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, describe, expect, it } from "vitest";
import * as schema from "@/server/db/schema";
import type { Database } from "@/server/db/client";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";
import { readAccountNameByUserId } from "@/server/user-profile/profile-service";

const client = TEST_DATABASE_URL ? postgres(TEST_DATABASE_URL, { max: 1 }) : null;
const db = client ? drizzle(client, { schema }) : null;
afterAll(async () => {
  await client?.end();
});

type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];

const inRollback = async (test: (tx: Database) => Promise<void>): Promise<void> => {
  if (!db) throw new Error("No test database");
  try {
    await db.transaction(async (tx) => {
      await test(tx as unknown as Database);
      (tx as Tx).rollback();
    });
  } catch (error) {
    if (!(error instanceof TransactionRollbackError)) throw error;
  }
};

const insertUserNamed = async (tx: Database, name: string | null): Promise<string> => {
  const [row] = await tx
    .insert(schema.users)
    .values({
      name,
      email: "account.name@acme.example",
      username: "account_name_user",
      candidateVerifiedAt: new Date(),
    })
    .returning({ id: schema.users.id });
  if (!row) throw new Error("No user row inserted");
  return row.id;
};

describe.skipIf(skipWithoutDatabase)("the account name read (rolled back)", () => {
  it("returns the name of a user, trimmed", async () => {
    await inRollback(async (tx) => {
      const userId = await insertUserNamed(tx, "  Dewi Lestari  ");

      expect(await readAccountNameByUserId(userId, tx)).toBe("Dewi Lestari");
    });
  });

  it("returns null for a blank name", async () => {
    await inRollback(async (tx) => {
      const userId = await insertUserNamed(tx, "   ");

      expect(await readAccountNameByUserId(userId, tx)).toBeNull();
    });
  });

  it("returns null for a user without a name", async () => {
    await inRollback(async (tx) => {
      const userId = await insertUserNamed(tx, null);

      expect(await readAccountNameByUserId(userId, tx)).toBeNull();
    });
  });

  it("returns null for an unknown id", async () => {
    await inRollback(async (tx) => {
      expect(await readAccountNameByUserId("no-such-user-id", tx)).toBeNull();
    });
  });
});
