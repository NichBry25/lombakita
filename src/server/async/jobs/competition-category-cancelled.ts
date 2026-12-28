import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/async/jobs/competition-category-cancelled");

import { and, eq } from "drizzle-orm";
import type { Job } from "bullmq";
import { getDb } from "@/server/db/client";
import {
  competitionCategories,
  competitionRegistrations,
  competitions,
  institutions,
  users,
} from "@/server/db/schema";
import { loadCompetitionPaymentGroupUserIds } from "@/server/finance/paid-registration";
import { logger } from "@/lib/logger";
import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { COMPETITION_NOTICE_WORDS } from "@/lib/language/words/competition-notice-words";
import { INSUFFICIENT_PARTICIPANTS_REASON } from "@/lib/competitions/competition-participation";
import {
  ASYNC_JOB_NAMES,
  type CompetitionCategoryCancelledPayload,
} from "@/server/async/contracts";
import { sendCompetitionCategoryCancelledEmail } from "@/server/notifications/notification-email";
import { writeInboxNotificationSafely } from "@/server/notifications/inbox-write";
import { NOTIFICATION_TYPES } from "@/server/notifications/notification-types";

export type CompetitionCategoryCancelledJob = Job<
  CompetitionCategoryCancelledPayload,
  void,
  typeof ASYNC_JOB_NAMES.competitionCategoryCancelled
>;

export const wordCabangCancelledNotice = (
  cabang: { categoryTitle: string; competitionTitle: string },
  isPayer: boolean,
  language: AppLanguage,
): { title: string; body: string } => {
  const words = wordsIn(COMPETITION_NOTICE_WORDS, language).branchCanceled;
  const opening = words.body(cabang.categoryTitle, cabang.competitionTitle);
  const body = isPayer ? `${opening} ${words.payerRefund}` : opening;
  return { title: words.title, body };
};

// Fan-out worker for the notice of a cabang cancelled for missing its minimum. Recipients are
// re-derived at run time from the rows the cancel wrote: that cabang, the reason and cancelled_at
// equal to the decision time carried as epoch. The refund line goes to the payment group of the
// priced manual payments of that cabang only.
export const processCompetitionCategoryCancelledJob = async (
  job: CompetitionCategoryCancelledJob,
): Promise<void> => {
  const { competitionId, categoryId, epoch } = job.data;

  const db = getDb();

  const [cabang] = await db
    .select({
      competitionTitle: competitions.title,
      competitionSlug: competitions.slug,
      institutionSlug: institutions.slug,
      categoryTitle: competitionCategories.title,
    })
    .from(competitions)
    .innerJoin(institutions, eq(institutions.id, competitions.institutionId))
    .innerJoin(competitionCategories, eq(competitionCategories.competitionId, competitions.id))
    .where(and(eq(competitions.id, competitionId), eq(competitionCategories.id, categoryId)))
    .limit(1);

  if (!cabang) {
    logger.warn("notification.failed", {
      event: "competition.category_cancelled",
      reason: "competition_category_not_found",
      jobId: job.id,
      competitionId,
      categoryId,
    });
    return;
  }

  const recipients = await db
    .select({
      userId: competitionRegistrations.studentId,
      email: users.email,
      language: users.language,
    })
    .from(competitionRegistrations)
    .innerJoin(users, eq(users.id, competitionRegistrations.studentId))
    .where(
      and(
        eq(competitionRegistrations.competitionId, competitionId),
        eq(competitionRegistrations.categoryId, categoryId),
        eq(competitionRegistrations.status, "cancelled"),
        eq(competitionRegistrations.cancellationReason, INSUFFICIENT_PARTICIPANTS_REASON),
        eq(competitionRegistrations.cancelledAt, new Date(epoch)),
      ),
    );

  if (recipients.length === 0) {
    logger.warn("notification.skipped", {
      event: "competition.category_cancelled",
      reason: "no_cabang_cancelled_recipients",
      jobId: job.id,
      competitionId,
      categoryId,
    });
    return;
  }

  const payerIds = await loadCompetitionPaymentGroupUserIds(competitionId, db, categoryId);

  for (const recipient of recipients) {
    const isPayer = payerIds.has(recipient.userId);
    const notice = wordCabangCancelledNotice(cabang, isPayer, recipient.language);

    await writeInboxNotificationSafely(
      db,
      {
        userId: recipient.userId,
        type: NOTIFICATION_TYPES.competitionCategoryCancelled,
        title: notice.title,
        body: notice.body,
      },
      { event: "competition.category_cancelled", jobId: job.id ?? undefined },
    );

    try {
      await sendCompetitionCategoryCancelledEmail({
        toEmail: recipient.email,
        recipientId: recipient.userId,
        competitionTitle: cabang.competitionTitle,
        categoryTitle: cabang.categoryTitle,
        transferRefundNotice: isPayer,
        publicCompetition: {
          institutionSlug: cabang.institutionSlug,
          competitionSlug: cabang.competitionSlug,
        },
        language: recipient.language,
      });
    } catch (error) {
      logger.warn("notification.failed", {
        event: "competition.category_cancelled",
        jobId: job.id,
        recipientId: recipient.userId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
};
