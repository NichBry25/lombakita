// @vitest-environment node
//
// WHETHER AN ACCOUNT ALREADY HOLDS A NOTICE, in whichever language it was written, measured on a
// real Postgres. Every case runs inside a transaction that is always rolled back.

import { afterAll, describe, expect, it } from "vitest";
import { TransactionRollbackError, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { APP_LANGUAGES, type AppLanguage } from "@/lib/language/app-languages";
import type { Database } from "@/server/db/client";
import * as schema from "@/server/db/schema";
import { users } from "@/server/db/schema";
import { hasInboxNoticeSince } from "@/server/notifications/inbox-duplicate-check";
import { writeNotification } from "@/server/notifications/notification-service";
import { NOTIFICATION_TYPES } from "@/server/notifications/notification-types";
import {
  organizerActivityBody,
  organizerActivityTitle,
} from "@/server/notifications/organizer-activity-text";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";
import { seedPerson } from "@/server/testing/team-seed";

const client = TEST_DATABASE_URL ? postgres(TEST_DATABASE_URL, { max: 1 }) : null;
const db = client ? drizzle(client, { schema }) : null;

afterAll(async () => {
  await client?.end();
});

const inRollback = async (body: (tx: Database) => Promise<void>): Promise<void> => {
  if (!db) throw new Error("no database");
  try {
    await db.transaction(async (tx) => {
      await body(tx as unknown as Database);
      tx.rollback();
    });
  } catch (error) {
    if (!(error instanceof TransactionRollbackError)) throw error;
  }
};

const HOUR_MS = 60 * 60 * 1000;
const TYPE = NOTIFICATION_TYPES.organizerActivity;

const wordNotice = (language: AppLanguage) => ({
  title: organizerActivityTitle("Robot", "registration", 2, language),
  body: organizerActivityBody("Robot", language),
});

const textsInEveryLanguage = APP_LANGUAGES.map(wordNotice);

const seedReader = async (tx: Database, language: AppLanguage): Promise<string> => {
  const reader = await seedPerson(tx, "dupcheck");
  await tx.update(users).set({ language }).where(eq(users.id, reader.id));
  return reader.id;
};

const holdsTheNotice = (tx: Database, userId: string, since: Date): Promise<boolean> =>
  hasInboxNoticeSince(tx, { userId, type: TYPE, texts: textsInEveryLanguage, since });

describe.skipIf(skipWithoutDatabase)("the check against a second notice", () => {
  it.each([
    ["id", "en"],
    ["en", "id"],
  ] as const)("finds a notice written in %s after a change to %s", async (written, changed) => {
    await inRollback(async (tx) => {
      const userId = await seedReader(tx, written);
      const notice = wordNotice(written);
      await writeNotification(tx, userId, TYPE, notice.title, notice.body);

      await tx.update(users).set({ language: changed }).where(eq(users.id, userId));

      expect(await holdsTheNotice(tx, userId, new Date(Date.now() - HOUR_MS))).toBe(true);
    });
  });

  it.each([
    ["id", "en"],
    ["en", "id"],
  ] as const)("does not find a title in %s with a body in %s", async (titleIn, bodyIn) => {
    await inRollback(async (tx) => {
      const userId = await seedReader(tx, titleIn);
      await writeNotification(tx, userId, TYPE, wordNotice(titleIn).title, wordNotice(bodyIn).body);

      expect(await holdsTheNotice(tx, userId, new Date(Date.now() - HOUR_MS))).toBe(false);
    });
  });

  it("does not find a notice older than the given time", async () => {
    await inRollback(async (tx) => {
      const userId = await seedReader(tx, "id");
      const notice = wordNotice("id");
      await writeNotification(tx, userId, TYPE, notice.title, notice.body);

      expect(await holdsTheNotice(tx, userId, new Date(Date.now() - HOUR_MS))).toBe(true);
      expect(await holdsTheNotice(tx, userId, new Date(Date.now() + HOUR_MS))).toBe(false);
    });
  });
});
