import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/notifications/notification-service");

import { and, eq, isNull, sql, type SQL } from "drizzle-orm";
import { getDb, type Database } from "@/server/db/client";
import { notifications } from "@/server/db/schema";
import type { NotificationType } from "@/server/notifications/notification-types";

// Accept either the root Drizzle client or an open transaction handle. Workers call this with
// `getDb()` (web/worker runtime client); future callers that want the in-app row written inside the
// same transaction as a state mutation can pass the `tx` from `db.transaction(...)`.
export type NotificationWriter = Database | Parameters<Parameters<Database["transaction"]>[0]>[0];

// Which registration a notice points at. registration: a row the job already holds for the recipient. same_cabang_as_registration and same_cabang_as_document_request: the recipient's own row in the competition and cabang of the event's row, the one that is not cancelled first, else the newest by registered_at.
export type RegistrationLink =
  | { kind: "registration"; registrationId: string | null }
  | { kind: "same_cabang_as_registration"; registrationId: string }
  | { kind: "same_cabang_as_document_request"; requestId: string };

// FOR KEY SHARE: a registration deleted mid-insert gives no link instead of a failed insert.
const sameCabangOwnRegistrationSql = (userId: string, eventRegistrationIdSql: SQL): SQL =>
  sql`(SELECT "own"."id" FROM "competition_registrations" AS "own" INNER JOIN "competition_registrations" AS "event" ON "event"."competition_id" = "own"."competition_id" AND "event"."category_id" = "own"."category_id" WHERE "event"."id" = ${eventRegistrationIdSql} AND "own"."student_id" = ${userId} ORDER BY ("own"."status" <> 'cancelled') DESC, "own"."registered_at" DESC, "own"."id" DESC LIMIT 1 FOR KEY SHARE OF "own")`;

const registrationLinkSql = (userId: string, link: RegistrationLink): SQL => {
  if (link.kind === "registration") {
    // FOR KEY SHARE, as on sameCabangOwnRegistrationSql above.
    return sql`(SELECT "competition_registrations"."id" FROM "competition_registrations" WHERE "competition_registrations"."id" = ${link.registrationId} AND "competition_registrations"."student_id" = ${userId} FOR KEY SHARE)`;
  }

  if (link.kind === "same_cabang_as_registration") {
    return sameCabangOwnRegistrationSql(userId, sql`${link.registrationId}`);
  }

  return sameCabangOwnRegistrationSql(
    userId,
    sql`(SELECT "competition_document_requests"."registration_id" FROM "competition_document_requests" WHERE "competition_document_requests"."id" = ${link.requestId})`,
  );
};

// Plain insert of one in-app notification row. This is the storage half of the
// dual-channel model (DEC-0076). It THROWS on DB failure; it does not swallow. Callers (the BullMQ
// workers) are responsible for wrapping it in an isolated try/catch so an inbox-write failure never
// blocks or rethrows past the email-delivery path.
// A registration link is resolved inside the insert, so a registration that is gone or is not the recipient's is written as no link instead of failing the insert.
export const writeNotification = async (
  db: NotificationWriter,
  userId: string,
  type: NotificationType,
  title: string,
  body: string,
  registrationLink?: RegistrationLink,
): Promise<void> => {
  const values = { userId, type, title, body };

  if (!registrationLink) {
    await db.insert(notifications).values(values);
    return;
  }

  await db.insert(notifications).values({
    ...values,
    registrationId: registrationLinkSql(userId, registrationLink),
  });
};

export type MarkNotificationReadResult = { found: boolean };

// Mark one notification as read, scoped to its owner.
//
// Ownership and existence collapse into a single guard: the lookup filters on BOTH id AND userId,
// so a notification that does not exist and one owned by another user are indistinguishable —
// both return `{ found: false }` (the route maps this to 404, no information leak). Already-read
// rows return `{ found: true }` without a write (idempotent). The UPDATE keeps an `IS NULL` guard
// so a concurrent double-mark is a no-op rather than a clobber.
export const markNotificationAsRead = async (
  userId: string,
  notificationId: string,
  db: Database = getDb(),
): Promise<MarkNotificationReadResult> => {
  const [row] = await db
    .select({ id: notifications.id, readAt: notifications.readAt })
    .from(notifications)
    .where(and(eq(notifications.id, notificationId), eq(notifications.userId, userId)))
    .limit(1);

  if (!row) {
    return { found: false };
  }

  if (row.readAt) {
    return { found: true };
  }

  await db
    .update(notifications)
    .set({ readAt: new Date() })
    .where(
      and(
        eq(notifications.id, notificationId),
        eq(notifications.userId, userId),
        isNull(notifications.readAt),
      ),
    );

  return { found: true };
};

// Marks every unread notification of one account as read and says how many it marked. The
// `IS NULL` filter leaves read rows and their read times alone, so a repeat marks nothing.
export const markAllNotificationsAsRead = async (
  userId: string,
  db: Database = getDb(),
): Promise<{ markedCount: number }> => {
  const marked = await db
    .update(notifications)
    .set({ readAt: new Date() })
    .where(and(eq(notifications.userId, userId), isNull(notifications.readAt)))
    .returning({ id: notifications.id });

  return { markedCount: marked.length };
};

// Delete one of the caller's own notifications. Same ownership+existence collapse as
// markNotificationAsRead: the DELETE filters on `id AND user_id`, so a foreign-owned or absent id
// removes nothing and returns `{ found: false }` (route → 404, no information leak). Invitations are
// not deletable here — only notification rows.
export const deleteNotification = async (
  userId: string,
  notificationId: string,
  db: Database = getDb(),
): Promise<MarkNotificationReadResult> => {
  const deleted = await db
    .delete(notifications)
    .where(and(eq(notifications.id, notificationId), eq(notifications.userId, userId)))
    .returning({ id: notifications.id });

  return { found: deleted.length > 0 };
};
