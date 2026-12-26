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
import { TEAM_MAY_REGISTER_AGAIN_MESSAGE } from "@/lib/finance/registration-cancellation";
import { sendPaymentOutcomeEmail } from "@/server/notifications/notification-email";
import { groupLinksInboxText, type GroupLink } from "@/lib/competitions/group-links";
import { getGroupLinksForUserInCabang } from "@/server/registrations/group-link-service";
import { writeRegistrationLinkedInboxNotificationSafely } from "@/server/notifications/inbox-write";
import { NOTIFICATION_TYPES } from "@/server/notifications/notification-types";
import { asSentence, formatRupiah } from "@/lib/finance/payment-display";

export type PaymentOutcomeJob = Job<
  PaymentOutcomePayload,
  void,
  typeof ASYNC_JOB_NAMES.paymentOutcome
>;

// A job queued before owedAmount existed carries the amount as grossAmount alone.
const readOwedAmount = (data: { owedAmount: number } | { grossAmount: number }): number =>
  "owedAmount" in data ? data.owedAmount : data.grossAmount;

const inboxCopy = (
  outcome: PaymentOutcomePayload["outcome"],
  competitionTitle: string,
  amount: string,
  rejectionReason: string | null,
  resubmissionAllowed: boolean | null,
): { title: string; body: string } => {
  if (outcome === "verified") {
    return {
      title: `Pembayaran diverifikasi untuk ${competitionTitle}`,
      body: `Penyelenggara telah memverifikasi pembayaran sebesar ${amount}. Pendaftaran Anda aktif.`,
    };
  }

  if (outcome === "rejected") {
    return {
      title: `Bukti transfer ditolak untuk ${competitionTitle}`,
      body:
        `Penyelenggara menolak bukti transfer Anda.` +
        (rejectionReason ? ` Alasan: ${asSentence(rejectionReason)}` : "") +
        (resubmissionAllowed === false
          ? " Anda tidak dapat mengirim bukti baru. Hubungi penyelenggara sebelum batas waktu."
          : " Unggah bukti transfer yang baru sebelum batas waktu pembayaran."),
    };
  }

  if (outcome === "voided") {
    // LOMBAKITA IS THE ACTOR HERE, and saying so is the whole job of this arm. An operator voided
    // the proof; the organiser did not reject it. Naming the organiser would send the payer to
    // argue a decision that was never theirs.
    //
    // Resubmission is stated UNCONDITIONALLY because the write path allows it unconditionally: the
    // voided arm of `reopenManualPaymentProof` bypasses the organiser's bar (R9/R20). Hedging the
    // sentence would reintroduce in copy the restriction the code deliberately drops.
    return {
      title: `Bukti transfer dibatalkan untuk ${competitionTitle}`,
      body:
        `Tim Lombakita membatalkan bukti transfer Anda, bukan penyelenggara.` +
        (rejectionReason ? ` Alasan: ${asSentence(rejectionReason)}` : "") +
        " Anda dapat mengirim bukti transfer baru sebelum batas waktu pembayaran.",
    };
  }

  // NO ACTOR. "secara otomatis" and the explicit denial are both load-bearing: a cancellation with
  // no named cause reads as the organiser rejecting them, and this candidate would then appeal to
  // someone who made no decision.
  return {
    title: `Pendaftaran dibatalkan otomatis untuk ${competitionTitle}`,
    body: "Batas waktu pembayaran telah lewat, sehingga pendaftaran Anda dibatalkan secara otomatis. Ini bukan keputusan penyelenggara. Jika Anda sudah melakukan transfer, hubungi penyelenggara.",
  };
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
export const processPaymentOutcomeJob = async (job: PaymentOutcomeJob): Promise<void> => {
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
    .select({ id: users.id, email: users.email })
    .from(users)
    .where(inArray(users.id, recipientIds));

  const amount = formatRupiah(readOwedAmount(job.data), job.data.currency);
  const { title, body } = inboxCopy(
    outcome,
    competitionTitle,
    amount,
    job.data.rejectionReason,
    job.data.resubmissionAllowed,
  );

  const linksByRecipient = await readGroupLinksByRecipient(job.data, recipientIds, db);
  const teamMayRegisterAgain =
    outcome === "expired" &&
    (await mayExpiredTeamRegisterAgain(job.data.registrationId, new Date(), db));
  const inboxBody = teamMayRegisterAgain ? `${body} ${TEAM_MAY_REGISTER_AGAIN_MESSAGE}` : body;

  for (const recipient of recipients) {
    const groupLinks = linksByRecipient.get(recipient.id);
    await writeRegistrationLinkedInboxNotificationSafely(
      db,
      {
        userId: recipient.id,
        type: NOTIFICATION_TYPES.paymentOutcome,
        title,
        body:
          groupLinks === undefined
            ? inboxBody
            : `${inboxBody} Gabung grup peserta: ${groupLinksInboxText(groupLinks)}`,
        registrationLink: {
          kind: "same_cabang_as_registration",
          registrationId: job.data.registrationId,
        },
      },
      { event: "payment.outcome", jobId: job.id ?? undefined },
    );
  }

  for (const recipient of recipients) {
    try {
      await sendPaymentOutcomeEmail({
        toEmail: recipient.email,
        recipientId: recipient.id,
        competitionTitle,
        outcome,
        rejectionReason: job.data.rejectionReason,
        resubmissionAllowed: job.data.resubmissionAllowed,
        amount,
        groupLinks: linksByRecipient.get(recipient.id) ?? [],
        teamMayRegisterAgain,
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
