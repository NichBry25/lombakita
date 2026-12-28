import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/notifications/inbox-duplicate-check");

import { and, eq, gte, or } from "drizzle-orm";
import type { Database } from "@/server/db/client";
import { notifications } from "@/server/db/schema";
import type { NotificationType } from "@/server/notifications/notification-types";

// True when the user already holds the notice in one of these texts, written at or after `since`. A
// batched notice job that runs twice uses it to skip the recipients its first run already reached. It
// passes the texts of every language, because a recipient may change language between the two runs.
export const hasInboxNoticeSince = async (
  db: Database,
  input: {
    userId: string;
    type: NotificationType;
    texts: readonly { title: string; body: string }[];
    since: Date;
  },
): Promise<boolean> => {
  const holdsOneOfTheTexts = or(
    ...input.texts.map((text) =>
      and(eq(notifications.title, text.title), eq(notifications.body, text.body)),
    ),
  );
  const rows = await db
    .select({ id: notifications.id })
    .from(notifications)
    .where(
      and(
        eq(notifications.userId, input.userId),
        eq(notifications.type, input.type),
        holdsOneOfTheTexts,
        gte(notifications.createdAt, input.since),
      ),
    )
    .limit(1);
  return rows.length > 0;
};
