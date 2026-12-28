import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/async/jobs/payment-proof-submitted");

import { inArray } from "drizzle-orm";
import type { Job } from "bullmq";
import { getDb } from "@/server/db/client";
import { users } from "@/server/db/schema";
import { logger } from "@/lib/logger";
import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { PAYMENT_NOTICE_WORDS } from "@/lib/language/words/payment-notice-words";
import { ASYNC_JOB_NAMES, type PaymentProofSubmittedPayload } from "@/server/async/contracts";
import { listInstitutionAdminUserIds } from "@/server/institution-members/member-service";
import { sendPaymentProofSubmittedEmail } from "@/server/notifications/notification-email";
import { writeInboxNotificationSafely } from "@/server/notifications/inbox-write";
import { NOTIFICATION_TYPES } from "@/server/notifications/notification-types";
import { formatRupiah } from "@/lib/finance/payment-display";

type LegacyPaymentProofSubmittedPayload = Omit<
  PaymentProofSubmittedPayload,
  "senderDisplayName"
> & {
  payerDisplayName: string;
};

export type PaymentProofSubmittedJob = Job<
  PaymentProofSubmittedPayload | LegacyPaymentProofSubmittedPayload,
  void,
  typeof ASYNC_JOB_NAMES.paymentProofSubmitted
>;

// A job queued by a worker built before the sender field was renamed carries payerDisplayName.
const readSenderDisplayName = (data: PaymentProofSubmittedJob["data"]): string =>
  "senderDisplayName" in data ? data.senderDisplayName : data.payerDisplayName;

// A job queued before owedAmount existed carries the amount as grossAmount alone.
const readOwedAmount = (data: { owedAmount: number } | { grossAmount: number }): number =>
  "owedAmount" in data ? data.owedAmount : data.grossAmount;

export const wordProofSubmittedNotice = (
  proof: { senderDisplayName: string; competitionTitle: string; amount: string },
  language: AppLanguage,
): { title: string; body: string } => {
  const words = wordsIn(PAYMENT_NOTICE_WORDS, language).proofSubmitted;
  return {
    title: words.title(proof.competitionTitle),
    body: words.inboxBody(proof.senderDisplayName, proof.amount),
  };
};

/**
 * Tells the organiser a bukti transfer is waiting for them.
 *
 * ORGANISER-ONLY (R13). The payer just pressed the button; telling them they pressed it is noise,
 * and the panel already shows "Menunggu verifikasi". The people who need to know are the ones who
 * can act, which is why recipients come from `listInstitutionAdminUserIds`, the same set the
 * review gate admits, rather than from a list carried on the payload. Resolving at delivery also
 * means a staff member added between submission and dispatch is included.
 */
export const processPaymentProofSubmittedJob = async (
  job: PaymentProofSubmittedJob,
): Promise<void> => {
  const { proofId, competitionTitle, institutionId } = job.data;
  const senderDisplayName = readSenderDisplayName(job.data);

  const db = getDb();
  const recipientIds = await listInstitutionAdminUserIds(institutionId, db);

  if (recipientIds.length === 0) {
    // A real state, not a bug: an institution whose last admin membership was revoked. Logged
    // rather than thrown, because retrying cannot conjure a recipient.
    logger.warn("notification.skipped", {
      event: "payment.proof.submitted",
      reason: "no_active_admins",
      jobId: job.id,
      institutionId,
    });
    return;
  }

  const recipientRows = await db
    .select({ id: users.id, email: users.email })
    .from(users)
    .where(inArray(users.id, recipientIds));
  const recipientLanguage: AppLanguage = "id";
  const recipients = recipientRows.map((row) => ({ ...row, language: recipientLanguage }));
  const owedAmount = readOwedAmount(job.data);

  for (const recipient of recipients) {
    const amount = formatRupiah(owedAmount, job.data.currency, recipient.language);
    const notice = wordProofSubmittedNotice(
      { senderDisplayName, competitionTitle, amount },
      recipient.language,
    );
    await writeInboxNotificationSafely(
      db,
      {
        userId: recipient.id,
        type: NOTIFICATION_TYPES.paymentProofSubmitted,
        title: notice.title,
        body: notice.body,
      },
      { event: "payment.proof.submitted", jobId: job.id ?? undefined },
    );
  }

  // Email failures throw so BullMQ retries. The inbox rows above are written first and written
  // safely, so a retry re-sends mail without duplicating inbox entries the recipient has read.
  for (const recipient of recipients) {
    const amount = formatRupiah(owedAmount, job.data.currency, recipient.language);
    try {
      await sendPaymentProofSubmittedEmail({
        toEmail: recipient.email,
        recipientId: recipient.id,
        competitionTitle,
        institutionSlug: job.data.institutionSlug,
        competitionSlug: job.data.competitionSlug,
        senderDisplayName,
        amount,
        language: recipient.language,
      });
    } catch (error) {
      logger.error("notification.failed", {
        event: "payment.proof.submitted",
        jobId: job.id,
        recipientId: recipient.id,
        proofId,
        error: error instanceof Error ? error.message : String(error),
      });
      throw error;
    }
  }
};
