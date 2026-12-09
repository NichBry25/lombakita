import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/notifications/organizer-activity-batch");

import { eq, sql } from "drizzle-orm";
import { logger } from "@/lib/logger";
import type { OrganizerActivityKind } from "@/server/async/contracts";
import type { Database } from "@/server/db/client";
import { competitionRegistrations, pendingOrganizerActivity } from "@/server/db/schema";

type OrganizerActivityInput = { registrationId: string; activityKind: OrganizerActivityKind };

// Adds one to the pending count of the registration's cabang and kind. The first time of the count
// stays. It reads the clock from `now` and never from the database.
export const recordOrganizerActivity = async (
  db: Database,
  input: OrganizerActivityInput,
  now: Date = new Date(),
): Promise<void> => {
  const [registration] = await db
    .select({ categoryId: competitionRegistrations.categoryId })
    .from(competitionRegistrations)
    .where(eq(competitionRegistrations.id, input.registrationId))
    .limit(1);
  if (!registration) {
    return;
  }

  await db
    .insert(pendingOrganizerActivity)
    .values({
      categoryId: registration.categoryId,
      activityKind: input.activityKind,
      count: 1,
      firstAt: now,
      lastAt: now,
    })
    .onConflictDoUpdate({
      target: [pendingOrganizerActivity.categoryId, pendingOrganizerActivity.activityKind],
      set: { count: sql`${pendingOrganizerActivity.count} + 1`, lastAt: now },
    });
};

// The count follows a commit that must not fail, so an error is logged and never thrown.
export const recordOrganizerActivityQuietly = async (
  db: Database,
  input: OrganizerActivityInput,
): Promise<void> => {
  try {
    await recordOrganizerActivity(db, input);
  } catch (error) {
    logger.warn("organizer.activity.record_failed", {
      registrationId: input.registrationId,
      activityKind: input.activityKind,
      error: error instanceof Error ? error.message : String(error),
    });
  }
};
