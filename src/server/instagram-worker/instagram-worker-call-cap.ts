import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/instagram-worker/instagram-worker-call-cap");

import { lt, sql } from "drizzle-orm";
import { formatWibDateStamp } from "@/lib/dates/date-format";
import type { Database } from "@/server/db/client";
import { instagramWorkerCallDays } from "@/server/db/schema";

export const WORKER_DAILY_MODEL_CALL_CAP = 100;

// The request is counted before it is sent, in one statement that refuses the 101st of the WIB
// day, so a post that fails or rolls back later still counts what it sent.
export const reserveWorkerModelCall = async (db: Database, now: Date): Promise<boolean> => {
  const reserved = await db
    .insert(instagramWorkerCallDays)
    .values({ wibDate: formatWibDateStamp(now), calls: 1 })
    .onConflictDoUpdate({
      target: instagramWorkerCallDays.wibDate,
      set: { calls: sql`${instagramWorkerCallDays.calls} + 1` },
      setWhere: lt(instagramWorkerCallDays.calls, WORKER_DAILY_MODEL_CALL_CAP),
    })
    .returning({ calls: instagramWorkerCallDays.calls });
  return reserved.length > 0;
};
