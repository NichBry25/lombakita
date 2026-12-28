import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/async/jobs/participant-removed");

import { eq } from "drizzle-orm";
import type { Job } from "bullmq";
import { logger } from "@/lib/logger";
import type { AppLanguage } from "@/lib/language/app-languages";
import { getDb } from "@/server/db/client";
import { competitionParticipantRemovals, competitions, users } from "@/server/db/schema";
import { ASYNC_JOB_NAMES, type ParticipantRemovedPayload } from "@/server/async/contracts";
import { writeRegistrationLinkedInboxNotificationSafely } from "@/server/notifications/inbox-write";
import { NOTIFICATION_TYPES } from "@/server/notifications/notification-types";
import { buildParticipantRemovedNotice } from "@/server/participants/participant-removal-core";
import { sendParticipantRemovalNoticeEmail } from "@/server/participants/participant-removal-notices";

export type ParticipantRemovedJob = Job<
  ParticipantRemovedPayload,
  void,
  typeof ASYNC_JOB_NAMES.participantRemoved
>;

const EVENT = "participant.removed";

// Tells a participant a host removed them, with the host's reason as logged. The inbox row is
// written first and its failure is swallowed, so the email keeps its own rethrow-for-retry.
export const processParticipantRemovedJob = async (job: ParticipantRemovedJob): Promise<void> => {
  const { removalId, includePaymentSentence } = job.data;
  const db = getDb();

  const [removal] = await db
    .select({
      userId: competitionParticipantRemovals.removedUserId,
      registrationId: competitionParticipantRemovals.registrationId,
      reason: competitionParticipantRemovals.reason,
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
  const notice = buildParticipantRemovedNotice({
    competitionTitle: removal.competitionTitle,
    reason: removal.reason,
    includePaymentSentence,
    language: recipientLanguage,
  });

  await writeRegistrationLinkedInboxNotificationSafely(
    db,
    {
      userId: removal.userId,
      type: NOTIFICATION_TYPES.participantRemoved,
      title: notice.inboxTitle,
      body: notice.body,
      registrationLink: { kind: "registration", registrationId: removal.registrationId },
    },
    { event: EVENT, jobId: job.id ?? undefined },
  );

  try {
    await sendParticipantRemovalNoticeEmail({
      kind: "participant_removed",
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
