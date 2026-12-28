import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/async/jobs/organizer-activity");

import { eq } from "drizzle-orm";
import type { Job } from "bullmq";
import { getDb } from "@/server/db/client";
import { competitionCategories, competitions } from "@/server/db/schema";
import type { AppLanguage } from "@/lib/language/app-languages";
import { logger } from "@/lib/logger";
import { ASYNC_JOB_NAMES, type OrganizerActivityPayload } from "@/server/async/contracts";
import { listInstitutionAdminUserIds } from "@/server/institution-members/member-service";
import { hasInboxNoticeSince } from "@/server/notifications/inbox-duplicate-check";
import { writeInboxNotificationSafely } from "@/server/notifications/inbox-write";
import { NOTIFICATION_TYPES } from "@/server/notifications/notification-types";
import {
  organizerActivityBody,
  organizerActivityTitle,
} from "@/server/notifications/organizer-activity-text";
import { repostCategoryCountSql } from "@/server/reposts/repost-public-sql";

export type OrganizerActivityJob = Job<
  OrganizerActivityPayload,
  void,
  typeof ASYNC_JOB_NAMES.organizerActivity
>;

// Notice to the owners and staff of the institution that a cabang gained registrations, documents
// or work submissions. Recipients are read at run time. In-app only, never an email. A run that
// repeats skips every recipient that already holds the notice.
export const processOrganizerActivityJob = async (job: OrganizerActivityJob): Promise<void> => {
  const { categoryId, activityKind, count, epoch } = job.data;

  const db = getDb();

  const [cabang] = await db
    .select({
      competitionTitle: competitions.title,
      institutionId: competitions.institutionId,
      cabangTitle: competitionCategories.title,
      cabangCount: repostCategoryCountSql,
    })
    .from(competitions)
    .innerJoin(competitionCategories, eq(competitionCategories.competitionId, competitions.id))
    .where(eq(competitionCategories.id, categoryId))
    .limit(1);

  if (!cabang) {
    logger.warn("notification.failed", {
      event: "organizer.activity",
      reason: "competition_category_not_found",
      jobId: job.id,
      categoryId,
    });
    return;
  }

  const recipientIds = await listInstitutionAdminUserIds(cabang.institutionId, db);

  if (recipientIds.length === 0) {
    logger.warn("notification.skipped", {
      event: "organizer.activity",
      reason: "no_organizer_recipients",
      jobId: job.id,
      categoryId,
    });
    return;
  }

  const label = cabang.cabangCount >= 2 ? cabang.cabangTitle : cabang.competitionTitle;
  const since = new Date(epoch);

  for (const userId of recipientIds) {
    const recipientLanguage: AppLanguage = "id";
    const title = organizerActivityTitle(label, activityKind, count, recipientLanguage);
    const body = organizerActivityBody(cabang.competitionTitle, recipientLanguage);
    const alreadyNotified = await hasInboxNoticeSince(db, {
      userId,
      type: NOTIFICATION_TYPES.organizerActivity,
      title,
      body,
      since,
    });
    if (alreadyNotified) continue;

    await writeInboxNotificationSafely(
      db,
      { userId, type: NOTIFICATION_TYPES.organizerActivity, title, body },
      { event: "organizer.activity", jobId: job.id ?? undefined },
    );
  }
};
