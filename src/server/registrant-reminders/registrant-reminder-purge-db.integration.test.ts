// @vitest-environment node

// The daily purge of the registrant reminder records against real rows in a rolled-back
// transaction. The account, the institution, the competition and the cabang are seeded directly
// because the purge reads none of their state, and each reminder is planted directly with a due time
// set by SQL relative to now(), because a rolled-back test cannot move the clock.

import { randomUUID } from "node:crypto";
import { TransactionRollbackError, eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, describe, expect, it } from "vitest";
import * as schema from "@/server/db/schema";
import type { Database } from "@/server/db/client";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";
import { purgeRegistrantRemindersDueMoreThanSevenDaysAgo } from "./registrant-reminder-purge";

const client = TEST_DATABASE_URL ? postgres(TEST_DATABASE_URL, { max: 1 }) : null;
const db = client ? drizzle(client, { schema }) : null;
afterAll(async () => {
  await client?.end();
});

type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];
type ReminderKind = (typeof schema.registrantReminderKindEnum.enumValues)[number];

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

type SeededCabang = { userId: string; categoryId: string };

const seedUserAndCabang = async (tx: Tx): Promise<SeededCabang> => {
  const suffix = randomUUID();
  const [user] = await tx
    .insert(schema.users)
    .values({
      email: `reminder_purge_${suffix}@example.test`,
      username: `reminder_purge_${suffix}`,
      candidateVerifiedAt: new Date(),
    })
    .returning({ id: schema.users.id });
  const [institution] = await tx
    .insert(schema.institutions)
    .values({
      slug: `reminder-purge-${suffix}`,
      institutionType: "company",
      displayName: `Reminder Purge ${suffix}`,
    })
    .returning({ id: schema.institutions.id });
  const [competition] = await tx
    .insert(schema.competitions)
    .values({
      institutionId: institution!.id,
      slug: `reminder-purge-${suffix}`,
      title: "Lomba Pengingat",
      status: "draft",
    })
    .returning({ id: schema.competitions.id });
  const [cabang] = await tx
    .insert(schema.competitionCategories)
    .values({ competitionId: competition!.id, position: 0, title: "Cabang Pengingat" })
    .returning({ id: schema.competitionCategories.id });
  return { userId: user!.id, categoryId: cabang!.id };
};

const plantReminder = async (
  tx: Tx,
  seeded: SeededCabang,
  reminderKind: ReminderKind,
  daysFromNow: number,
): Promise<void> => {
  await tx.insert(schema.registrantReminders).values({
    categoryId: seeded.categoryId,
    userId: seeded.userId,
    reminderKind,
    dueFor: sql`now() + make_interval(days => ${daysFromNow}::int)`,
    sentAt: sql`now()`,
  });
};

const remainingDaysFromNowOf = async (tx: Tx, seeded: SeededCabang): Promise<number[]> => {
  const rows = await tx
    .select({
      days: sql<number>`round(extract(epoch from (${schema.registrantReminders.dueFor} - now())) / 86400)::int`,
    })
    .from(schema.registrantReminders)
    .where(eq(schema.registrantReminders.categoryId, seeded.categoryId))
    .orderBy(schema.registrantReminders.dueFor);
  return rows.map((row) => row.days);
};

describe.skipIf(skipWithoutDatabase)("purging the registrant reminder records", () => {
  it("deletes the reminders due more than 7 days ago and keeps the rest", async () => {
    await inRollback(async (tx) => {
      const seeded = await seedUserAndCabang(tx);
      await plantReminder(tx, seeded, "submission_three_days", -8);
      await plantReminder(tx, seeded, "submission_one_day", -6);
      await plantReminder(tx, seeded, "event_start_one_day", 1);

      const purgedCount = await purgeRegistrantRemindersDueMoreThanSevenDaysAgo(tx);

      expect(purgedCount).toBe(1);
      expect(await remainingDaysFromNowOf(tx, seeded)).toEqual([-6, 1]);
    });
  });

  it("purges every reminder kind by the same cutoff", async () => {
    await inRollback(async (tx) => {
      const seeded = await seedUserAndCabang(tx);
      await plantReminder(tx, seeded, "submission_three_days", -8);
      await plantReminder(tx, seeded, "submission_one_day", -8);
      await plantReminder(tx, seeded, "event_start_one_day", -8);

      const purgedCount = await purgeRegistrantRemindersDueMoreThanSevenDaysAgo(tx);

      expect(purgedCount).toBe(3);
      expect(await remainingDaysFromNowOf(tx, seeded)).toEqual([]);
    });
  });
});
