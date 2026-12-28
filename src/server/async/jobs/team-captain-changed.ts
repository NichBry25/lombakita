import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/async/jobs/team-captain-changed");

import { eq, sql } from "drizzle-orm";
import type { Job } from "bullmq";
import type { AppLanguage } from "@/lib/language/app-languages";
import { logger } from "@/lib/logger";
import { getDb } from "@/server/db/client";
import { competitions, teams, userProfiles, users } from "@/server/db/schema";
import { ASYNC_JOB_NAMES, type TeamCaptainChangedPayload } from "@/server/async/contracts";
import { writeInboxNotificationSafely } from "@/server/notifications/inbox-write";
import { NOTIFICATION_TYPES } from "@/server/notifications/notification-types";
import { buildTeamCaptainChangedNotice } from "@/server/participants/participant-removal-core";
import { sendParticipantRemovalNoticeEmail } from "@/server/participants/participant-removal-notices";

export type TeamCaptainChangedJob = Job<
  TeamCaptainChangedPayload,
  void,
  typeof ASYNC_JOB_NAMES.teamCaptainChanged
>;

const EVENT = "team.captain_changed";

// Tells one member of a team that the host picked a new captain. The new captain and every other
// active member each get their own job, so one failed email retries alone.
export const processTeamCaptainChangedJob = async (job: TeamCaptainChangedJob): Promise<void> => {
  const { teamId, recipientUserId, newCaptainUserId } = job.data;
  const db = getDb();

  const [team] = await db
    .select({ teamName: teams.name, competitionTitle: competitions.title })
    .from(teams)
    .innerJoin(competitions, eq(competitions.id, teams.competitionId))
    .where(eq(teams.id, teamId))
    .limit(1);

  const [recipient] = await db
    .select({ email: users.email })
    .from(users)
    .where(eq(users.id, recipientUserId))
    .limit(1);

  const [newCaptain] = await db
    .select({ name: sql<string>`coalesce(${userProfiles.displayName}, ${users.username})` })
    .from(users)
    .leftJoin(userProfiles, eq(userProfiles.userId, users.id))
    .where(eq(users.id, newCaptainUserId))
    .limit(1);

  if (!team || !recipient || !newCaptain) {
    logger.warn("notification.failed", {
      event: EVENT,
      reason: "team_recipient_or_captain_not_found",
      jobId: job.id,
      teamId,
      recipientUserId,
    });
    return;
  }

  const recipientLanguage: AppLanguage = "id";
  const notice = buildTeamCaptainChangedNotice({
    teamName: team.teamName,
    competitionTitle: team.competitionTitle,
    newCaptainName: newCaptain.name,
    recipientIsNewCaptain: recipientUserId === newCaptainUserId,
    language: recipientLanguage,
  });

  await writeInboxNotificationSafely(
    db,
    {
      userId: recipientUserId,
      type: NOTIFICATION_TYPES.teamCaptainChanged,
      title: notice.inboxTitle,
      body: notice.body,
    },
    { event: EVENT, jobId: job.id ?? undefined },
  );

  try {
    await sendParticipantRemovalNoticeEmail({
      kind: "team_captain_changed",
      toEmail: recipient.email,
      recipientId: recipientUserId,
      notice,
      language: recipientLanguage,
    });
  } catch (error) {
    logger.error("notification.failed", {
      event: EVENT,
      jobId: job.id,
      recipientId: recipientUserId,
      error: error instanceof Error ? error.message : String(error),
    });
    throw error;
  }
};
