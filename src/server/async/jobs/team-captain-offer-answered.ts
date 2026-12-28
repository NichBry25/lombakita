import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/async/jobs/team-captain-offer-answered");

import { eq, sql } from "drizzle-orm";
import type { Job } from "bullmq";
import type { AppLanguage } from "@/lib/language/app-languages";
import { logger } from "@/lib/logger";
import { getDb } from "@/server/db/client";
import { teamCaptainOffers, teams, userProfiles, users } from "@/server/db/schema";
import { ASYNC_JOB_NAMES, type TeamCaptainOfferAnsweredPayload } from "@/server/async/contracts";
import { writeInboxNotificationSafely } from "@/server/notifications/inbox-write";
import { NOTIFICATION_TYPES } from "@/server/notifications/notification-types";
import { buildCaptainOfferAnsweredNotice } from "@/server/teams/team-captain-offer-core";
import { sendParticipantRemovalNoticeEmail } from "@/server/participants/participant-removal-notices";

export type TeamCaptainOfferAnsweredJob = Job<
  TeamCaptainOfferAnsweredPayload,
  void,
  typeof ASYNC_JOB_NAMES.teamCaptainOfferAnswered
>;

const EVENT = "team.captain_offer_answered";

// Tells the captain who made the offer that the member took it, turned it down, or left the team.
export const processTeamCaptainOfferAnsweredJob = async (
  job: TeamCaptainOfferAnsweredJob,
): Promise<void> => {
  const db = getDb();

  const [offer] = await db
    .select({
      fromUserId: teamCaptainOffers.fromUserId,
      toUserId: teamCaptainOffers.toUserId,
      teamName: teams.name,
    })
    .from(teamCaptainOffers)
    .innerJoin(teams, eq(teams.id, teamCaptainOffers.teamId))
    .where(eq(teamCaptainOffers.id, job.data.offerId))
    .limit(1);

  if (!offer || offer.fromUserId === null || offer.toUserId === null) {
    logger.warn("notification.failed", {
      event: EVENT,
      reason: "offer_or_party_not_found",
      jobId: job.id,
      offerId: job.data.offerId,
    });
    return;
  }

  const [captain] = await db
    .select({ email: users.email })
    .from(users)
    .where(eq(users.id, offer.fromUserId))
    .limit(1);

  const [member] = await db
    .select({ name: sql<string>`coalesce(${userProfiles.displayName}, ${users.username})` })
    .from(users)
    .leftJoin(userProfiles, eq(userProfiles.userId, users.id))
    .where(eq(users.id, offer.toUserId))
    .limit(1);

  if (!captain || !member) {
    logger.warn("notification.failed", {
      event: EVENT,
      reason: "captain_or_member_not_found",
      jobId: job.id,
      offerId: job.data.offerId,
    });
    return;
  }

  const recipientLanguage: AppLanguage = "id";
  const notice = buildCaptainOfferAnsweredNotice({
    answer: job.data.answer,
    memberName: member.name,
    teamName: offer.teamName,
    language: recipientLanguage,
  });

  await writeInboxNotificationSafely(
    db,
    {
      userId: offer.fromUserId,
      type: NOTIFICATION_TYPES.teamCaptainOfferAnswered,
      title: notice.inboxTitle,
      body: notice.body,
    },
    { event: EVENT, jobId: job.id ?? undefined },
  );

  try {
    await sendParticipantRemovalNoticeEmail({
      kind: "team_captain_offer_answered",
      toEmail: captain.email,
      recipientId: offer.fromUserId,
      notice,
      language: recipientLanguage,
    });
  } catch (error) {
    logger.error("notification.failed", {
      event: EVENT,
      jobId: job.id,
      recipientId: offer.fromUserId,
      error: error instanceof Error ? error.message : String(error),
    });
    throw error;
  }
};
