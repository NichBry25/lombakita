import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/candidate-registrations/registration-seen-service");

import { and, eq, sql } from "drizzle-orm";
import { getDb, type Database } from "@/server/db/client";
import { competitionRegistrations, registrationSeenMarks } from "@/server/db/schema";

// Marks one of the caller's own registrations as opened now. A row that is not the caller's, such as a teammate's, writes nothing, and a later open only moves the mark forward.
export const markOwnRegistrationSeen = async (
  registrationId: string,
  userId: string,
  db: Database = getDb(),
): Promise<void> => {
  await db
    .insert(registrationSeenMarks)
    .select(
      db
        .select({
          userId: competitionRegistrations.studentId,
          registrationId: competitionRegistrations.id,
          seenAt: sql<Date>`now()`.as("seen_at"),
        })
        .from(competitionRegistrations)
        .where(
          and(
            eq(competitionRegistrations.id, registrationId),
            eq(competitionRegistrations.studentId, userId),
          ),
        )
        // FOR KEY SHARE: a registration deleted mid-insert writes no mark instead of failing.
        .for("key share"),
    )
    .onConflictDoUpdate({
      target: [registrationSeenMarks.userId, registrationSeenMarks.registrationId],
      set: { seenAt: sql`greatest(${registrationSeenMarks.seenAt}, now())` },
    });
};
