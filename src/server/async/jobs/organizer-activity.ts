import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/async/jobs/organizer-activity");

import { eq, inArray } from "drizzle-orm";
import type { Job } from "bullmq";
import { getDb } from "@/server/db/client";
import { competitionCategories, competitions, users } from "@/server/db/schema";
import { APP_LANGUAGES, type AppLanguage } from "@/lib/language/app-languages";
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

  // In-app only, so no email query reads these people and their languages are read here.
  const recipientRows = await db
    .select({ userId: users.id, language: users.language })
    .from(users)
    .where(inArray(users.id, recipientIds));
  const languageByUserId = new Map(recipientRows.map((row) => [row.userId, row.language]));

  const label = cabang.cabangCount >= 2 ? cabang.cabangTitle : cabang.competitionTitle;
  const wordNotice = (language: AppLanguage) => ({
    title: organizerActivityTitle(label, activityKind, count, language),
    body: organizerActivityBody(cabang.competitionTitle, language),
  });
  const textsInEveryLanguage = APP_LANGUAGES.map(wordNotice);
  const since = new Date(epoch);

  for (const userId of recipientIds) {
    const recipientLanguage = languageByUserId.get(userId);
    if (recipientLanguage === undefined) continue;

    const alreadyNotified = await hasInboxNoticeSince(db, {
      userId,
      type: NOTIFICATION_TYPES.organizerActivity,
      texts: textsInEveryLanguage,
      since,
    });
    if (alreadyNotified) continue;

    const { title, body } = wordNotice(recipientLanguage);

    await writeInboxNotificationSafely(
      db,
      { userId, type: NOTIFICATION_TYPES.organizerActivity, title, body },
      { event: "organizer.activity", jobId: job.id ?? undefined },
    );
  }
};
