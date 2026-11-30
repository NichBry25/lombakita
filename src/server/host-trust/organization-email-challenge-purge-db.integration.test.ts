// @vitest-environment node

// The daily purge of the Email organisasi code records against real rows in a rolled-back
// transaction. The account is seeded directly because the purge reads no account state, and each
// record is planted directly with an age because a rolled-back test cannot move the clock.

import { randomUUID } from "node:crypto";
import { TransactionRollbackError, eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, describe, expect, it } from "vitest";
import * as schema from "@/server/db/schema";
import type { Database } from "@/server/db/client";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";
import { purgeOrganizationEmailChallengesOlderThanADay } from "./organization-email-challenge-purge";

const client = TEST_DATABASE_URL ? postgres(TEST_DATABASE_URL, { max: 1 }) : null;
const db = client ? drizzle(client, { schema }) : null;
afterAll(async () => {
  await client?.end();
});

type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];

const inRollback = async (test: (tx: Tx) => Promise<void>): Promise<void> => {
  if (!db) throw new Error("No test database");
  try {
    await db.transaction(async (tx) => {
      await test(tx as unknown as Tx);
      (tx as unknown as Tx).rollback();
    });
  } catch (error) {
    if (!(error instanceof TransactionRollbackError)) throw error;
  }
};

const seedAccount = async (tx: Tx): Promise<string> => {
  const suffix = randomUUID();
  const [row] = await tx
    .insert(schema.users)
    .values({
      email: `challenge_purge_${suffix}@example.test`,
      username: `challenge_purge_${suffix}`,
      candidateVerifiedAt: new Date(),
    })
    .returning({ id: schema.users.id });
  if (!row) throw new Error("No user row");
  return row.id;
};

const plantChallenge = async (
  tx: Tx,
  userId: string,
  email: string,
  options: { hoursOld: number; consumed?: boolean },
): Promise<void> => {
  await tx.insert(schema.organizationEmailChallenges).values({
    userId,
    email,
    codeHash: "planted-code-hash",
    expiresAt: new Date(),
    consumedAt: options.consumed ? new Date() : null,
    createdAt: sql`now() - make_interval(hours => ${options.hoursOld}::int)`,
  });
};

const remainingEmailsOf = async (tx: Tx, userId: string): Promise<string[]> => {
  const rows = await tx
    .select({ email: schema.organizationEmailChallenges.email })
    .from(schema.organizationEmailChallenges)
    .where(eq(schema.organizationEmailChallenges.userId, userId));
  return rows.map((row) => row.email);
};

describe.skipIf(skipWithoutDatabase)("purging the organisation email code records", () => {
  it("deletes the records older than a day and keeps the newer ones", async () => {
    await inRollback(async (tx) => {
      const userId = await seedAccount(tx);
      await plantChallenge(tx, userId, "lama@acme.example", { hoursOld: 25 });
      await plantChallenge(tx, userId, "baru@acme.example", { hoursOld: 23 });
      await plantChallenge(tx, userId, "terpakai@acme.example", { hoursOld: 25, consumed: true });

      const purgedCount = await purgeOrganizationEmailChallengesOlderThanADay(tx);

      expect(purgedCount).toBe(2);
      expect(await remainingEmailsOf(tx, userId)).toEqual(["baru@acme.example"]);
    });
  });
});
