import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/async/jobs/team-captain-offer-received");

import { eq, sql } from "drizzle-orm";
import type { Job } from "bullmq";
import type { AppLanguage } from "@/lib/language/app-languages";
import { logger } from "@/lib/logger";
import { getDb } from "@/server/db/client";
import { competitions, teamCaptainOffers, teams, userProfiles, users } from "@/server/db/schema";
import { ASYNC_JOB_NAMES, type TeamCaptainOfferReceivedPayload } from "@/server/async/contracts";
import { writeInboxNotificationSafely } from "@/server/notifications/inbox-write";
import { NOTIFICATION_TYPES } from "@/server/notifications/notification-types";
import { buildCaptainOfferReceivedNotice } from "@/server/teams/team-captain-offer-core";
import { sendParticipantRemovalNoticeEmail } from "@/server/participants/participant-removal-notices";

export type TeamCaptainOfferReceivedJob = Job<
  TeamCaptainOfferReceivedPayload,
  void,
  typeof ASYNC_JOB_NAMES.teamCaptainOfferReceived
>;

const EVENT = "team.captain_offer_received";

// Tells the member a captain offered the role to. The inbox item that carries accept and decline
// is read from the offer row, so this notice only points at it.
export const processTeamCaptainOfferReceivedJob = async (
  job: TeamCaptainOfferReceivedJob,
): Promise<void> => {
  const db = getDb();

  const [offer] = await db
    .select({
      fromUserId: teamCaptainOffers.fromUserId,
      toUserId: teamCaptainOffers.toUserId,
      teamName: teams.name,
      competitionTitle: competitions.title,
    })
    .from(teamCaptainOffers)
    .innerJoin(teams, eq(teams.id, teamCaptainOffers.teamId))
    .innerJoin(competitions, eq(competitions.id, teams.competitionId))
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

  const [recipient] = await db
    .select({ email: users.email })
    .from(users)
    .where(eq(users.id, offer.toUserId))
    .limit(1);

  const [captain] = await db
    .select({ name: sql<string>`coalesce(${userProfiles.displayName}, ${users.username})` })
    .from(users)
    .leftJoin(userProfiles, eq(userProfiles.userId, users.id))
    .where(eq(users.id, offer.fromUserId))
    .limit(1);

  if (!recipient || !captain) {
    logger.warn("notification.failed", {
      event: EVENT,
      reason: "recipient_or_captain_not_found",
      jobId: job.id,
      offerId: job.data.offerId,
    });
    return;
  }

  const recipientLanguage: AppLanguage = "id";
  const notice = buildCaptainOfferReceivedNotice({
    captainName: captain.name,
    teamName: offer.teamName,
    competitionTitle: offer.competitionTitle,
    language: recipientLanguage,
  });

  await writeInboxNotificationSafely(
    db,
    {
      userId: offer.toUserId,
      type: NOTIFICATION_TYPES.teamCaptainOfferReceived,
      title: notice.inboxTitle,
      body: notice.body,
    },
    { event: EVENT, jobId: job.id ?? undefined },
  );

  try {
    await sendParticipantRemovalNoticeEmail({
      kind: "team_captain_offer_received",
      toEmail: recipient.email,
      recipientId: offer.toUserId,
      notice,
      language: recipientLanguage,
    });
  } catch (error) {
    logger.error("notification.failed", {
      event: EVENT,
      jobId: job.id,
      recipientId: offer.toUserId,
      error: error instanceof Error ? error.message : String(error),
    });
    throw error;
  }
};
