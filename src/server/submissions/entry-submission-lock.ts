import { sql } from "drizzle-orm";
import type { Database } from "@/server/db/client";

type TransactionClient = Parameters<Parameters<Database["transaction"]>[0]>[0];

const ENTRY_SUBMISSION_LOCK_NAMESPACE = "entry_submission:";

// An upload or a description edit of one entry waits for the life of tx until the one before it has committed, so the current submission read after this lock is still the current one when tx writes. Transaction-scoped for the pooling reason given at acquireOwnerCapLock.
export const acquireEntrySubmissionLock = async (
  tx: TransactionClient,
  registration: { id: string; teamId: string | null },
): Promise<void> => {
  const lockKey = `${ENTRY_SUBMISSION_LOCK_NAMESPACE}${registration.teamId ?? registration.id}`;
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`);
};
