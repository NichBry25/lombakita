import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/instagram-worker/instagram-worker-alert-recipients");

import { and, asc, eq, isNotNull, isNull, ne } from "drizzle-orm";
import type { Database } from "@/server/db/client";
import { users } from "@/server/db/schema";
import { INSTAGRAM_WORKER_USER_ID } from "@/server/instagram-worker/instagram-worker-account";

export const listInstagramAlertRecipients = async (
  db: Database,
): Promise<{ id: string; email: string }[]> =>
  db
    .select({ id: users.id, email: users.email })
    .from(users)
    .where(
      and(
        eq(users.role, "platform_ops"),
        eq(users.status, "active"),
        isNull(users.suspendedAt),
        isNotNull(users.emailVerified),
        // The worker's own address is under .invalid and can only bounce, so it is left out by its id as well as by its unverified address.
        ne(users.id, INSTAGRAM_WORKER_USER_ID),
      ),
    )
    .orderBy(asc(users.id));
