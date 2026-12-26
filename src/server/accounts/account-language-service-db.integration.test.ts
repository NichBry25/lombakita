// @vitest-environment node
//
// Saving and reading the language of an account, against a real Postgres. Each case runs inside a
// transaction that is always rolled back.

import { randomUUID } from "node:crypto";
import { TransactionRollbackError, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, describe, expect, it } from "vitest";
import {
  readAccountLanguage,
  saveAccountLanguage,
} from "@/server/accounts/account-language-service";
import type { Database } from "@/server/db/client";
import * as schema from "@/server/db/schema";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";

const client = TEST_DATABASE_URL ? postgres(TEST_DATABASE_URL, { max: 1 }) : null;
const db = client ? drizzle(client, { schema }) : null;

afterAll(async () => {
  await client?.end();
});

const inRollback = async (body: (tx: Database) => Promise<void>): Promise<void> => {
  if (!db) throw new Error("No test database");
  try {
    await db.transaction(async (tx) => {
      await body(tx as unknown as Database);
      tx.rollback();
    });
  } catch (error) {
    if (!(error instanceof TransactionRollbackError)) throw error;
  }
};

const EARLIER = new Date("2020-01-01T00:00:00.000Z");

const insertAccount = async (tx: Database): Promise<string> => {
  const suffix = randomUUID();
  const [account] = await tx
    .insert(schema.users)
    .values({
      email: `account-language-service-${suffix}@example.test`,
      username: `language_service_${suffix.slice(0, 8)}`,
      candidateVerifiedAt: new Date(),
      updatedAt: EARLIER,
    })
    .returning({ id: schema.users.id });
  return account!.id;
};

const readStoredAccount = async (tx: Database, userId: string) => {
  const [account] = await tx
    .select({ language: schema.users.language, updatedAt: schema.users.updatedAt })
    .from(schema.users)
    .where(eq(schema.users.id, userId));
  return account!;
};

describe.skipIf(skipWithoutDatabase)("the account language service", () => {
  it("saves the language of the one account and leaves a second one as it was", async () => {
    await inRollback(async (tx) => {
      const changedId = await insertAccount(tx);
      const otherId = await insertAccount(tx);

      await saveAccountLanguage(changedId, "en", tx);

      const changed = await readStoredAccount(tx, changedId);
      expect(changed.language).toBe("en");
      expect(changed.updatedAt.getTime()).toBeGreaterThan(EARLIER.getTime());
      await expect(readStoredAccount(tx, otherId)).resolves.toEqual({
        language: "id",
        updatedAt: EARLIER,
      });
    });
  });

  it("reads the saved language", async () => {
    await inRollback(async (tx) => {
      const userId = await insertAccount(tx);
      await expect(readAccountLanguage(userId, tx)).resolves.toBe("id");

      await saveAccountLanguage(userId, "en", tx);

      await expect(readAccountLanguage(userId, tx)).resolves.toBe("en");
    });
  });

  it("reads nothing for an account that does not exist", async () => {
    await inRollback(async (tx) => {
      await expect(readAccountLanguage(randomUUID(), tx)).resolves.toBeUndefined();
    });
  });
});
