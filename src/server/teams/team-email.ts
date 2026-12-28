import { Resend } from "resend";
import { publicEnv } from "@/config/env";
import { serverEnv } from "@/config/env.server";
import { formatWib } from "@/lib/dates/date-format";
import type { AppLanguage } from "@/lib/language/app-languages";
import { addressInLanguage } from "@/lib/language/english-address";
import { wordsIn } from "@/lib/language/words";
import { EMAIL_WORDS } from "@/lib/language/words/email-words";
import { INVITATION_EMAIL_WORDS } from "@/lib/language/words/invitation-email-words";
import { logger } from "@/lib/logger";
import { resolveEmailDelivery } from "@/server/email/delivery";
import { escapeHtml } from "@/server/email/escape-html";
import { throwEmailSendFailure } from "@/server/email/send-failure";
import {
  joinInvitationEmailLanguages,
  type InvitationEmail,
} from "@/server/institution-invitations/invitation-email";
import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/teams/team-email");

const resolveBaseUrl = (): string => {
  return serverEnv.authUrl ?? serverEnv.appBaseUrl ?? publicEnv.appUrl ?? "http://localhost:3000";
};

// Mirrors institution-invitations/invitation-email.ts. Acceptance is in-app
// (session-id matched), so the email links to the inbox (targeted) or to the method-first signup
// carrying ?invite=<rawToken> (claim). Direct /auth/login link avoids the DEC-0084 param-drop.
const buildInboxUrl = (language: AppLanguage): string =>
  new URL(addressInLanguage(language, "/inbox"), resolveBaseUrl()).toString();

const buildClaimSignupUrl = (rawToken: string, language: AppLanguage): string => {
  const url = new URL(addressInLanguage(language, "/auth/login"), resolveBaseUrl());
  url.searchParams.set("invite", rawToken);
  return url.toString();
};

export type TeamInvitationEmailMode = "targeted" | "claim";

const wordTeamInvitationEmail = (options: {
  teamName: string;
  competitionTitle: string;
  inviterDisplayName: string | null;
  expiresAt: Date;
  joinsRegisteredTeam: boolean;
  mode: TeamInvitationEmailMode;
  actionUrl: string;
  language: AppLanguage;
}): InvitationEmail => {
  const { actionUrl, language } = options;
  const sharedWords = wordsIn(INVITATION_EMAIL_WORDS, language);
  const words = sharedWords.team;
  const otherLinkLead = wordsIn(EMAIL_WORDS, language).otherLinkLead;
  const registrationClosesAt = formatWib(options.expiresAt, "longDateTime", language);
  const expiryLine = words.expiryLine(registrationClosesAt);
  const inviterLabel = options.inviterDisplayName ?? words.unnamedInviter;
  const inviterLabelHtml = escapeHtml(inviterLabel);
  const teamNameHtml = escapeHtml(options.teamName);
  const competitionTitleHtml = escapeHtml(options.competitionTitle);
  const isClaim = options.mode === "claim";
  const ctaLabel = isClaim ? sharedWords.claimButton : sharedWords.inboxButton;
  const leadLine = isClaim ? words.claimLead : words.inboxLead;
  const invitedSentenceHtml = words.htmlInvitedSentence(
    `<strong>${inviterLabelHtml}</strong>`,
    `<strong>${competitionTitleHtml}</strong>`,
  );
  const teamLineHtml = words.teamLine(`<strong style="color: #5a6a1f;">${teamNameHtml}</strong>`);
  const registeredTeamParagraph = `<p style="margin: 0 0 12px;">${words.registeredTeamLine}</p>`;

  return {
    subject: words.subject(options.teamName, options.competitionTitle),
    text: [
      ...words.textInvitedLines(inviterLabel, options.competitionTitle),
      "",
      words.teamLine(options.teamName),
      ...(options.joinsRegisteredTeam ? ["", words.registeredTeamLine] : []),
      "",
      leadLine,
      actionUrl,
      "",
      expiryLine,
      "",
      sharedWords.notExpectedLine,
    ].join("\n"),
    html: `
      <div style="font-family: Arial, sans-serif; max-width: 560px; margin: 0 auto; color: #14453d;">
        <h2 style="margin-bottom: 12px;">${words.heading}</h2>
        <p style="margin: 0 0 12px;">
          ${invitedSentenceHtml}
        </p>
        <p style="margin: 0 0 12px;">
          ${teamLineHtml}
        </p>
        ${options.joinsRegisteredTeam ? registeredTeamParagraph : ""}
        <p style="margin: 0 0 16px;">${leadLine}</p>
        <p style="margin: 0 0 16px;">
          <a href="${actionUrl}" style="background: #c6491b; color: #ffffff; text-decoration: none; padding: 10px 16px; border-radius: 8px; display: inline-block;">
            ${ctaLabel}
          </a>
        </p>
        <p style="margin: 0 0 10px;">${otherLinkLead}</p>
        <p style="word-break: break-all; margin: 0 0 12px;">
          <a href="${actionUrl}">${actionUrl}</a>
        </p>
        <p style="margin: 0; color: #3d5c56;">${expiryLine}</p>
      </div>
    `,
  };
};

export const wordTeamInvitationEmailInBothLanguages = (options: {
  teamName: string;
  competitionTitle: string;
  inviterDisplayName: string | null;
  expiresAt: Date;
  joinsRegisteredTeam: boolean;
  rawToken: string;
}): InvitationEmail => {
  const wordClaimEmail = (language: AppLanguage): InvitationEmail =>
    wordTeamInvitationEmail({
      teamName: options.teamName,
      competitionTitle: options.competitionTitle,
      inviterDisplayName: options.inviterDisplayName,
      expiresAt: options.expiresAt,
      joinsRegisteredTeam: options.joinsRegisteredTeam,
      mode: "claim",
      actionUrl: buildClaimSignupUrl(options.rawToken, language),
      language,
    });

  return joinInvitationEmailLanguages(wordClaimEmail("id"), wordClaimEmail("en"));
};

export const sendTeamInvitationEmail = async (options: {
  toEmail: string;
  teamName: string;
  competitionTitle: string;
  inviterDisplayName: string | null;
  expiresAt: Date;
  // Joining a registered free team registers the teammate at once.
  joinsRegisteredTeam: boolean;
  mode: TeamInvitationEmailMode;
  // Required for `claim` mode (the signup link); ignored for `targeted`.
  rawToken?: string;
  language: AppLanguage;
}): Promise<void> => {
  if (options.mode === "claim" && !options.rawToken) {
    throw new Error("claim-mode team invitation email requires a rawToken");
  }

  const actionUrl =
    options.mode === "claim"
      ? buildClaimSignupUrl(options.rawToken as string, options.language)
      : buildInboxUrl(options.language);

  const delivery = resolveEmailDelivery({
    kind: "team_invitation",
    to: options.toEmail,
    actionUrl,
  });

  if (!delivery) {
    return;
  }

  const message = wordTeamInvitationEmail({
    teamName: options.teamName,
    competitionTitle: options.competitionTitle,
    inviterDisplayName: options.inviterDisplayName,
    expiresAt: options.expiresAt,
    joinsRegisteredTeam: options.joinsRegisteredTeam,
    mode: options.mode,
    actionUrl,
    language: options.language,
  });
  const resend = new Resend(delivery.apiKey);

  const { error } = await resend.emails.send({
    from: delivery.from,
    to: options.toEmail,
    ...message,
  });

  if (error) {
    throwEmailSendFailure("team_invitation", error);
  }

  logger.info("team_invitation.email_sent", {
    teamName: options.teamName,
    competitionTitle: options.competitionTitle,
    mode: options.mode,
    toEmail: options.toEmail,
  });
};
