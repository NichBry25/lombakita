import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/async/jobs/payment-outcome");

import { eq, inArray } from "drizzle-orm";
import type { Job } from "bullmq";
import { getDb, type Database } from "@/server/db/client";
import { competitionRegistrations, users } from "@/server/db/schema";
import { logger } from "@/lib/logger";
import { ASYNC_JOB_NAMES, type PaymentOutcomePayload } from "@/server/async/contracts";
import { resolvePaymentGroupMemberUserIds } from "@/server/finance/paid-registration";
import { resolveMemberUserIdsCancelledByExpiry } from "@/server/finance/payment-expiry-service";
import { mayExpiredTeamRegisterAgain } from "@/server/finance/expired-team-reopen-service";
import { sendPaymentOutcomeEmail } from "@/server/notifications/notification-email";
import { groupLinksInboxText, type GroupLink } from "@/lib/competitions/group-links";
import { getGroupLinksForUserInCabang } from "@/server/registrations/group-link-service";
import { writeRegistrationLinkedInboxNotificationSafely } from "@/server/notifications/inbox-write";
import { NOTIFICATION_TYPES } from "@/server/notifications/notification-types";
import { asSentence, formatRupiah } from "@/lib/finance/payment-display";
import { wordNoticeStepAfterClosedProof } from "@/lib/finance/next-step-after-closed-proof";
import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { EMAIL_WORDS } from "@/lib/language/words/email-words";
import { PAYMENT_NOTICE_WORDS } from "@/lib/language/words/payment-notice-words";

export type PaymentOutcomeJob = Job<
  PaymentOutcomePayload,
  void,
  typeof ASYNC_JOB_NAMES.paymentOutcome
>;

// A job queued before owedAmount existed carries the amount as grossAmount alone.
const readOwedAmount = (data: { owedAmount: number } | { grossAmount: number }): number =>
  "owedAmount" in data ? data.owedAmount : data.grossAmount;

const inboxCopy = (
  data: PaymentOutcomeJob["data"],
  amount: string,
  now: Date,
  language: AppLanguage,
): { title: string; body: string } => {
  const { outcome, competitionTitle, rejectionReason, resubmissionAllowed, newDeadline } = data;
  const words = wordsIn(PAYMENT_NOTICE_WORDS, language);
  const title = words.outcomeTitles[outcome](competitionTitle);
  const reasonPart = rejectionReason
    ? ` ${wordsIn(EMAIL_WORDS, language).reasonLine(asSentence(rejectionReason))}`
    : "";
  const wordStepByDeadline = (mayResubmit: boolean, deadline: string | null): string | null =>
    wordNoticeStepAfterClosedProof({
      mayResubmit,
      deadline,
      competitionFrozen: data.competitionFrozen === true,
      now,
      language,
    });

  if (outcome === "verified") {
    return { title, body: words.verified.inboxBody(amount) };
  }

  if (outcome === "rejected") {
    const barred = resubmissionAllowed === false;
    const stepWithoutDeadline = barred
      ? words.rejected.inboxNoNewProof
      : words.rejected.uploadNewProof;
    const nextStep =
      newDeadline === undefined ? stepWithoutDeadline : wordStepByDeadline(!barred, newDeadline);
    const stepPart = nextStep ? ` ${nextStep}` : "";
    return { title, body: `${words.rejected.inboxOpening}${reasonPart}${stepPart}` };
  }

  if (outcome === "voided") {
    const { inboxOpening, sendNewProof } = words.voided;
    const nextStep =
      newDeadline === undefined ? sendNewProof : wordStepByDeadline(true, newDeadline);
    const stepPart = nextStep ? ` ${nextStep}` : "";
    return { title, body: `${inboxOpening}${reasonPart}${stepPart}` };
  }

  return { title, body: words.expired.inboxBody };
};

export const wordOutcomeInboxNotice = (
  data: PaymentOutcomeJob["data"],
  groupLinks: readonly GroupLink[] | undefined,
  teamMayRegisterAgain: boolean,
  language: AppLanguage,
  now: Date = new Date(),
): { title: string; body: string } => {
  const amount = formatRupiah(readOwedAmount(data), data.currency, language);
  const { title, body } = inboxCopy(data, amount, now, language);
  const registerAgain = wordsIn(PAYMENT_NOTICE_WORDS, language).teamMayRegisterAgain;
  const fullBody = teamMayRegisterAgain ? `${body} ${registerAgain}` : body;
  if (groupLinks === undefined) return { title, body: fullBody };

  const { groupLinksLead } = wordsIn(EMAIL_WORDS, language);
  return { title, body: `${fullBody} ${groupLinksLead} ${groupLinksInboxText(groupLinks)}` };
};

/**
 * A verdict's recipients are carried on the payload, read when the verdict was given. A job queued
 * before the payload carried them resolves the whole payment group at delivery. An expiry's are
 * read at delivery, from the rows that this payment's expiry cancelled.
 */
const resolveRecipientUserIds = async (
  payload: PaymentOutcomePayload,
  db: Database,
): Promise<string[]> => {
  if (payload.outcome === "expired") {
    return resolveMemberUserIdsCancelledByExpiry(payload.registrationId, payload.paymentId, db);
  }

  if (payload.recipientUserIds !== undefined) return payload.recipientUserIds;

  return resolvePaymentGroupMemberUserIds(payload.registrationId, db);
};

/**
 * The group links each recipient may be given, read at delivery. Only a verified payment carries
 * them, and a recipient who fails the rule at delivery, or whose cabang holds none, has no entry.
 */
const readGroupLinksByRecipient = async (
  payload: PaymentOutcomePayload,
  recipientIds: string[],
  db: Database,
): Promise<Map<string, GroupLink[]>> => {
  const linksByRecipient = new Map<string, GroupLink[]>();
  if (payload.outcome !== "verified") return linksByRecipient;

  const [registration] = await db
    .select({ categoryId: competitionRegistrations.categoryId })
    .from(competitionRegistrations)
    .where(eq(competitionRegistrations.id, payload.registrationId))
    .limit(1);
  if (!registration) return linksByRecipient;

  for (const recipientId of recipientIds) {
    const links = await getGroupLinksForUserInCabang(recipientId, registration.categoryId, db);
    if (links.length > 0) linksByRecipient.set(recipientId, links);
  }
  return linksByRecipient;
};

/**
 * Announces a payment's outcome to the people it decides (R13).
 *
 * A team pays once, anchored on the captain's row. A verdict (verified, rejected or voided) decides
 * whether the team is still entered, so it goes to the members whose rows were active when it was
 * given. Telling the captain alone leaves the other members to discover from the competition page
 * that they are no longer registered. An expiry goes only to the members whose registrations were
 * cancelled by that expiry, so a teammate who joined after the payment keeps a live registration
 * and is not told otherwise.
 */
export const processPaymentOutcomeJob = async (
  job: PaymentOutcomeJob,
  now: Date = new Date(),
): Promise<void> => {
  const { paymentId, competitionTitle, outcome } = job.data;

  const db = getDb();
  const recipientIds = await resolveRecipientUserIds(job.data, db);

  if (recipientIds.length === 0) {
    logger.warn("notification.skipped", {
      event: "payment.outcome",
      reason: "no_group_members",
      jobId: job.id,
      paymentId,
    });
    return;
  }

  const recipients = await db
    .select({ id: users.id, email: users.email, language: users.language })
    .from(users)
    .where(inArray(users.id, recipientIds));

  const linksByRecipient = await readGroupLinksByRecipient(job.data, recipientIds, db);
  const teamMayRegisterAgain =
    outcome === "expired" && (await mayExpiredTeamRegisterAgain(job.data.registrationId, now, db));

  for (const recipient of recipients) {
    const { title, body } = wordOutcomeInboxNotice(
      job.data,
      linksByRecipient.get(recipient.id),
      teamMayRegisterAgain,
      recipient.language,
      now,
    );
    await writeRegistrationLinkedInboxNotificationSafely(
      db,
      {
        userId: recipient.id,
        type: NOTIFICATION_TYPES.paymentOutcome,
        title,
        body,
        registrationLink: {
          kind: "same_cabang_as_registration",
          registrationId: job.data.registrationId,
        },
      },
      { event: "payment.outcome", jobId: job.id ?? undefined },
    );
  }

  for (const recipient of recipients) {
    const amount = formatRupiah(readOwedAmount(job.data), job.data.currency, recipient.language);
    try {
      await sendPaymentOutcomeEmail({
        toEmail: recipient.email,
        recipientId: recipient.id,
        competitionTitle,
        outcome,
        rejectionReason: job.data.rejectionReason,
        resubmissionAllowed: job.data.resubmissionAllowed,
        newDeadline: job.data.newDeadline,
        competitionFrozen: job.data.competitionFrozen,
        now,
        amount,
        groupLinks: linksByRecipient.get(recipient.id) ?? [],
        teamMayRegisterAgain,
        language: recipient.language,
      });
    } catch (error) {
      logger.error("notification.failed", {
        event: "payment.outcome",
        jobId: job.id,
        recipientId: recipient.id,
        paymentId,
        error: error instanceof Error ? error.message : String(error),
      });
      throw error;
    }
  }
};
