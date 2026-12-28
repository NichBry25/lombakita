import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/async/jobs/participant-removal-undone");

import { eq } from "drizzle-orm";
import type { Job } from "bullmq";
import { logger } from "@/lib/logger";
import type { AppLanguage } from "@/lib/language/app-languages";
import { getDb } from "@/server/db/client";
import { competitionParticipantRemovals, competitions, users } from "@/server/db/schema";
import { ASYNC_JOB_NAMES, type ParticipantRemovalUndonePayload } from "@/server/async/contracts";
import { writeRegistrationLinkedInboxNotificationSafely } from "@/server/notifications/inbox-write";
import { NOTIFICATION_TYPES } from "@/server/notifications/notification-types";
import { buildParticipantRemovalUndoneNotice } from "@/server/participants/participant-removal-core";
import { sendParticipantRemovalNoticeEmail } from "@/server/participants/participant-removal-notices";

export type ParticipantRemovalUndoneJob = Job<
  ParticipantRemovalUndonePayload,
  void,
  typeof ASYNC_JOB_NAMES.participantRemovalUndone
>;

const EVENT = "participant.removal_undone";

// Tells a participant a host took the removal back. Same shape as the removal notice: inbox row
// first, then the email with its own rethrow-for-retry.
export const processParticipantRemovalUndoneJob = async (
  job: ParticipantRemovalUndoneJob,
): Promise<void> => {
  const { removalId } = job.data;
  const db = getDb();

  const [removal] = await db
    .select({
      userId: competitionParticipantRemovals.removedUserId,
      registrationId: competitionParticipantRemovals.registrationId,
      competitionTitle: competitions.title,
    })
    .from(competitionParticipantRemovals)
    .innerJoin(competitions, eq(competitions.id, competitionParticipantRemovals.competitionId))
    .where(eq(competitionParticipantRemovals.id, removalId))
    .limit(1);

  if (!removal || removal.userId === null) {
    logger.warn("notification.failed", {
      event: EVENT,
      reason: "removal_or_recipient_not_found",
      jobId: job.id,
      removalId,
    });
    return;
  }

  const [user] = await db
    .select({ email: users.email })
    .from(users)
    .where(eq(users.id, removal.userId))
    .limit(1);

  if (!user) {
    logger.warn("notification.failed", {
      event: EVENT,
      reason: "user_not_found",
      jobId: job.id,
      removalId,
    });
    return;
  }

  const recipientLanguage: AppLanguage = "id";
  const notice = buildParticipantRemovalUndoneNotice({
    competitionTitle: removal.competitionTitle,
    language: recipientLanguage,
  });

  await writeRegistrationLinkedInboxNotificationSafely(
    db,
    {
      userId: removal.userId,
      type: NOTIFICATION_TYPES.participantRemovalUndone,
      title: notice.inboxTitle,
      body: notice.body,
      registrationLink: { kind: "registration", registrationId: removal.registrationId },
    },
    { event: EVENT, jobId: job.id ?? undefined },
  );

  try {
    await sendParticipantRemovalNoticeEmail({
      kind: "participant_removal_undone",
      toEmail: user.email,
      recipientId: removal.userId,
      notice,
      language: recipientLanguage,
    });
  } catch (error) {
    logger.error("notification.failed", {
      event: EVENT,
      jobId: job.id,
      recipientId: removal.userId,
      error: error instanceof Error ? error.message : String(error),
    });
    throw error;
  }
};
