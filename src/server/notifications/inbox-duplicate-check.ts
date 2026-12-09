import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/notifications/inbox-duplicate-check");

import { and, eq, gte } from "drizzle-orm";
import type { Database } from "@/server/db/client";
import { notifications } from "@/server/db/schema";
import type { NotificationType } from "@/server/notifications/notification-types";

// True when the user already holds this exact notice, written at or after `since`. A batched notice
// job that runs twice uses it to skip the recipients its first run already reached.
export const hasInboxNoticeSince = async (
  db: Database,
  input: { userId: string; type: NotificationType; title: string; body: string; since: Date },
): Promise<boolean> => {
  const rows = await db
    .select({ id: notifications.id })
    .from(notifications)
    .where(
      and(
        eq(notifications.userId, input.userId),
        eq(notifications.type, input.type),
        eq(notifications.title, input.title),
        eq(notifications.body, input.body),
        gte(notifications.createdAt, input.since),
      ),
    )
    .limit(1);
  return rows.length > 0;
};
