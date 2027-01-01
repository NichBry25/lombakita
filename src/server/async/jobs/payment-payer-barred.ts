import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/async/jobs/payment-payer-barred");

import type { Job } from "bullmq";
import { getDb } from "@/server/db/client";
import { logger } from "@/lib/logger";
import { APP_LANGUAGES, type AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { PAYMENT_NOTICE_WORDS } from "@/lib/language/words/payment-notice-words";
import { ASYNC_JOB_NAMES, type PaymentPayerBarredPayload } from "@/server/async/contracts";
import { listFinanceStaffRecipients } from "@/server/finance/finance-staff-recipients";
import {
  sendPayerBarredEmail,
  wordPayerBarredSituation,
} from "@/server/notifications/notification-email";
import { hasInboxNoticeSince } from "@/server/notifications/inbox-duplicate-check";
import { writeInboxNotificationSafely } from "@/server/notifications/inbox-write";
import { NOTIFICATION_TYPES } from "@/server/notifications/notification-types";

export type PaymentPayerBarredJob = Job<
  PaymentPayerBarredPayload,
  void,
  typeof ASYNC_JOB_NAMES.paymentPayerBarred
>;

const wordPayerBarredNotice = (
  barred: PaymentPayerBarredPayload,
  language: AppLanguage,
): { title: string; body: string } => {
  const words = wordsIn(PAYMENT_NOTICE_WORDS, language).payerBarred;
  const situation = wordPayerBarredSituation(barred, language);
  return {
    title: words.title(barred.competitionTitle),
    body: `${situation} ${words.inboxCheckLine}`,
  };
};

/** Tells finance staff of a payer whom only they can still release. */
export const processPaymentPayerBarredJob = async (job: PaymentPayerBarredJob): Promise<void> => {
  const db = getDb();
  const recipients = await listFinanceStaffRecipients(db);

  if (recipients.length === 0) {
    // Logged rather than thrown, because a retry cannot add a finance account.
    logger.warn("notification.skipped", {
      event: "payment.payer.barred",
      reason: "no_finance_staff",
      jobId: job.id,
    });
    return;
  }

  // A run that repeats writes no second inbox notice.
  const textsInEveryLanguage = APP_LANGUAGES.map((language) =>
    wordPayerBarredNotice(job.data, language),
  );
  const queuedAt = new Date(job.timestamp);

  for (const recipient of recipients) {
    const alreadyNotified = await hasInboxNoticeSince(db, {
      userId: recipient.id,
      type: NOTIFICATION_TYPES.payerBarred,
      texts: textsInEveryLanguage,
      since: queuedAt,
    });
    if (alreadyNotified) continue;

    const notice = wordPayerBarredNotice(job.data, recipient.language);
    await writeInboxNotificationSafely(
      db,
      {
        userId: recipient.id,
        type: NOTIFICATION_TYPES.payerBarred,
        title: notice.title,
        body: notice.body,
      },
      { event: "payment.payer.barred", jobId: job.id ?? undefined },
    );
  }

  // Every address is tried before the job throws, so one that fails holds back nobody else.
  const emailFailures: unknown[] = [];
  for (const recipient of recipients) {
    try {
      await sendPayerBarredEmail({
        toEmail: recipient.email,
        recipientId: recipient.id,
        competitionTitle: job.data.competitionTitle,
        payerDisplayName: job.data.payerDisplayName,
        newDeadline: job.data.newDeadline,
        competitionFrozen: job.data.competitionFrozen,
        language: recipient.language,
      });
    } catch (error) {
      logger.error("notification.failed", {
        event: "payment.payer.barred",
        jobId: job.id,
        recipientId: recipient.id,
        proofId: job.data.proofId,
        error: error instanceof Error ? error.message : String(error),
      });
      emailFailures.push(error);
    }
  }

  // Thrown so that BullMQ retries.
  if (emailFailures.length > 0) throw emailFailures[0];
};
