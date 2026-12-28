import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/async/jobs/registrant-reminder");

import { and, eq } from "drizzle-orm";
import type { Job } from "bullmq";
import { getDb } from "@/server/db/client";
import {
  competitionCategories,
  competitionRegistrations,
  competitions,
  institutions,
  users,
} from "@/server/db/schema";
import { logger } from "@/lib/logger";
import { APP_LANGUAGES, type AppLanguage } from "@/lib/language/app-languages";
import { ASYNC_JOB_NAMES, type RegistrantReminderPayload } from "@/server/async/contracts";
import { hasInboxNoticeSince } from "@/server/notifications/inbox-duplicate-check";
import { writeInboxNotificationSafely } from "@/server/notifications/inbox-write";
import { sendRegistrantReminderEmail } from "@/server/notifications/notification-email";
import { NOTIFICATION_TYPES } from "@/server/notifications/notification-types";
import { repostCategoryCountSql } from "@/server/reposts/repost-public-sql";
import { registrantReminderRecipientCondition } from "@/server/registrant-reminders/registrant-reminder-service";
import {
  registrantReminderBody,
  registrantReminderSubject,
  registrantReminderTitle,
} from "@/server/registrant-reminders/registrant-reminder-text";

export type RegistrantReminderJob = Job<
  RegistrantReminderPayload,
  void,
  typeof ASYNC_JOB_NAMES.registrantReminder
>;

// Tells one registrant that the submission deadline of their cabang or the start of the competition
// is near. The recipient, the titles and the slugs are read when the job runs, so a registration
// cancelled, or a cabang or competition cancelled, frozen or unpublished since the sweep is not told.
// A repeated run never repeats an inbox row.
export const processRegistrantReminderJob = async (job: RegistrantReminderJob): Promise<void> => {
  const { userId, categoryId, reminderKind } = job.data;
  const dueFor = new Date(job.data.dueFor);
  const since = new Date(job.data.epoch);

  const db = getDb();

  const [recipient] = await db
    .select({
      email: users.email,
      language: users.language,
      competitionTitle: competitions.title,
      competitionSlug: competitions.slug,
      institutionSlug: institutions.slug,
      cabangTitle: competitionCategories.title,
      cabangCount: repostCategoryCountSql,
      hasTime: competitionCategories.submissionDeadlineHasTime,
    })
    .from(competitionRegistrations)
    .innerJoin(
      competitionCategories,
      eq(competitionCategories.id, competitionRegistrations.categoryId),
    )
    .innerJoin(competitions, eq(competitions.id, competitionCategories.competitionId))
    .innerJoin(institutions, eq(institutions.id, competitions.institutionId))
    .innerJoin(users, eq(users.id, competitionRegistrations.studentId))
    .where(
      and(
        registrantReminderRecipientCondition(),
        eq(competitionRegistrations.studentId, userId),
        eq(competitionRegistrations.categoryId, categoryId),
      ),
    )
    .limit(1);

  if (!recipient) {
    logger.warn("notification.failed", {
      event: "registrant.reminder",
      reason: "recipient_not_eligible",
      jobId: job.id,
      userId,
      categoryId,
    });
    return;
  }

  const wordNotice = (language: AppLanguage) => ({
    title: registrantReminderTitle(reminderKind, language),
    body: registrantReminderBody({
      competitionTitle: recipient.competitionTitle,
      cabangTitle: recipient.cabangCount >= 2 ? recipient.cabangTitle : null,
      dueFor,
      hasTime: reminderKind === "event_start_one_day" ? true : recipient.hasTime === true,
      language,
    }),
  });

  const alreadyNotified = await hasInboxNoticeSince(db, {
    userId,
    type: NOTIFICATION_TYPES.registrantReminder,
    texts: APP_LANGUAGES.map(wordNotice),
    since,
  });

  const { title, body } = wordNotice(recipient.language);

  if (!alreadyNotified) {
    await writeInboxNotificationSafely(
      db,
      { userId, type: NOTIFICATION_TYPES.registrantReminder, title, body },
      { event: "registrant.reminder", jobId: job.id ?? undefined },
    );
  }

  try {
    await sendRegistrantReminderEmail({
      toEmail: recipient.email,
      recipientId: userId,
      subject: registrantReminderSubject(
        reminderKind,
        recipient.competitionTitle,
        recipient.language,
      ),
      body,
      institutionSlug: recipient.institutionSlug,
      competitionSlug: recipient.competitionSlug,
      language: recipient.language,
    });
  } catch (error) {
    logger.error("notification.failed", {
      event: "registrant.reminder",
      jobId: job.id,
      recipientId: userId,
      error: error instanceof Error ? error.message : String(error),
    });
    throw error;
  }
};
