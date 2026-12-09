import { sql } from "drizzle-orm";
import type { Database } from "@/server/db/client";

type TransactionClient = Parameters<Parameters<Database["transaction"]>[0]>[0];

const REGISTRANT_REMINDER_LOCK_NAMESPACE = "registrant_reminder:";

// Serializes the reminder claims of one person in one competition for the life of tx, so the recent send check taken after this lock sees every earlier committed claim. Transaction-scoped for the pooling reason given at acquireOwnerCapLock.
export const acquireRegistrantReminderLock = async (
  tx: TransactionClient,
  competitionId: string,
  userId: string,
): Promise<void> => {
  const lockKey = `${REGISTRANT_REMINDER_LOCK_NAMESPACE}${competitionId}:${userId}`;
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`);
};
