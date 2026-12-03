import { and, isNotNull, lt, ne } from "drizzle-orm";
import type { Database } from "@/server/db/client";
import { repostTakedownRequests } from "@/server/db/schema";
import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/reposts/repost-takedown-email-erase");

type TransactionClient = Parameters<Parameters<Database["transaction"]>[0]>[0];

const ERASE_AFTER_DAYS = 30;
const MILLISECONDS_PER_DAY = 24 * 60 * 60 * 1000;

// The cutoff comes from the caller's clock, never SQL now(), so a run reads one fixed instant.
// The status condition backs up the cutoff condition: an open request has no decision time, so it
// never passes the cutoff.
export const eraseDecidedTakedownRequesterEmails = async (
  executor: Database | TransactionClient,
  now: Date,
): Promise<number> => {
  const cutoff = new Date(now.getTime() - ERASE_AFTER_DAYS * MILLISECONDS_PER_DAY);
  const erased = await executor
    .update(repostTakedownRequests)
    .set({ requesterEmail: null })
    .where(
      and(
        isNotNull(repostTakedownRequests.requesterEmail),
        ne(repostTakedownRequests.status, "open"),
        lt(repostTakedownRequests.decidedAt, cutoff),
      ),
    )
    .returning({ id: repostTakedownRequests.id });
  return erased.length;
};
