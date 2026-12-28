import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/participants/participant-removal-notices");

import { Resend } from "resend";
import { logger } from "@/lib/logger";
import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { EMAIL_WORDS } from "@/lib/language/words/email-words";
import { resolveBaseUrl } from "@/server/auth/email-verification";
import { resolveEmailDelivery } from "@/server/email/delivery";
import { throwEmailSendFailure } from "@/server/email/send-failure";
import type { ParticipantRemovalNotice } from "@/server/participants/participant-removal-core";

export type ParticipantRemovalNoticeKind =
  | "participant_removed"
  | "participant_removal_undone"
  | "team_captain_changed"
  | "team_captain_offer_received"
  | "team_captain_offer_answered";

const REGISTRATIONS_PAGE_PATH = "/candidate-dashboard/registrations";

export const sendParticipantRemovalNoticeEmail = async (options: {
  kind: ParticipantRemovalNoticeKind;
  toEmail: string;
  recipientId: string;
  notice: ParticipantRemovalNotice;
  language: AppLanguage;
}): Promise<void> => {
  const delivery = resolveEmailDelivery({ kind: options.kind, to: options.toEmail });

  if (!delivery) {
    return;
  }

  const words = wordsIn(EMAIL_WORDS, options.language);
  const registrationsAddress = `${resolveBaseUrl()}${REGISTRATIONS_PAGE_PATH}`;
  const resend = new Resend(delivery.apiKey);
  const { error } = await resend.emails.send({
    from: delivery.from,
    to: options.toEmail,
    subject: options.notice.emailSubject,
    text: [options.notice.body, "", words.openRegistrationsLine(registrationsAddress)].join("\n"),
  });

  if (error) {
    throwEmailSendFailure(options.kind, error);
  }

  logger.info("notification.sent", { event: options.kind, recipientId: options.recipientId });
};
