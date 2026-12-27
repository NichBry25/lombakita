import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/reposts/repost-reading-alert");

import { and, count, eq, gt } from "drizzle-orm";
import { formatWibDateStamp } from "@/lib/dates/date-format";
import { logger } from "@/lib/logger";
import type { Database } from "@/server/db/client";
import { platformOpsAuditLogs } from "@/server/db/schema";
import { describeFailureWithoutAddress } from "@/server/observability/describe-failure-without-address";
import { captureInSentryAfterResponse } from "@/server/observability/report-unexpected-error";
import { REPOST_AUDIT_EVENTS } from "@/server/reposts/repost-staff-mutation";

export const STAFF_READING_ALERT_THRESHOLD = 100;
export const STAFF_READING_ALERT_MESSAGE = "A staff account read many reposts within 24 hours";

const STAFF_READING_ALERT_WINDOW_MS = 24 * 60 * 60 * 1000;

const countStaffReadingsSince = async (
  userId: string,
  since: Date,
  db: Database,
): Promise<number> => {
  const [row] = await db
    .select({ readings: count() })
    .from(platformOpsAuditLogs)
    .where(
      and(
        eq(platformOpsAuditLogs.actorUserId, userId),
        eq(platformOpsAuditLogs.eventType, REPOST_AUDIT_EVENTS.readByReader),
        gt(platformOpsAuditLogs.createdAt, since),
      ),
    );

  return row?.readings ?? 0;
};

// The fingerprint keeps one Sentry issue per account and day.
const sendStaffReadingAlert = (userId: string, now: Date): void => {
  const day = formatWibDateStamp(now);

  captureInSentryAfterResponse({
    logEvent: "repost.reading_alert",
    where: "repost_reading_alert",
    capture: (Sentry) =>
      Sentry.captureMessage(STAFF_READING_ALERT_MESSAGE, {
        level: "warning",
        fingerprint: [STAFF_READING_ALERT_MESSAGE, userId, day],
        tags: { userId },
      }),
  });
};

// DEC-0326: nothing is refused. A reading of an own manual repost or of a hosted lomba writes no
// audit row and is not counted.
export const alertOnManyStaffReadings = async (
  userId: string,
  db: Database,
  now: Date,
): Promise<void> => {
  try {
    const since = new Date(now.getTime() - STAFF_READING_ALERT_WINDOW_MS);
    const readings = await countStaffReadingsSince(userId, since, db);

    if (readings >= STAFF_READING_ALERT_THRESHOLD) {
      sendStaffReadingAlert(userId, now);
    }
  } catch (error) {
    logger.warn("repost.reading_alert.failed", {
      userId,
      detail: describeFailureWithoutAddress(error),
    });
  }
};
