import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/notifications/notification-email");

import { Resend } from "resend";
import { wordNoticeStepAfterClosedProof } from "@/lib/finance/next-step-after-closed-proof";
import { asSentence } from "@/lib/finance/payment-display";
import { publicEnv } from "@/config/env";
import { serverEnv } from "@/config/env.server";
import { formatWib } from "@/lib/dates/date-format";
import type { AppLanguage } from "@/lib/language/app-languages";
import { addressInLanguage } from "@/lib/language/english-address";
import { wordsIn } from "@/lib/language/words";
import { COMPETITION_NOTICE_WORDS } from "@/lib/language/words/competition-notice-words";
import { EMAIL_WORDS } from "@/lib/language/words/email-words";
import { INSTITUTION_NOTICE_WORDS } from "@/lib/language/words/institution-notice-words";
import { PAYMENT_NOTICE_WORDS } from "@/lib/language/words/payment-notice-words";
import { REGISTRATION_NOTICE_WORDS } from "@/lib/language/words/registration-notice-words";
import { logger } from "@/lib/logger";
import { resolveEmailDelivery, type EmailDelivery } from "@/server/email/delivery";
import { throwEmailSendFailure } from "@/server/email/send-failure";
import { groupLinkLine, type GroupLink } from "@/lib/competitions/group-links";

// A deadline carried on a job payload travels as an ISO string. Rendered in long form to match the
// registration-confirmation email, and with the time included because a document deadline is acted
// on the same day it falls.
const formatEmailDate = (isoDate: string, language: AppLanguage): string =>
  formatWib(isoDate, "longDateTime", language);

export const resolveBaseUrl = (): string => {
  return serverEnv.authUrl ?? serverEnv.appBaseUrl ?? publicEnv.appUrl ?? "http://localhost:3000";
};

// The front page in the language of the email. In Indonesian it is the base address alone.
const resolveHomeUrl = (language: AppLanguage): string => {
  const homePath = addressInLanguage(language, "/");
  return homePath === "/" ? resolveBaseUrl() : `${resolveBaseUrl()}${homePath}`;
};

const resolvePageUrl = (language: AppLanguage, path: string): string =>
  `${resolveBaseUrl()}${addressInLanguage(language, path)}`;

const resolveRegistrationsUrl = (): string =>
  `${resolveBaseUrl()}/candidate-dashboard/registrations`;

const wordDashboardLine = (language: AppLanguage): string =>
  wordsIn(EMAIL_WORDS, language).openDashboardLine(`${resolveBaseUrl()}/recruiter-dashboard`);

const resolveNotificationDelivery = (kind: string, toEmail: string): EmailDelivery | null => {
  return resolveEmailDelivery({ kind, to: toEmail });
};

const groupLinkLines = (
  groupLinks: readonly GroupLink[] | undefined,
  language: AppLanguage,
): string[] => {
  if (groupLinks === undefined || groupLinks.length === 0) return [];
  return [wordsIn(EMAIL_WORDS, language).groupLinksLead, ...groupLinks.map(groupLinkLine)];
};

export const sendRegistrationConfirmedEmail = async (options: {
  toEmail: string;
  recipientId: string;
  competitionTitle: string;
  registrationType: "individual" | "team";
  registeredAt: Date;
  groupLinks?: readonly GroupLink[];
  language: AppLanguage;
}): Promise<void> => {
  const delivery = resolveNotificationDelivery("registration_confirmed", options.toEmail);

  if (!delivery) {
    return;
  }

  const { apiKey, from } = delivery;
  const words = wordsIn(REGISTRATION_NOTICE_WORDS, options.language).email.confirmed;
  const dateFormatted = formatWib(options.registeredAt, "longDate", options.language);

  const resend = new Resend(apiKey);
  const { error } = await resend.emails.send({
    from,
    to: options.toEmail,
    subject: words.subject(options.competitionTitle),
    text: [
      words.opening(options.competitionTitle),
      "",
      words.kindLine(options.registrationType),
      words.dateLine(dateFormatted),
      ...groupLinkLines(options.groupLinks, options.language),
      "",
      words.followLine(resolveHomeUrl(options.language)),
    ].join("\n"),
  });

  if (error) {
    throwEmailSendFailure("registration_confirmed", error);
  }

  logger.info("notification.sent", {
    event: "registration.confirmed",
    recipientId: options.recipientId,
  });
};

export const sendRegistrationCancelledEmail = async (options: {
  toEmail: string;
  recipientId: string;
  competitionTitle: string;
  registrationType: "individual" | "team";
  language: AppLanguage;
}): Promise<void> => {
  const delivery = resolveNotificationDelivery("registration_cancelled", options.toEmail);

  if (!delivery) {
    return;
  }

  const { apiKey, from } = delivery;
  const words = wordsIn(REGISTRATION_NOTICE_WORDS, options.language).email.canceled;

  const resend = new Resend(apiKey);
  const { error } = await resend.emails.send({
    from,
    to: options.toEmail,
    subject: words.subject(options.competitionTitle),
    text: [
      words.opening(options.registrationType, options.competitionTitle),
      "",
      words.otherCompetitionsLine(resolveHomeUrl(options.language)),
    ].join("\n"),
  });

  if (error) {
    throwEmailSendFailure("registration_cancelled", error);
  }

  logger.info("notification.sent", {
    event: "registration.cancelled",
    recipientId: options.recipientId,
  });
};

export const sendSubmissionReceivedEmail = async (options: {
  toEmail: string;
  recipientId: string;
  competitionTitle: string;
  body: string;
  language: AppLanguage;
}): Promise<void> => {
  const delivery = resolveNotificationDelivery("submission_received", options.toEmail);

  if (!delivery) {
    return;
  }

  const { apiKey, from } = delivery;
  const words = wordsIn(REGISTRATION_NOTICE_WORDS, options.language).email.submissionReceived;
  const registrationsLine = wordsIn(EMAIL_WORDS, options.language).seeRegistrationsLine(
    resolveRegistrationsUrl(),
  );

  const resend = new Resend(apiKey);
  const { error } = await resend.emails.send({
    from,
    to: options.toEmail,
    subject: words.subject(options.competitionTitle),
    text: [options.body, "", registrationsLine].join("\n"),
  });

  if (error) {
    throwEmailSendFailure("submission_received", error);
  }

  logger.info("notification.sent", {
    event: "submission.received",
    recipientId: options.recipientId,
  });
};

export const sendResultPublishedEmail = async (options: {
  toEmail: string;
  recipientId: string;
  displayName: string | null;
  competitionTitle: string;
  language: AppLanguage;
}): Promise<void> => {
  const delivery = resolveNotificationDelivery("result_published", options.toEmail);

  if (!delivery) {
    return;
  }

  const { apiKey, from } = delivery;
  const greeting = wordsIn(EMAIL_WORDS, options.language).greeting(options.displayName);
  const words = wordsIn(REGISTRATION_NOTICE_WORDS, options.language);
  const announced = words.inbox.resultAnnounced.body(options.competitionTitle);

  const resend = new Resend(apiKey);
  const { error } = await resend.emails.send({
    from,
    to: options.toEmail,
    subject: words.email.resultPublished.subject(options.competitionTitle),
    text: [
      greeting,
      "",
      announced,
      "",
      words.email.resultPublished.checkLine(resolveHomeUrl(options.language)),
    ].join("\n"),
  });

  if (error) {
    throwEmailSendFailure("result_published", error);
  }

  logger.info("notification.sent", {
    event: "result.published",
    recipientId: options.recipientId,
  });
};

// Competition lifecycle emails. The copy lists broad change categories (schedule /
// fees / rules) and never the old/new field values; the listing page is the source of truth.
// Callers (the competition-edited/cancelled workers) invoke these fire-and-forget and warn-log on
// failure rather than rethrowing.
export const sendCompetitionEditedEmail = async (options: {
  toEmail: string;
  recipientId: string;
  competitionTitle: string;
  changeCategories?: string[];
  language: AppLanguage;
}): Promise<void> => {
  const delivery = resolveNotificationDelivery("competition_edited", options.toEmail);

  if (!delivery) {
    return;
  }

  const { apiKey, from } = delivery;

  const words = wordsIn(COMPETITION_NOTICE_WORDS, options.language).edited;
  const categories = options.changeCategories ?? [];
  const changeLine =
    categories.length > 0
      ? words.changedLine(words.listOfChanges(categories))
      : words.emailSomeDetails;

  const resend = new Resend(apiKey);
  const { error } = await resend.emails.send({
    from,
    to: options.toEmail,
    subject: words.emailSubject(options.competitionTitle),
    text: [
      words.emailOpening(options.competitionTitle),
      "",
      changeLine,
      "",
      words.emailCheckLine(resolveHomeUrl(options.language)),
    ].join("\n"),
  });

  if (error) {
    throwEmailSendFailure("competition_edited", error);
  }

  logger.info("notification.sent", {
    event: "competition.edited",
    recipientId: options.recipientId,
  });
};

export const sendCompetitionEventStartMovedEmail = async (options: {
  toEmail: string;
  recipientId: string;
  competitionTitle: string;
  newEventStartAtIso: string;
  language: AppLanguage;
}): Promise<void> => {
  const delivery = resolveNotificationDelivery("competition_event_start_moved", options.toEmail);

  if (!delivery) {
    return;
  }

  const { apiKey, from } = delivery;
  const words = wordsIn(COMPETITION_NOTICE_WORDS, options.language).eventStartMoved;
  const start = formatEmailDate(options.newEventStartAtIso, options.language);

  const resend = new Resend(apiKey);
  const { error } = await resend.emails.send({
    from,
    to: options.toEmail,
    subject: words.emailSubject(options.competitionTitle),
    text: [
      words.body(options.competitionTitle, start),
      "",
      words.emailCheckLine(resolveHomeUrl(options.language)),
    ].join("\n"),
  });

  if (error) {
    throwEmailSendFailure("competition_event_start_moved", error);
  }

  logger.info("notification.sent", {
    event: "competition.event_start_moved",
    recipientId: options.recipientId,
  });
};

const wordFraudCancelledEmailText = (
  competitionTitle: string,
  isPayer: boolean,
  language: AppLanguage,
): string => {
  const words = wordsIn(COMPETITION_NOTICE_WORDS, language).canceled;
  return [
    words.byLombakita(competitionTitle),
    ...(isPayer ? ["", words.payerOfFraudCancel, resolvePageUrl(language, "/kontak")] : []),
    "",
    words.emailOtherCompetitionsLine(resolveHomeUrl(language)),
  ].join("\n");
};

const publicCompetitionUrlOf = (
  publicCompetition: {
    institutionSlug: string;
    competitionSlug: string;
  },
  language: AppLanguage,
): string => {
  const institutionPart = encodeURIComponent(publicCompetition.institutionSlug);
  const competitionPart = encodeURIComponent(publicCompetition.competitionSlug);
  return resolvePageUrl(language, `/competitions/${institutionPart}/${competitionPart}`);
};

const wordOrganizerCancelledEmailText = (options: {
  competitionTitle: string;
  cancellationReason: string | undefined;
  isPayer: boolean;
  publicCompetitionUrl: string | null;
  language: AppLanguage;
}): string => {
  const words = wordsIn(COMPETITION_NOTICE_WORDS, options.language).canceled;
  const emailWords = wordsIn(EMAIL_WORDS, options.language);
  return [
    words.emailByOrganizer(options.competitionTitle),
    ...(options.cancellationReason ? ["", emailWords.reasonLine(options.cancellationReason)] : []),
    ...(options.isPayer
      ? [
          "",
          words.payerOfOrganizerCancel,
          resolvePageUrl(options.language, "/syarat-ketentuan#pembatalan-kompetisi"),
        ]
      : []),
    "",
    options.publicCompetitionUrl
      ? emailWords.seeCompetitionStatusLine(options.publicCompetitionUrl)
      : words.emailOtherCompetitionsLine(resolveHomeUrl(options.language)),
  ].join("\n");
};

export const sendCompetitionCancelledEmail = async (options: {
  toEmail: string;
  recipientId: string;
  competitionTitle: string;
  cancellationReason?: string;
  /** Set only for a recipient who holds a priced payment (see the worker's payer scoping). */
  transferRefundNotice?: boolean;
  /** Set when staff cancelled the competition for fraud: the words name Lombakita, not the organizer. */
  cancelledForFraud?: boolean;
  publicCompetition?: {
    institutionSlug: string;
    competitionSlug: string;
  };
  language: AppLanguage;
}): Promise<void> => {
  const delivery = resolveNotificationDelivery("competition_cancelled", options.toEmail);

  if (!delivery) {
    return;
  }

  const { apiKey, from } = delivery;
  const words = wordsIn(COMPETITION_NOTICE_WORDS, options.language).canceled;
  const publicCompetitionUrl = options.publicCompetition
    ? publicCompetitionUrlOf(options.publicCompetition, options.language)
    : null;
  const isPayer = options.transferRefundNotice === true;

  const resend = new Resend(apiKey);
  const { error } = await resend.emails.send({
    from,
    to: options.toEmail,
    subject: words.emailSubject(options.competitionTitle),
    text: options.cancelledForFraud
      ? wordFraudCancelledEmailText(options.competitionTitle, isPayer, options.language)
      : wordOrganizerCancelledEmailText({
          competitionTitle: options.competitionTitle,
          cancellationReason: options.cancellationReason,
          isPayer,
          publicCompetitionUrl,
          language: options.language,
        }),
  });

  if (error) {
    throwEmailSendFailure("competition_cancelled", error);
  }

  logger.info("notification.sent", {
    event: "competition.cancelled",
    recipientId: options.recipientId,
  });
};

export const sendCompetitionCategoryCancelledEmail = async (options: {
  toEmail: string;
  recipientId: string;
  competitionTitle: string;
  categoryTitle: string;
  transferRefundNotice: boolean;
  publicCompetition: {
    institutionSlug: string;
    competitionSlug: string;
  };
  language: AppLanguage;
}): Promise<void> => {
  const delivery = resolveNotificationDelivery("competition_category_cancelled", options.toEmail);

  if (!delivery) {
    return;
  }

  const { apiKey, from } = delivery;
  const words = wordsIn(COMPETITION_NOTICE_WORDS, options.language).branchCanceled;
  const publicCompetitionUrl = publicCompetitionUrlOf(options.publicCompetition, options.language);
  const statusLine = wordsIn(EMAIL_WORDS, options.language).seeCompetitionStatusLine(
    publicCompetitionUrl,
  );

  const resend = new Resend(apiKey);
  const { error } = await resend.emails.send({
    from,
    to: options.toEmail,
    subject: words.emailSubject(options.competitionTitle),
    text: [
      words.body(options.categoryTitle, options.competitionTitle),
      ...(options.transferRefundNotice ? ["", words.payerRefund] : []),
      "",
      statusLine,
    ].join("\n"),
  });

  if (error) {
    throwEmailSendFailure("competition_category_cancelled", error);
  }

  logger.info("notification.sent", {
    event: "competition.category_cancelled",
    recipientId: options.recipientId,
  });
};

export const sendRecruiterVerificationRejectedEmail = async (options: {
  toEmail: string;
  recipientId: string;
  rejectionReason: string;
  resubmissionAllowed: boolean;
  hostCheckTurnDown?: { title: string; body: string };
  language: AppLanguage;
}): Promise<void> => {
  const delivery = resolveNotificationDelivery("recruiter_verification_rejected", options.toEmail);

  if (!delivery) {
    return;
  }

  const { apiKey, from } = delivery;

  const words = wordsIn(INSTITUTION_NOTICE_WORDS, options.language).requestRejected;
  const { reasonLine } = wordsIn(EMAIL_WORDS, options.language);
  const dashboardLine = wordDashboardLine(options.language);
  const subject = options.hostCheckTurnDown?.title ?? words.title;
  const text = options.hostCheckTurnDown
    ? [options.hostCheckTurnDown.body, "", dashboardLine].join("\n")
    : [
        words.emailOpening,
        "",
        reasonLine(options.rejectionReason),
        "",
        words.emailNextStep(options.resubmissionAllowed),
        "",
        dashboardLine,
      ].join("\n");

  const resend = new Resend(apiKey);
  const { error } = await resend.emails.send({ from, to: options.toEmail, subject, text });

  if (error) {
    throwEmailSendFailure("recruiter_verification_rejected", error);
  }

  logger.info("notification.sent", {
    event: "recruiter.verification.rejected",
    recipientId: options.recipientId,
  });
};

export const sendRecruiterVerificationApprovedEmail = async (options: {
  toEmail: string;
  recipientId: string;
  title: string;
  body: string;
  path: string;
  language: AppLanguage;
}): Promise<void> => {
  const delivery = resolveNotificationDelivery("recruiter_verification_approved", options.toEmail);

  if (!delivery) {
    return;
  }

  const { apiKey, from } = delivery;

  const resend = new Resend(apiKey);
  const { error } = await resend.emails.send({
    from,
    to: options.toEmail,
    subject: options.title,
    text: [options.body, "", resolvePageUrl(options.language, options.path)].join("\n"),
  });

  if (error) {
    throwEmailSendFailure("recruiter_verification_approved", error);
  }

  logger.info("notification.sent", {
    event: "recruiter.verification.approved",
    recipientId: options.recipientId,
  });
};

// The notice of a staff decision on a workspace's tick or name: the notice's title as subject, its
// body and the link to the workspace's tick page.
export const sendInstitutionTickNoticeEmail = async (options: {
  toEmail: string;
  recipientId: string;
  title: string;
  body: string;
  institutionSlug: string;
  language: AppLanguage;
}): Promise<void> => {
  const delivery = resolveNotificationDelivery("institution_tick_notice", options.toEmail);

  if (!delivery) {
    return;
  }

  const { apiKey, from } = delivery;
  const words = wordsIn(INSTITUTION_NOTICE_WORDS, options.language).checkmark;
  const pageAddress = `${resolveBaseUrl()}/institution/${options.institutionSlug}/verification`;

  const resend = new Resend(apiKey);
  const { error } = await resend.emails.send({
    from,
    to: options.toEmail,
    subject: options.title,
    text: [options.body, "", words.emailPageLine(pageAddress)].join("\n"),
  });

  if (error) {
    throwEmailSendFailure("institution_tick_notice", error);
  }

  logger.info("notification.sent", {
    event: "institution.tick.notice",
    recipientId: options.recipientId,
  });
};

// The notice of a fee rule change: the notice's title as subject, its body and its link line.
export const sendFeeRuleChangeEmail = async (options: {
  toEmail: string;
  recipientId: string;
  title: string;
  body: string;
  linkLine: string;
}): Promise<void> => {
  const delivery = resolveNotificationDelivery("fee_rule_change_notice", options.toEmail);

  if (!delivery) {
    return;
  }

  const { apiKey, from } = delivery;

  const resend = new Resend(apiKey);
  const { error } = await resend.emails.send({
    from,
    to: options.toEmail,
    subject: options.title,
    text: [options.body, "", options.linkLine].join("\n"),
  });

  if (error) {
    throwEmailSendFailure("fee_rule_change_notice", error);
  }

  logger.info("notification.sent", {
    event: "fee.rule.change.notice",
    recipientId: options.recipientId,
  });
};

// The notice of a staff trust removal: the notice's title as subject, its body and the dashboard.
export const sendHostTrustRemovedEmail = async (options: {
  toEmail: string;
  recipientId: string;
  title: string;
  body: string;
  language: AppLanguage;
}): Promise<void> => {
  const delivery = resolveNotificationDelivery("host_trust_removed", options.toEmail);

  if (!delivery) {
    return;
  }

  const { apiKey, from } = delivery;

  const resend = new Resend(apiKey);
  const { error } = await resend.emails.send({
    from,
    to: options.toEmail,
    subject: options.title,
    text: [options.body, "", wordDashboardLine(options.language)].join("\n"),
  });

  if (error) {
    throwEmailSendFailure("host_trust_removed", error);
  }

  logger.info("notification.sent", {
    event: "host.trust.removed",
    recipientId: options.recipientId,
  });
};

// The notice of a takedown or a claim of a repost: the notice's title as subject, its body and the
// page of its audience. The poster is sent to their repost list, the claimant to their inbox.
export const sendRepostNoticeEmail = async (options: {
  toEmail: string;
  recipientId: string;
  title: string;
  body: string;
  audience: "poster" | "claimant";
  language: AppLanguage;
}): Promise<void> => {
  const delivery = resolveNotificationDelivery("repost_notice", options.toEmail);

  if (!delivery) {
    return;
  }

  const { apiKey, from } = delivery;

  const words = wordsIn(INSTITUTION_NOTICE_WORDS, options.language).repost;
  const linkLine =
    options.audience === "poster"
      ? words.emailPosterLine(`${resolveBaseUrl()}/repost`)
      : words.emailClaimantLine(`${resolveBaseUrl()}/inbox`);

  const resend = new Resend(apiKey);
  const { error } = await resend.emails.send({
    from,
    to: options.toEmail,
    subject: options.title,
    text: [options.body, "", linkLine].join("\n"),
  });

  if (error) {
    throwEmailSendFailure("repost_notice", error);
  }

  logger.info("notification.sent", {
    event: "repost.notice",
    recipientId: options.recipientId,
  });
};

// A staff alert, sent to each platform_ops account on its own, so no address is shown to the others.
export const sendInstagramWorkerAlertEmail = async (options: {
  toEmail: string;
  recipientId: string;
  subject: string;
  body: string;
}): Promise<void> => {
  const delivery = resolveNotificationDelivery("instagram_worker_alert", options.toEmail);

  if (!delivery) {
    return;
  }

  const { apiKey, from } = delivery;

  const resend = new Resend(apiKey);
  const { error } = await resend.emails.send({
    from,
    to: options.toEmail,
    subject: options.subject,
    text: options.body,
  });

  if (error) {
    throwEmailSendFailure("instagram_worker_alert", error);
  }

  logger.info("notification.sent", {
    event: "instagram.worker.alert",
    recipientId: options.recipientId,
  });
};

// The reminder of a saved listing's close: the notice's title as subject, its body and the public
// page of the listing.
export const sendSavedListingReminderEmail = async (options: {
  toEmail: string;
  recipientId: string;
  title: string;
  body: string;
  institutionSlug: string;
  competitionSlug: string;
  language: AppLanguage;
}): Promise<void> => {
  const delivery = resolveNotificationDelivery("saved_listing_reminder", options.toEmail);

  if (!delivery) {
    return;
  }

  const { apiKey, from } = delivery;
  const competitionUrl = resolvePageUrl(
    options.language,
    `/competitions/${options.institutionSlug}/${options.competitionSlug}`,
  );
  const linkLine = wordsIn(EMAIL_WORDS, options.language).seeCompetitionLine(competitionUrl);

  const resend = new Resend(apiKey);
  const { error } = await resend.emails.send({
    from,
    to: options.toEmail,
    subject: options.title,
    text: [options.body, "", linkLine].join("\n"),
  });

  if (error) {
    throwEmailSendFailure("saved_listing_reminder", error);
  }

  logger.info("notification.sent", {
    event: "saved.listing.reminder",
    recipientId: options.recipientId,
  });
};

// The reminder of a registered cabang's deadline or event start: the given subject, the body and the
// public page of the competition.
export const sendRegistrantReminderEmail = async (options: {
  toEmail: string;
  recipientId: string;
  subject: string;
  body: string;
  institutionSlug: string;
  competitionSlug: string;
  language: AppLanguage;
}): Promise<void> => {
  const delivery = resolveNotificationDelivery("registrant_reminder", options.toEmail);

  if (!delivery) {
    return;
  }

  const { apiKey, from } = delivery;
  const competitionUrl = resolvePageUrl(
    options.language,
    `/competitions/${options.institutionSlug}/${options.competitionSlug}`,
  );
  const linkLine = wordsIn(EMAIL_WORDS, options.language).seeCompetitionLine(competitionUrl);

  const resend = new Resend(apiKey);
  const { error } = await resend.emails.send({
    from,
    to: options.toEmail,
    subject: options.subject,
    text: [options.body, "", linkLine].join("\n"),
  });

  if (error) {
    throwEmailSendFailure("registrant_reminder", error);
  }

  logger.info("notification.sent", {
    event: "registrant.reminder",
    recipientId: options.recipientId,
  });
};

// The notice of a staff freeze or lift: the notice's title as subject, its body and the page of its
// audience. The organizer is sent to the competition's workspace page, the participants to their
// dashboard.
export const sendCompetitionFreezeNoticeEmail = async (options: {
  toEmail: string;
  recipientId: string;
  title: string;
  body: string;
  audience: "organizer" | "participants";
  institutionSlug: string;
  competitionSlug: string;
  language: AppLanguage;
}): Promise<void> => {
  const delivery = resolveNotificationDelivery("competition_freeze_notice", options.toEmail);

  if (!delivery) {
    return;
  }

  const { apiKey, from } = delivery;
  const base = resolveBaseUrl();
  const linkLine =
    options.audience === "organizer"
      ? wordsIn(COMPETITION_NOTICE_WORDS, options.language).freeze.emailOpenCompetitionLine(
          `${base}/institution/${options.institutionSlug}/competitions/${options.competitionSlug}`,
        )
      : wordsIn(EMAIL_WORDS, options.language).seeRegistrationsLine(`${base}/candidate-dashboard`);

  const resend = new Resend(apiKey);
  const { error } = await resend.emails.send({
    from,
    to: options.toEmail,
    subject: options.title,
    text: [options.body, "", linkLine].join("\n"),
  });

  if (error) {
    throwEmailSendFailure("competition_freeze_notice", error);
  }

  logger.info("notification.sent", {
    event: "competition.freeze.notice",
    recipientId: options.recipientId,
  });
};

// A participant is asked for a document. The email carries the ask, the deadline and where to go —
// enough to act on without signing in first to find out what is wanted.
export const sendRegistrationDocumentRequestedEmail = async (options: {
  toEmail: string;
  recipientId: string;
  competitionTitle: string;
  institutionName: string;
  title: string;
  instructions: string | null;
  dueAtIso: string;
  language: AppLanguage;
}): Promise<void> => {
  const delivery = resolveNotificationDelivery("registration_document_requested", options.toEmail);

  if (!delivery) {
    return;
  }

  const { apiKey, from } = delivery;
  const allWords = wordsIn(REGISTRATION_NOTICE_WORDS, options.language);
  const words = allWords.email.documentRequest;
  const deadline = formatEmailDate(options.dueAtIso, options.language);
  const uploadLine = wordsIn(EMAIL_WORDS, options.language).uploadDocumentsLine(
    resolveRegistrationsUrl(),
    1,
  );

  const resend = new Resend(apiKey);
  const { error } = await resend.emails.send({
    from,
    to: options.toEmail,
    subject: allWords.inbox.documentRequest.title(options.competitionTitle, 1),
    text: [
      words.opening(options.institutionName, options.competitionTitle),
      "",
      words.documentLine(options.title),
      ...(options.instructions ? ["", options.instructions] : []),
      "",
      words.deadlineLine(deadline),
      "",
      words.staysActive,
      "",
      uploadLine,
    ].join("\n"),
  });

  if (error) {
    throwEmailSendFailure("registration_document_requested", error);
  }
};

// A new registration is asked for every document of the host's list in one message.
export const sendRegistrationDocumentsRequestedEmail = async (options: {
  toEmail: string;
  recipientId: string;
  competitionTitle: string;
  institutionName: string;
  titles: string[];
  dueAtIso: string;
  language: AppLanguage;
}): Promise<void> => {
  const delivery = resolveNotificationDelivery("registration_documents_requested", options.toEmail);

  if (!delivery) {
    return;
  }

  const { apiKey, from } = delivery;
  const documentCount = options.titles.length;
  const allWords = wordsIn(REGISTRATION_NOTICE_WORDS, options.language);
  const words = allWords.email.documentList;
  const deadline = formatEmailDate(options.dueAtIso, options.language);
  const uploadLine = wordsIn(EMAIL_WORDS, options.language).uploadDocumentsLine(
    resolveRegistrationsUrl(),
    documentCount,
  );

  const resend = new Resend(apiKey);
  const { error } = await resend.emails.send({
    from,
    to: options.toEmail,
    subject: allWords.inbox.documentRequest.title(options.competitionTitle, documentCount),
    text: [
      words.opening(options.institutionName, options.competitionTitle, documentCount),
      "",
      words.documentsLead(documentCount),
      ...options.titles.map((title) => `- ${title}`),
      "",
      words.uploadDeadlineLine(deadline),
      "",
      uploadLine,
    ].join("\n"),
  });

  if (error) {
    throwEmailSendFailure("registration_documents_requested", error);
  }
};

// The verdict on a requested document. A rejection that reopens the request says so and carries the
// new deadline, so the recipient never has to guess whether they may try again.
export const sendRegistrationDocumentReviewedEmail = async (options: {
  toEmail: string;
  recipientId: string;
  competitionTitle: string;
  title: string;
  outcome: "accepted" | "rejected" | "revision_requested";
  reviewNote: string | null;
  dueAtIso: string | null;
  language: AppLanguage;
}): Promise<void> => {
  const delivery = resolveNotificationDelivery("registration_document_reviewed", options.toEmail);

  if (!delivery) {
    return;
  }

  const { apiKey, from } = delivery;

  const verdictWords = wordsIn(REGISTRATION_NOTICE_WORDS, options.language);
  const emailWords = wordsIn(EMAIL_WORDS, options.language);
  const subject = verdictWords.inbox.documentVerdict.titles[options.outcome](
    options.competitionTitle,
  );
  const reasonLines = options.reviewNote ? ["", emailWords.reasonLine(options.reviewNote)] : [];
  const newDeadlineLines = options.dueAtIso
    ? [
        "",
        verdictWords.email.documentVerdict.newDeadlineLine(
          formatEmailDate(options.dueAtIso, options.language),
        ),
      ]
    : [];

  const body =
    options.outcome === "accepted"
      ? [verdictWords.inbox.documentVerdict.acceptedBody(options.title)]
      : options.outcome === "revision_requested"
        ? [
            verdictWords.email.documentVerdict.uploadAgainOpening(options.title),
            ...reasonLines,
            ...newDeadlineLines,
          ]
        : [verdictWords.email.documentVerdict.rejectedOpening(options.title), ...reasonLines];

  const resend = new Resend(apiKey);
  const { error } = await resend.emails.send({
    from,
    to: options.toEmail,
    subject,
    text: [...body, "", emailWords.openRegistrationsLine(resolveRegistrationsUrl())].join("\n"),
  });

  if (error) {
    throwEmailSendFailure("registration_document_reviewed", error);
  }
};

/** The organiser's copy of "someone says they paid". */
export const sendPaymentProofSubmittedEmail = async (options: {
  toEmail: string;
  recipientId: string;
  competitionTitle: string;
  institutionSlug: string;
  competitionSlug: string;
  senderDisplayName: string;
  amount: string;
  language: AppLanguage;
}): Promise<void> => {
  const delivery = resolveNotificationDelivery("payment_proof_submitted", options.toEmail);

  if (!delivery) {
    return;
  }

  const { apiKey, from } = delivery;

  const reviewQueueUrl =
    `${resolveBaseUrl()}/institution/${encodeURIComponent(options.institutionSlug)}` +
    `/competitions/${encodeURIComponent(options.competitionSlug)}/payments`;

  const words = wordsIn(PAYMENT_NOTICE_WORDS, options.language).proofSubmitted;

  const resend = new Resend(apiKey);
  const { error } = await resend.emails.send({
    from,
    to: options.toEmail,
    subject: words.title(options.competitionTitle),
    text: [
      words.emailOpening(options.senderDisplayName, options.amount, options.competitionTitle),
      "",
      words.emailCompareStatement,
      "",
      words.emailReviewLine(reviewQueueUrl),
    ].join("\n"),
  });

  if (error) {
    throwEmailSendFailure("payment_proof_submitted", error);
  }
};

// What happened to the payer's proof and who can still give a chance, as the email and the inbox
// notice to finance staff both say it.
export const wordPayerBarredSituation = (
  barred: { payerDisplayName: string; newDeadline: string; competitionFrozen: boolean },
  language: AppLanguage,
): string => {
  const words = wordsIn(PAYMENT_NOTICE_WORDS, language).payerBarred;
  const rejection = words.rejection(barred.payerDisplayName);
  const chance = barred.competitionFrozen
    ? words.chanceDuringCheck
    : words.chanceBefore(`${formatEmailDate(barred.newDeadline, language)} WIB`);
  return `${rejection} ${chance}`;
};

/** The copy of finance staff of a payer who may not send a new proof. */
export const sendPayerBarredEmail = async (options: {
  toEmail: string;
  recipientId: string;
  competitionTitle: string;
  payerDisplayName: string;
  newDeadline: string;
  competitionFrozen: boolean;
  language: AppLanguage;
}): Promise<void> => {
  const delivery = resolveNotificationDelivery("payer_barred", options.toEmail);

  if (!delivery) {
    return;
  }

  const { apiKey, from } = delivery;

  const heldPaymentsUrl = `${resolveBaseUrl()}/finance/payments/tertahan`;

  const words = wordsIn(PAYMENT_NOTICE_WORDS, options.language).payerBarred;

  const resend = new Resend(apiKey);
  const { error } = await resend.emails.send({
    from,
    to: options.toEmail,
    subject: words.title(options.competitionTitle),
    text: [
      wordPayerBarredSituation(options, options.language),
      "",
      words.emailCheckLine(heldPaymentsUrl),
    ].join("\n"),
  });

  if (error) {
    throwEmailSendFailure("payer_barred", error);
  }

  logger.info("notification.sent", {
    event: "payment.payer.barred",
    recipientId: options.recipientId,
  });
};

type PaymentOutcomeKind = "verified" | "rejected" | "expired" | "voided";

/**
 * The body lines for one outcome.
 *
 * Early returns rather than a ternary chain: four outcomes with three different actors is the point
 * at which a nested conditional stops showing which sentence belongs to which decision, and WHICH
 * ACTOR EACH ARM NAMES is the property that has to stay legible here.
 */
const paymentOutcomeBody = (options: {
  competitionTitle: string;
  outcome: PaymentOutcomeKind;
  rejectionReason: string | null;
  resubmissionAllowed: boolean | null;
  newDeadline?: string | null;
  competitionFrozen?: boolean;
  now?: Date;
  amount: string;
  teamMayRegisterAgain?: boolean;
  language: AppLanguage;
}): string[] => {
  const words = wordsIn(PAYMENT_NOTICE_WORDS, options.language);
  const { reasonLine } = wordsIn(EMAIL_WORDS, options.language);
  const reasonLines = options.rejectionReason
    ? ["", reasonLine(asSentence(options.rejectionReason))]
    : [];
  const now = options.now ?? new Date();
  const wordStepByDeadline = (mayResubmit: boolean, deadline: string | null): string | null =>
    wordNoticeStepAfterClosedProof({
      mayResubmit,
      deadline,
      competitionFrozen: options.competitionFrozen === true,
      now,
      language: options.language,
    });

  if (options.outcome === "verified") {
    return [
      words.verified.emailOpening(options.amount, options.competitionTitle),
      "",
      words.verified.emailNothingToDo,
    ];
  }

  if (options.outcome === "rejected") {
    const barred = options.resubmissionAllowed === false;
    const stepWithoutDeadline = barred
      ? words.rejected.emailNoNewProof
      : words.rejected.uploadNewProof;
    const nextStep =
      options.newDeadline === undefined
        ? stepWithoutDeadline
        : wordStepByDeadline(!barred, options.newDeadline);
    const nextStepLines = nextStep ? ["", nextStep] : [];
    return [
      words.rejected.emailOpening(options.competitionTitle),
      ...reasonLines,
      ...nextStepLines,
    ];
  }

  if (options.outcome === "voided") {
    const nextStep =
      options.newDeadline === undefined
        ? words.voided.sendNewProof
        : wordStepByDeadline(true, options.newDeadline);
    const nextStepLines = nextStep ? ["", nextStep] : [];
    return [words.voided.emailOpening(options.competitionTitle), ...reasonLines, ...nextStepLines];
  }

  const registerAgainLines = options.teamMayRegisterAgain ? ["", words.teamMayRegisterAgain] : [];
  return [
    words.expired.emailOpening(options.competitionTitle),
    "",
    words.expired.emailNobodyDecided,
    ...registerAgainLines,
  ];
};

/** What became of the money, to a member of the payment group. */
export const sendPaymentOutcomeEmail = async (options: {
  toEmail: string;
  recipientId: string;
  competitionTitle: string;
  outcome: PaymentOutcomeKind;
  rejectionReason: string | null;
  resubmissionAllowed: boolean | null;
  newDeadline?: string | null;
  competitionFrozen?: boolean;
  now?: Date;
  amount: string;
  groupLinks?: readonly GroupLink[];
  teamMayRegisterAgain?: boolean;
  language: AppLanguage;
}): Promise<void> => {
  const delivery = resolveNotificationDelivery("payment_outcome", options.toEmail);

  if (!delivery) {
    return;
  }

  const { apiKey, from } = delivery;

  const words = wordsIn(PAYMENT_NOTICE_WORDS, options.language);
  const subject = words.outcomeTitles[options.outcome](options.competitionTitle);
  const body = paymentOutcomeBody(options);
  const registrationsLine = wordsIn(EMAIL_WORDS, options.language).openRegistrationsLine(
    resolveRegistrationsUrl(),
  );

  const resend = new Resend(apiKey);
  const { error } = await resend.emails.send({
    from,
    to: options.toEmail,
    subject,
    text: [
      ...body,
      ...groupLinkLines(options.groupLinks, options.language),
      "",
      registrationsLine,
    ].join("\n"),
  });

  if (error) {
    throwEmailSendFailure("payment_outcome", error);
  }
};
