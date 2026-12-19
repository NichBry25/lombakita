// @vitest-environment node
//
// The user search suggestions against a real Postgres. Each case seeds and reads inside a
// transaction that is always rolled back. Every seeded email or username that a case matches on
// starts with zqx, which no seed account has.

import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { TransactionRollbackError } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "@/server/db/schema";
import { users } from "@/server/db/schema";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";
import type { Database } from "@/server/db/client";
import { suggestUsersByPrefix } from "./lookup-service";

const client = TEST_DATABASE_URL ? postgres(TEST_DATABASE_URL, { max: 1 }) : null;
const db = client ? drizzle(client, { schema }) : null;
type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];
const NOW = new Date("2026-12-19T00:00:00.000Z");

afterAll(async () => {
  await client?.end();
});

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

const fixtureUsername = (): string => `fixture_${randomUUID()}`;
const fixtureEmail = (): string => `fixture_${randomUUID()}@example.test`;

const seedUser = async (
  tx: Tx,
  fields: {
    email: string;
    username?: string;
    name?: string | null;
    status?: "active" | "deactivated";
  },
): Promise<void> => {
  await tx.insert(users).values({
    email: fields.email,
    username: fields.username ?? fixtureUsername(),
    name: fields.name ?? null,
    status: fields.status ?? "active",
    candidateVerifiedAt: NOW,
  });
};

const emailsOf = (rows: { email: string }[]): string[] => rows.map((row) => row.email);

describe.skipIf(skipWithoutDatabase)("suggestUsersByPrefix", () => {
  it("suggests users whose email or username starts with the text, at most 10, ordered by email", async () => {
    await inRollback(async (tx) => {
      for (let number = 1; number <= 12; number += 1) {
        await seedUser(tx, { email: `zqx${String(number).padStart(2, "0")}@example.test` });
      }
      await seedUser(tx, { email: "aaa.username.only@example.test", username: "zqx_only" });

      const rows = await suggestUsersByPrefix("zqx", tx);

      expect(emailsOf(rows)).toEqual([
        "aaa.username.only@example.test",
        "zqx01@example.test",
        "zqx02@example.test",
        "zqx03@example.test",
        "zqx04@example.test",
        "zqx05@example.test",
        "zqx06@example.test",
        "zqx07@example.test",
        "zqx08@example.test",
        "zqx09@example.test",
      ]);
      for (const row of rows) {
        expect(Object.keys(row).sort()).toEqual(["email", "name", "username"]);
      }
    });
  });

  it("matches neither the middle of an email or username nor a name", async () => {
    await inRollback(async (tx) => {
      await seedUser(tx, { email: "ab.zqx@example.test" });
      await seedUser(tx, { email: fixtureEmail(), username: "ab_zqx_mid" });
      await seedUser(tx, { email: fixtureEmail(), name: "Zqx Tester" });

      expect(await suggestUsersByPrefix("zqx", tx)).toEqual([]);
    });
  });

  it("suggests nothing under 3 characters and nothing over 320", async () => {
    await inRollback(async (tx) => {
      const longEmail = `zqx${"a".repeat(318)}@example.test`;
      await seedUser(tx, { email: "zqxshort@example.test" });
      await seedUser(tx, { email: longEmail });

      const underThree = await suggestUsersByPrefix("zq", tx);
      const overLimit = await suggestUsersByPrefix(longEmail.slice(0, 321), tx);
      const atLimit = await suggestUsersByPrefix(longEmail.slice(0, 320), tx);

      expect(underThree).toEqual([]);
      expect(overLimit).toEqual([]);
      expect(emailsOf(atLimit)).toEqual([longEmail]);
    });
  });

  it("treats % and _ as themselves", async () => {
    await inRollback(async (tx) => {
      await seedUser(tx, { email: "zqxab@example.test" });
      await seedUser(tx, { email: "zqx_b@example.test" });

      const underscore = await suggestUsersByPrefix("zqx_b", tx);
      const percent = await suggestUsersByPrefix("zqx%", tx);

      expect(emailsOf(underscore)).toEqual(["zqx_b@example.test"]);
      expect(percent).toEqual([]);
    });
  });

  it("hides de-identified accounts", async () => {
    await inRollback(async (tx) => {
      await seedUser(tx, {
        email: "zqxgone@example.test",
        username: "zqx_gone",
        status: "deactivated",
      });
      await seedUser(tx, { email: "zqxdella@example.test" });

      expect(emailsOf(await suggestUsersByPrefix("zqx", tx))).toEqual(["zqxdella@example.test"]);
    });
  });

  it("is case blind and ignores outer spaces", async () => {
    await inRollback(async (tx) => {
      await seedUser(tx, { email: "zqxcase@example.test" });

      expect(emailsOf(await suggestUsersByPrefix(" ZQXCASE ", tx))).toEqual([
        "zqxcase@example.test",
      ]);
    });
  });
});
