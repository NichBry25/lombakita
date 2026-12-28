import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/async/jobs/registration-confirmed");

import { eq } from "drizzle-orm";
import type { Job } from "bullmq";
import { getDb } from "@/server/db/client";
import { competitions, competitionRegistrations, userProfiles, users } from "@/server/db/schema";
import { logger } from "@/lib/logger";
import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { REGISTRATION_NOTICE_WORDS } from "@/lib/language/words/registration-notice-words";
import { ASYNC_JOB_NAMES, type RegistrationConfirmedPayload } from "@/server/async/contracts";
import { sendRegistrationConfirmedEmail } from "@/server/notifications/notification-email";
import { groupLinksInboxText } from "@/lib/competitions/group-links";
import { getGroupLinksForUserInCabang } from "@/server/registrations/group-link-service";
import { writeInboxNotificationSafely } from "@/server/notifications/inbox-write";
import { NOTIFICATION_TYPES } from "@/server/notifications/notification-types";

export type RegistrationConfirmedJob = Job<
  RegistrationConfirmedPayload,
  void,
  typeof ASYNC_JOB_NAMES.registrationConfirmed
>;

export const processRegistrationConfirmedJob = async (
  job: RegistrationConfirmedJob,
): Promise<void> => {
  const { registrationId, studentId, competitionId, registrationType } = job.data;

  const db = getDb();

  const [[user], [competition], registration] = await Promise.all([
    db
      .select({ email: users.email, displayName: userProfiles.displayName })
      .from(users)
      .leftJoin(userProfiles, eq(userProfiles.userId, users.id))
      .where(eq(users.id, studentId))
      .limit(1),
    db
      .select({ title: competitions.title })
      .from(competitions)
      .where(eq(competitions.id, competitionId))
      .limit(1),
    db
      .select({
        registeredAt: competitionRegistrations.registeredAt,
        categoryId: competitionRegistrations.categoryId,
      })
      .from(competitionRegistrations)
      .where(eq(competitionRegistrations.id, registrationId))
      .limit(1),
  ]);

  if (!user) {
    logger.warn("notification.failed", {
      event: "registration.confirmed",
      reason: "user_not_found",
      jobId: job.id,
      studentId,
    });
    return;
  }

  if (!competition) {
    logger.warn("notification.failed", {
      event: "registration.confirmed",
      reason: "competition_not_found",
      jobId: job.id,
      competitionId,
    });
    return;
  }

  const registeredAt = registration?.[0]?.registeredAt ?? new Date();
  const categoryId = registration?.[0]?.categoryId;

  // Read at delivery, so the links as they stand when the job runs are the ones that count.
  // A failed read throws before any row is written and BullMQ retries the job.
  const groupLinks =
    categoryId === undefined ? [] : await getGroupLinksForUserInCabang(studentId, categoryId, db);
  const recipientLanguage: AppLanguage = "id";
  const words = wordsIn(REGISTRATION_NOTICE_WORDS, recipientLanguage).inbox.confirmed;
  const confirmedBody = words.body(competition.title);

  // Dual-channel (DEC-0076): write the in-app notification row FIRST, in its own isolated
  // try/catch (the helper swallows failure, warns notification.inbox.failed, never rethrows).
  // Writing before the email dispatch guarantees the in-app row lands regardless of the email
  // outcome; the email block below keeps its rethrow-for-BullMQ-retry semantics unchanged.
  await writeInboxNotificationSafely(
    db,
    {
      userId: studentId,
      type: NOTIFICATION_TYPES.registrationConfirmed,
      title: words.title,
      body:
        groupLinks.length === 0
          ? confirmedBody
          : words.bodyWithGroupLinks(confirmedBody, groupLinksInboxText(groupLinks)),
    },
    { event: "registration.confirmed", jobId: job.id ?? undefined },
  );

  try {
    await sendRegistrationConfirmedEmail({
      toEmail: user.email,
      recipientId: studentId,
      competitionTitle: competition.title,
      registrationType,
      registeredAt,
      groupLinks,
      language: recipientLanguage,
    });
  } catch (error) {
    logger.error("notification.failed", {
      event: "registration.confirmed",
      jobId: job.id,
      recipientId: studentId,
      error: error instanceof Error ? error.message : String(error),
    });
    throw error;
  }
};
