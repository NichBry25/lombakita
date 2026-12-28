import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/async/jobs/registration-documents-requested");

import { eq } from "drizzle-orm";
import type { Job } from "bullmq";
import { getDb } from "@/server/db/client";
import { users } from "@/server/db/schema";
import { formatWib } from "@/lib/dates/date-format";
import { logger } from "@/lib/logger";
import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { REGISTRATION_NOTICE_WORDS } from "@/lib/language/words/registration-notice-words";
import {
  ASYNC_JOB_NAMES,
  type RegistrationDocumentsRequestedPayload,
} from "@/server/async/contracts";
import { sendRegistrationDocumentsRequestedEmail } from "@/server/notifications/notification-email";
import { writeRegistrationLinkedInboxNotificationSafely } from "@/server/notifications/inbox-write";
import { NOTIFICATION_TYPES } from "@/server/notifications/notification-types";

export type RegistrationDocumentsRequestedJob = Job<
  RegistrationDocumentsRequestedPayload,
  void,
  typeof ASYNC_JOB_NAMES.registrationDocumentsRequested
>;

// Tells a new participant which documents the host's list asks of them. Like the single-request
// worker it does not re-read any row: the payload carries what was asked, and only the recipient's
// address is looked up. The inbox row's registration link is resolved inside its insert.
export const processRegistrationDocumentsRequestedJob = async (
  job: RegistrationDocumentsRequestedJob,
): Promise<void> => {
  const { registrationId, userId, competitionTitle, institutionName, titles, dueAtIso } = job.data;

  const db = getDb();

  const [user] = await db
    .select({ email: users.email })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);

  if (!user) {
    logger.warn("notification.failed", {
      event: "registration.documents_requested",
      reason: "user_not_found",
      jobId: job.id,
      userId,
      registrationId,
    });
    return;
  }

  const recipientLanguage: AppLanguage = "id";
  const words = wordsIn(REGISTRATION_NOTICE_WORDS, recipientLanguage).inbox.documentRequest;
  const dueLabel = formatWib(dueAtIso, "longDateTime", recipientLanguage);
  const titleList = titles.map((title) => `"${title}"`).join(", ");

  await writeRegistrationLinkedInboxNotificationSafely(
    db,
    {
      userId,
      type: NOTIFICATION_TYPES.registrationDocumentsRequested,
      title: words.title(competitionTitle, titles.length),
      body: words.listBody({
        institutionName,
        titleList,
        documentCount: titles.length,
        due: dueLabel,
      }),
      registrationLink: { kind: "same_cabang_as_registration", registrationId },
    },
    { event: "registration.documents_requested", jobId: job.id ?? undefined },
  );

  try {
    await sendRegistrationDocumentsRequestedEmail({
      toEmail: user.email,
      recipientId: userId,
      competitionTitle,
      institutionName,
      titles,
      dueAtIso,
      language: recipientLanguage,
    });
  } catch (error) {
    logger.error("notification.failed", {
      event: "registration.documents_requested",
      jobId: job.id,
      recipientId: userId,
      error: error instanceof Error ? error.message : String(error),
    });
    throw error;
  }
};
