// @vitest-environment node
//
// markAllNotificationsAsRead against a real Postgres. Each case runs inside a transaction that is
// always rolled back. The accounts are planted directly, and every notification is written through
// writeNotification, the writer the jobs use.

import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { drizzle } from "drizzle-orm/postgres-js";
import { SQL, TransactionRollbackError, sql } from "drizzle-orm";
import postgres from "postgres";
import type { Database as AppDatabase } from "@/server/db/client";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";
import {
  markAllNotificationsAsRead,
  markNotificationAsRead,
  writeNotification,
} from "@/server/notifications/notification-service";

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

const asAppDatabase = (tx: Tx): AppDatabase => tx as unknown as AppDatabase;

const rowsOf = async (tx: Tx, query: SQL): Promise<Row[]> =>
  (await tx.execute(query)) as unknown as Row[];

const plantUser = async (tx: Tx): Promise<string> => {
  const id = randomUUID();
  await tx.execute(
    sql`insert into users (id, email, username, candidate_verified_at)
      values (${id}, ${`markall-${id}@example.test`}, ${`markall_${id.slice(0, 8)}`}, now())`,
  );
  return id;
};

const writeNotice = (tx: Tx, userId: string, title: string): Promise<void> =>
  writeNotification(asAppDatabase(tx), userId, "result_published", title, "Isi");

type NoticeState = { title: string; isRead: boolean };

const noticesOf = async (tx: Tx, userId: string): Promise<NoticeState[]> => {
  const rows = await rowsOf(
    tx,
    sql`select title, read_at is not null as is_read from notifications
      where user_id = ${userId} order by title`,
  );
  return rows.map((row) => ({ title: String(row.title), isRead: Boolean(row.is_read) }));
};

describe.skipIf(skipWithoutDatabase)("marking every notification of one account as read", () => {
  it("marks every unread notice of the account and none of another account", async () => {
    await inRollback(async (tx) => {
      const owner = await plantUser(tx);
      const other = await plantUser(tx);
      await writeNotice(tx, owner, "A");
      await writeNotice(tx, owner, "B");
      await writeNotice(tx, other, "C");

      const result = await markAllNotificationsAsRead(owner, asAppDatabase(tx));

      expect(result).toEqual({ markedCount: 2 });
      expect(await noticesOf(tx, owner)).toEqual([
        { title: "A", isRead: true },
        { title: "B", isRead: true },
      ]);
      expect(await noticesOf(tx, other)).toEqual([{ title: "C", isRead: false }]);
    });
  });

  it("keeps the read time of a notice that was already read, and marks nothing on a repeat", async () => {
    await inRollback(async (tx) => {
      const owner = await plantUser(tx);
      await writeNotice(tx, owner, "A");
      await writeNotice(tx, owner, "B");
      const [first] = await rowsOf(
        tx,
        sql`select id from notifications where user_id = ${owner} and title = 'A'`,
      );
      await markNotificationAsRead(owner, String(first!.id), asAppDatabase(tx));
      await tx.execute(
        sql`update notifications set read_at = '2026-01-01T00:00:00Z' where id = ${first!.id}`,
      );

      const firstPress = await markAllNotificationsAsRead(owner, asAppDatabase(tx));
      const secondPress = await markAllNotificationsAsRead(owner, asAppDatabase(tx));

      expect(firstPress).toEqual({ markedCount: 1 });
      expect(secondPress).toEqual({ markedCount: 0 });
      const kept = await rowsOf(
        tx,
        sql`select read_at = '2026-01-01T00:00:00Z'::timestamptz as kept from notifications
          where id = ${first!.id}`,
      );
      expect(kept[0]!.kept).toBe(true);
    });
  });
});
