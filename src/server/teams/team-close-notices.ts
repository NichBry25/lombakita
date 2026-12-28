import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/teams/team-close-notices");

import { Resend } from "resend";
import { formatWib } from "@/lib/dates/date-format";
import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { EMAIL_WORDS } from "@/lib/language/words/email-words";
import { TEAM_NOTICE_WORDS } from "@/lib/language/words/team-notice-words";
import { logger } from "@/lib/logger";
import { resolveBaseUrl } from "@/server/auth/email-verification";
import { resolveEmailDelivery } from "@/server/email/delivery";
import { throwEmailSendFailure } from "@/server/email/send-failure";

export const JOIN_REMINDER_LEAD_HOURS = 24;

// The title is both the inbox title and the email subject, and the body is both the inbox body and
// the email's first paragraph, so the two channels cannot say different things.
export type TeamCloseNotice = { title: string; body: string };

export type TeamCloseNoticeKind = "team_join_reminder" | "team_cancelled_below_minimum";

export type TeamShortfall = { missingMemberCount: number; minTeamSize: number };

export const buildTeamPagePath = (institutionSlug: string, competitionSlug: string): string =>
  `/competitions/${institutionSlug}/${competitionSlug}/registration`;

const sentencesAboutTheShortfall = (
  shortfall: TeamShortfall | null,
  language: AppLanguage,
): string[] => {
  const words = wordsIn(TEAM_NOTICE_WORDS, language).joinReminder;
  if (shortfall === null) {
    return [words.invitationsExpire];
  }

  return [
    words.membersStillNeeded(shortfall.missingMemberCount, shortfall.minTeamSize),
    words.canceledIfStillShort,
  ];
};

export const buildTeamJoinReminderNotice = (input: {
  competitionTitle: string;
  closesAt: Date;
  pendingInvitees: string[];
  shortfall: TeamShortfall | null;
  language: AppLanguage;
}): TeamCloseNotice => {
  const words = wordsIn(TEAM_NOTICE_WORDS, input.language).joinReminder;
  const hasPendingInvitees = input.pendingInvitees.length > 0;
  const closesAt = formatWib(input.closesAt, "longDateTime", input.language);
  const whatTheCaptainCanStillDo = hasPendingInvitees
    ? words.canReplaceInvitees
    : words.canStillInvite;

  const sentences = [
    words.closeSentence(closesAt),
    ...(hasPendingInvitees ? [words.pendingSentence(input.pendingInvitees)] : []),
    ...sentencesAboutTheShortfall(input.shortfall, input.language),
    whatTheCaptainCanStillDo,
  ];

  return {
    title: words.title(input.competitionTitle, JOIN_REMINDER_LEAD_HOURS),
    body: sentences.join(" "),
  };
};

export const buildTeamCancelledBelowMinimumNotice = (input: {
  competitionTitle: string;
  memberCount: number;
  minTeamSize: number;
  language: AppLanguage;
}): TeamCloseNotice => {
  const words = wordsIn(TEAM_NOTICE_WORDS, input.language).canceledBelowMinimum;
  const sentences = [
    words.tooFewMembers(input.memberCount, input.minTeamSize),
    words.canceledAutomatically,
    words.teamStays,
    words.notByTheOrganizer,
  ];

  return {
    title: words.title(input.competitionTitle),
    body: sentences.join(" "),
  };
};

export const sendTeamCloseNoticeEmail = async (options: {
  kind: TeamCloseNoticeKind;
  toEmail: string;
  recipientId: string;
  notice: TeamCloseNotice;
  teamPagePath: string;
  language: AppLanguage;
}): Promise<void> => {
  const delivery = resolveEmailDelivery({ kind: options.kind, to: options.toEmail });

  if (!delivery) {
    return;
  }

  const teamAddress = `${resolveBaseUrl()}${options.teamPagePath}`;
  const teamLine = wordsIn(EMAIL_WORDS, options.language).openTeamLine(teamAddress);
  const resend = new Resend(delivery.apiKey);
  const { error } = await resend.emails.send({
    from: delivery.from,
    to: options.toEmail,
    subject: options.notice.title,
    text: [options.notice.body, "", teamLine].join("\n"),
  });

  if (error) {
    throwEmailSendFailure(options.kind, error);
  }

  logger.info("notification.sent", { event: options.kind, recipientId: options.recipientId });
};
