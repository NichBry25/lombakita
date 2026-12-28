import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/async/jobs/competition-cancelled");

import { and, eq, or } from "drizzle-orm";
import type { Job } from "bullmq";
import { getDb } from "@/server/db/client";
import { competitions, competitionRegistrations, institutions, users } from "@/server/db/schema";
import { loadCompetitionPaymentGroupUserIds } from "@/server/finance/paid-registration";
import { logger } from "@/lib/logger";
import type { AppLanguage } from "@/lib/language/app-languages";
import { addressInLanguage } from "@/lib/language/english-address";
import { wordsIn } from "@/lib/language/words";
import { COMPETITION_NOTICE_WORDS } from "@/lib/language/words/competition-notice-words";
import { EMAIL_WORDS } from "@/lib/language/words/email-words";
import {
  FRAUD_CANCELLATION_REASON,
  getCompetitionCancellationReasonLabel,
  INSUFFICIENT_PARTICIPANTS_REASON,
} from "@/lib/competitions/competition-participation";
import { ASYNC_JOB_NAMES, type CompetitionCancelledPayload } from "@/server/async/contracts";
import { INSTITUTION_CANCELLATION_REASON } from "@/server/competitions/competition-lifecycle";
import { sendCompetitionCancelledEmail } from "@/server/notifications/notification-email";
import { writeRegistrationLinkedInboxNotificationSafely } from "@/server/notifications/inbox-write";
import { NOTIFICATION_TYPES } from "@/server/notifications/notification-types";

export type CompetitionCancelledJob = Job<
  CompetitionCancelledPayload,
  void,
  typeof ASYNC_JOB_NAMES.competitionCancelled
>;

const CANCELLATION_TERMS_PATH = "/syarat-ketentuan#pembatalan-kompetisi";

export const wordCancelledNoticeBody = (
  competitionTitle: string,
  cancellationReason: string | null,
  isPayer: boolean,
  language: AppLanguage,
): string => {
  const words = wordsIn(COMPETITION_NOTICE_WORDS, language).canceled;
  const opening = cancellationReason
    ? words.inboxByOrganizerWithReason(
        competitionTitle,
        wordsIn(EMAIL_WORDS, language).reasonLine(cancellationReason),
      )
    : words.inboxByOrganizer(competitionTitle);
  const termsAddress = addressInLanguage(language, CANCELLATION_TERMS_PATH);
  return isPayer ? `${opening} ${words.payerOfOrganizerCancel} ${termsAddress}` : opening;
};

export const wordFraudCancelledNoticeBody = (
  competitionTitle: string,
  isPayer: boolean,
  language: AppLanguage,
): string => {
  const words = wordsIn(COMPETITION_NOTICE_WORDS, language).canceled;
  const opening = words.byLombakita(competitionTitle);
  return isPayer ? `${opening} ${words.payerOfFraudCancel}` : opening;
};

export const buildCompetitionCancellationRecipientsCondition = (
  competitionId: string,
  cancelledAt: Date,
) =>
  and(
    eq(competitionRegistrations.competitionId, competitionId),
    eq(competitionRegistrations.status, "cancelled"),
    eq(competitionRegistrations.cancellationReason, INSTITUTION_CANCELLATION_REASON),
    eq(competitionRegistrations.cancelledAt, cancelledAt),
  )!;

// The registrations a cabang cancel wrote when that cabang was the competition's only one. They
// carry the insufficient-participants reason and the decision time, and are told the competition
// was cancelled for that reason.
const buildOnlyCabangCancellationRecipientsCondition = (competitionId: string, cancelledAt: Date) =>
  and(
    eq(competitionRegistrations.competitionId, competitionId),
    eq(competitionRegistrations.status, "cancelled"),
    eq(competitionRegistrations.cancellationReason, INSUFFICIENT_PARTICIPANTS_REASON),
    eq(competitionRegistrations.cancelledAt, cancelledAt),
  )!;

// Fan-out worker for "competition cancelled" (institution unpublish-as-cancellation, the staff
// fraud cancellation, and the cancel of a competition's only cabang).
// Recipients are re-derived AT JOB-RUN TIME from the exact cancellation batch: institution reason
// (or, for the only cabang, the insufficient-participants reason) plus cancelled_at equal to the
// persisted timestamp carried as `epoch`. The timestamp predicate is
// essential after unpublish → republish: old cancelled registrations must not receive the later
// cycle's cancellation notice again.
// Dual-channel (DEC-0076): in-app row first (isolated/swallowed), then email; never rethrows.
export const processCompetitionCancelledJob = async (
  job: CompetitionCancelledJob,
): Promise<void> => {
  const { competitionId, epoch } = job.data;

  const db = getDb();

  const [competition] = await db
    .select({
      title: competitions.title,
      slug: competitions.slug,
      institutionSlug: institutions.slug,
      cancelledAt: competitions.cancelledAt,
      cancellationReason: competitions.cancellationReason,
    })
    .from(competitions)
    .innerJoin(institutions, eq(institutions.id, competitions.institutionId))
    .where(eq(competitions.id, competitionId))
    .limit(1);

  if (!competition) {
    logger.warn("notification.failed", {
      event: "competition.cancelled",
      reason: "competition_not_found",
      jobId: job.id,
      competitionId,
    });
    return;
  }

  const cancelledForFraud = competition.cancellationReason === FRAUD_CANCELLATION_REASON;

  const cancelledAt = new Date(epoch);
  const recipients = await db
    .select({
      userId: competitionRegistrations.studentId,
      registrationId: competitionRegistrations.id,
      email: users.email,
      language: users.language,
      registrationCancellationReason: competitionRegistrations.cancellationReason,
    })
    .from(competitionRegistrations)
    .innerJoin(users, eq(users.id, competitionRegistrations.studentId))
    .where(
      or(
        buildCompetitionCancellationRecipientsCondition(competitionId, cancelledAt),
        buildOnlyCabangCancellationRecipientsCondition(competitionId, cancelledAt),
      ),
    );

  if (recipients.length === 0) {
    logger.warn("notification.skipped", {
      event: "competition.cancelled",
      reason: "no_institution_cancelled_recipients",
      jobId: job.id,
      competitionId,
    });
    return;
  }

  // WHOSE MONEY MAY BE WITH THE ORGANISER, so the refund sentence reaches them and nobody else.
  //
  // A team's one payment belongs to the whole team and any member may have sent the transfer, so the
  // sentence goes to the payment's whole group. Free registrants get no refund sentence at all,
  // because for them it would be an invented debt.
  const payerIds = await loadCompetitionPaymentGroupUserIds(competitionId, db);

  for (const recipient of recipients) {
    const isPayer = payerIds.has(recipient.userId);
    const cancelledForInsufficientParticipants =
      competition.cancellationReason === INSUFFICIENT_PARTICIPANTS_REASON ||
      recipient.registrationCancellationReason === INSUFFICIENT_PARTICIPANTS_REASON;
    const cancellationReason = cancelledForInsufficientParticipants
      ? getCompetitionCancellationReasonLabel(
          INSUFFICIENT_PARTICIPANTS_REASON,
          undefined,
          recipient.language,
        )
      : null;
    const publicCompetition =
      competition.cancelledAt && cancellationReason
        ? {
            institutionSlug: competition.institutionSlug,
            competitionSlug: competition.slug,
          }
        : undefined;
    const body = cancelledForFraud
      ? wordFraudCancelledNoticeBody(competition.title, isPayer, recipient.language)
      : wordCancelledNoticeBody(competition.title, cancellationReason, isPayer, recipient.language);

    // In-app notification row written FIRST (isolated/swallowed), so it lands regardless of the
    // stub email outcome.
    await writeRegistrationLinkedInboxNotificationSafely(
      db,
      {
        userId: recipient.userId,
        type: NOTIFICATION_TYPES.competitionCancelled,
        title: wordsIn(COMPETITION_NOTICE_WORDS, recipient.language).canceled.title,
        body,
        registrationLink: { kind: "registration", registrationId: recipient.registrationId },
      },
      { event: "competition.cancelled", jobId: job.id ?? undefined },
    );

    // Email dispatch — fire-and-forget, warn on failure (no rethrow).
    try {
      await sendCompetitionCancelledEmail({
        toEmail: recipient.email,
        recipientId: recipient.userId,
        competitionTitle: competition.title,
        cancellationReason: cancellationReason ?? undefined,
        transferRefundNotice: isPayer,
        publicCompetition,
        cancelledForFraud,
        language: recipient.language,
      });
    } catch (error) {
      logger.warn("notification.failed", {
        event: "competition.cancelled",
        jobId: job.id,
        recipientId: recipient.userId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
};
