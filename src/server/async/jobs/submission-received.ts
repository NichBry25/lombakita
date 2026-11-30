import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/async/jobs/submission-received");

import { eq } from "drizzle-orm";
import type { Job } from "bullmq";
import { getDb, type Database } from "@/server/db/client";
import {
  competitionRegistrations,
  competitions,
  competitionSubmissions,
  teams,
  userProfiles,
  users,
} from "@/server/db/schema";
import { logger } from "@/lib/logger";
import { ASYNC_JOB_NAMES, type SubmissionReceivedPayload } from "@/server/async/contracts";
import { sendSubmissionReceivedEmail } from "@/server/notifications/notification-email";
import { writeInboxNotificationSafely } from "@/server/notifications/inbox-write";
import { NOTIFICATION_TYPES } from "@/server/notifications/notification-types";

export type SubmissionReceivedJob = Job<
  SubmissionReceivedPayload,
  void,
  typeof ASYNC_JOB_NAMES.submissionReceived
>;

const loadTeamNoticeNames = async (teamId: string, uploaderUserId: string, db: Database) => {
  const [[team], [uploader]] = await Promise.all([
    db.select({ name: teams.name }).from(teams).where(eq(teams.id, teamId)).limit(1),
    db
      .select({ displayName: userProfiles.displayName, username: users.username })
      .from(users)
      .leftJoin(userProfiles, eq(userProfiles.userId, users.id))
      .where(eq(users.id, uploaderUserId))
      .limit(1),
  ]);

  return {
    teamName: team?.name ?? null,
    uploaderName: uploader ? (uploader.displayName ?? uploader.username) : null,
  };
};

const wordIndividualNoticeBody = (fileName: string, competitionTitle: string): string =>
  `Karyamu diterima: ${fileName} untuk kompetisi "${competitionTitle}".`;

const wordTeamNoticeBody = (input: {
  teamName: string;
  fileName: string;
  uploaderName: string;
  competitionTitle: string;
}): string =>
  `Karya ${input.teamName} diterima: ${input.fileName} (diunggah ${input.uploaderName}) untuk kompetisi "${input.competitionTitle}".`;

// One job per recipient. Dual-channel (DEC-0076): the in-app row is written first and isolated,
// then the email, which rethrows so BullMQ retries it. The inbox row lands whatever the email does.
export const processSubmissionReceivedJob = async (job: SubmissionReceivedJob): Promise<void> => {
  const { submissionId, registrationId, competitionId, uploaderUserId, recipientUserId } = job.data;

  const db = getDb();

  const [[recipient], [competition], [registration], [submission]] = await Promise.all([
    db.select({ email: users.email }).from(users).where(eq(users.id, recipientUserId)).limit(1),
    db
      .select({ title: competitions.title })
      .from(competitions)
      .where(eq(competitions.id, competitionId))
      .limit(1),
    db
      .select({
        registrationType: competitionRegistrations.registrationType,
        teamId: competitionRegistrations.teamId,
      })
      .from(competitionRegistrations)
      .where(eq(competitionRegistrations.id, registrationId))
      .limit(1),
    db
      .select({ fileName: competitionSubmissions.fileName })
      .from(competitionSubmissions)
      .where(eq(competitionSubmissions.id, submissionId))
      .limit(1),
  ]);

  const missing = [
    !recipient && "recipient_not_found",
    !competition && "competition_not_found",
    !registration && "registration_not_found",
    !submission && "submission_not_found",
  ].find(Boolean);

  if (!recipient || !competition || !registration || !submission) {
    logger.warn("notification.failed", {
      event: "submission.received",
      reason: missing,
      jobId: job.id,
      recipientUserId,
      submissionId,
    });
    return;
  }

  let body = wordIndividualNoticeBody(submission.fileName, competition.title);

  if (registration.registrationType === "team" && registration.teamId) {
    const { teamName, uploaderName } = await loadTeamNoticeNames(
      registration.teamId,
      uploaderUserId,
      db,
    );

    if (!teamName || !uploaderName) {
      logger.warn("notification.failed", {
        event: "submission.received",
        reason: !teamName ? "team_not_found" : "uploader_not_found",
        jobId: job.id,
        recipientUserId,
        submissionId,
      });
      return;
    }

    body = wordTeamNoticeBody({
      teamName,
      fileName: submission.fileName,
      uploaderName,
      competitionTitle: competition.title,
    });
  }

  await writeInboxNotificationSafely(
    db,
    {
      userId: recipientUserId,
      type: NOTIFICATION_TYPES.submissionReceived,
      title: "Karya diterima",
      body,
    },
    { event: "submission.received", jobId: job.id ?? undefined },
  );

  try {
    await sendSubmissionReceivedEmail({
      toEmail: recipient.email,
      recipientId: recipientUserId,
      competitionTitle: competition.title,
      body,
    });
  } catch (error) {
    logger.error("notification.failed", {
      event: "submission.received",
      jobId: job.id,
      recipientId: recipientUserId,
      error: error instanceof Error ? error.message : String(error),
    });
    throw error;
  }
};
