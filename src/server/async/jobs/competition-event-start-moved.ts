import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/async/jobs/competition-event-start-moved");

import { and, eq, ne } from "drizzle-orm";
import type { Job } from "bullmq";
import { getDb } from "@/server/db/client";
import { competitions, competitionRegistrations, users } from "@/server/db/schema";
import { logger } from "@/lib/logger";
import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { COMPETITION_NOTICE_WORDS } from "@/lib/language/words/competition-notice-words";
import { formatWib } from "@/lib/dates/date-format";
import { ASYNC_JOB_NAMES, type CompetitionEventStartMovedPayload } from "@/server/async/contracts";
import { sendCompetitionEventStartMovedEmail } from "@/server/notifications/notification-email";
import { writeRegistrationLinkedInboxNotificationSafely } from "@/server/notifications/inbox-write";
import { NOTIFICATION_TYPES } from "@/server/notifications/notification-types";

export type CompetitionEventStartMovedJob = Job<
  CompetitionEventStartMovedPayload,
  void,
  typeof ASYNC_JOB_NAMES.competitionEventStartMoved
>;

export const wordEventStartMovedNotice = (
  competitionTitle: string,
  newEventStartAtIso: string,
  language: AppLanguage,
): { title: string; body: string } => {
  const words = wordsIn(COMPETITION_NOTICE_WORDS, language).eventStartMoved;
  const start = formatWib(newEventStartAtIso, "longDateTime", language);
  return { title: words.title, body: words.body(competitionTitle, start) };
};

// Tells every registration that is not cancelled the new event start. Recipients are read at job-run
// time. The inbox row is written first and the email second, and a failure in either never blocks
// the next recipient (DEC-0076).
export const processCompetitionEventStartMovedJob = async (
  job: CompetitionEventStartMovedJob,
): Promise<void> => {
  const { competitionId, newEventStartAtIso } = job.data;

  const db = getDb();

  const [competition] = await db
    .select({ title: competitions.title })
    .from(competitions)
    .where(eq(competitions.id, competitionId))
    .limit(1);

  if (!competition) {
    logger.warn("notification.failed", {
      event: "competition.event_start_moved",
      reason: "competition_not_found",
      jobId: job.id,
      competitionId,
    });
    return;
  }

  const recipients = await db
    .select({
      userId: competitionRegistrations.studentId,
      registrationId: competitionRegistrations.id,
      email: users.email,
    })
    .from(competitionRegistrations)
    .innerJoin(users, eq(users.id, competitionRegistrations.studentId))
    .where(
      and(
        eq(competitionRegistrations.competitionId, competitionId),
        ne(competitionRegistrations.status, "cancelled"),
      ),
    );

  if (recipients.length === 0) {
    logger.warn("notification.skipped", {
      event: "competition.event_start_moved",
      reason: "no_active_recipients",
      jobId: job.id,
      competitionId,
    });
    return;
  }

  for (const recipient of recipients) {
    const recipientLanguage: AppLanguage = "id";
    const notice = wordEventStartMovedNotice(
      competition.title,
      newEventStartAtIso,
      recipientLanguage,
    );

    await writeRegistrationLinkedInboxNotificationSafely(
      db,
      {
        userId: recipient.userId,
        type: NOTIFICATION_TYPES.competitionEventStartMoved,
        title: notice.title,
        body: notice.body,
        registrationLink: { kind: "registration", registrationId: recipient.registrationId },
      },
      { event: "competition.event_start_moved", jobId: job.id ?? undefined },
    );

    try {
      await sendCompetitionEventStartMovedEmail({
        toEmail: recipient.email,
        recipientId: recipient.userId,
        competitionTitle: competition.title,
        newEventStartAtIso,
        language: recipientLanguage,
      });
    } catch (error) {
      logger.warn("notification.failed", {
        event: "competition.event_start_moved",
        jobId: job.id,
        recipientId: recipient.userId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
};
