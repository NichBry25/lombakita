import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/instagram-worker/instagram-worker-banner");

import { eq } from "drizzle-orm";
import { getDb, type Database } from "@/server/db/client";
import { instagramWorkerAlert, type instagramWorkerAlertCauseEnum } from "@/server/db/schema";
import { STALE_RUN_AFTER_MS } from "@/server/instagram-worker/instagram-worker-alert";
import { readNewestRunStartedAt } from "@/server/instagram-worker/instagram-worker-run-store";

export type InstagramWorkerBannerCause = (typeof instagramWorkerAlertCauseEnum.enumValues)[number];

export type InstagramWorkerBanner = { cause: InstagramWorkerBannerCause; since: Date };

/**
 * The banner of the staff repost list, read with no write: the raised alert when there is one,
 * else a stale run when the newest run started more than 17 hours ago, else none. It needs no
 * worker, so a worker that stopped still shows.
 */
export const readInstagramWorkerBanner = async (
  db: Database = getDb(),
  now: Date = new Date(),
): Promise<InstagramWorkerBanner | null> => {
  const [alert] = await db
    .select({ cause: instagramWorkerAlert.cause, since: instagramWorkerAlert.since })
    .from(instagramWorkerAlert)
    .where(eq(instagramWorkerAlert.id, 1));
  if (alert && alert.cause !== null && alert.since !== null) {
    return { cause: alert.cause, since: alert.since };
  }

  const newest = await readNewestRunStartedAt(db);
  if (newest === null) return null;

  const isStale = now.getTime() - newest.getTime() > STALE_RUN_AFTER_MS;
  if (!isStale) return null;

  return { cause: "stale_run", since: newest };
};
