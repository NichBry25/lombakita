import { Resend } from "resend";
import type { InstitutionMembershipRole } from "@/server/db/schema";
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
import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/institution-invitations/invitation-email");

const resolveBaseUrl = (): string => {
  return serverEnv.authUrl ?? serverEnv.appBaseUrl ?? publicEnv.appUrl ?? "http://localhost:3000";
};

// Acceptance is now in-app (session-id matched), so the email no longer carries a
// token-acceptance link. Two variants:
//   targeted → the recipient already has an account; link them to their inbox to accept/reject.
//   claim    → the recipient has no account yet; link them to the method-first signup with the
//              invite carried as ?invite=<rawToken>. The login page resolves the token server-side
//              to prefill the invited email so claim-at-signup matches. We point DIRECTLY at
//              /auth/login (not /auth/register) so the DEC-0084 redirect cannot drop the param.
const buildInboxUrl = (language: AppLanguage): string =>
  new URL(addressInLanguage(language, "/inbox"), resolveBaseUrl()).toString();

const buildClaimSignupUrl = (rawToken: string, language: AppLanguage): string => {
  const url = new URL(addressInLanguage(language, "/auth/login"), resolveBaseUrl());
  url.searchParams.set("invite", rawToken);
  return url.toString();
};

const formatExpiryDate = (expiresAt: Date, language: AppLanguage): string => {
  return formatWib(expiresAt, "longDate", language);
};

export type InstitutionInvitationEmailMode = "targeted" | "claim";

export type InvitationEmail = { subject: string; text: string; html: string };

// For an address with no account, whose language nothing tells.
export const joinInvitationEmailLanguages = (
  indonesian: InvitationEmail,
  english: InvitationEmail,
): InvitationEmail => ({
  subject: `${indonesian.subject} / ${english.subject}`,
  text: `${indonesian.text}\n\n${english.text}`,
  html: `<div lang="id">${indonesian.html}</div><div lang="en">${english.html}</div>`,
});

const wordInstitutionInvitationEmail = (options: {
  institutionDisplayName: string;
  invitedRole: InstitutionMembershipRole;
  expiresAt: Date;
  mode: InstitutionInvitationEmailMode;
  actionUrl: string;
  language: AppLanguage;
}): InvitationEmail => {
  const { actionUrl, language } = options;
  const sharedWords = wordsIn(INVITATION_EMAIL_WORDS, language);
  const words = sharedWords.institution;
  const otherLinkLead = wordsIn(EMAIL_WORDS, language).otherLinkLead;
  const roleLabel = words.roleAfterAs[options.invitedRole];
  const expiryDate = formatExpiryDate(options.expiresAt, language);
  const expiryLine = words.expiryLine(expiryDate);
  const isClaim = options.mode === "claim";
  const ctaLabel = isClaim ? sharedWords.claimButton : sharedWords.inboxButton;
  const leadLine = isClaim ? words.claimLead(roleLabel) : words.inboxLead(roleLabel);
  const institutionDisplayNameHtml = escapeHtml(options.institutionDisplayName);
  const [invitedLine, roleLine] = words.htmlInvitedLines(
    `<strong>${institutionDisplayNameHtml}</strong>`,
    `<strong>${roleLabel}</strong>`,
  );

  return {
    subject: words.subject(options.institutionDisplayName),
    text: [
      words.textInvitedSentence(options.institutionDisplayName, roleLabel),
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
          ${invitedLine}
          ${roleLine}
        </p>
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

export const wordInstitutionInvitationEmailInBothLanguages = (options: {
  institutionDisplayName: string;
  invitedRole: InstitutionMembershipRole;
  expiresAt: Date;
  rawToken: string;
}): InvitationEmail => {
  const wordClaimEmail = (language: AppLanguage): InvitationEmail =>
    wordInstitutionInvitationEmail({
      institutionDisplayName: options.institutionDisplayName,
      invitedRole: options.invitedRole,
      expiresAt: options.expiresAt,
      mode: "claim",
      actionUrl: buildClaimSignupUrl(options.rawToken, language),
      language,
    });

  return joinInvitationEmailLanguages(wordClaimEmail("id"), wordClaimEmail("en"));
};

export const sendInstitutionInvitationEmail = async (options: {
  toEmail: string;
  institutionDisplayName: string;
  invitedRole: InstitutionMembershipRole;
  expiresAt: Date;
  mode: InstitutionInvitationEmailMode;
  // Required for `claim` mode (the signup link); ignored for `targeted`.
  rawToken?: string;
  language: AppLanguage;
}): Promise<void> => {
  if (options.mode === "claim" && !options.rawToken) {
    throw new Error("claim-mode invitation email requires a rawToken");
  }

  const actionUrl =
    options.mode === "claim"
      ? buildClaimSignupUrl(options.rawToken as string, options.language)
      : buildInboxUrl(options.language);

  const delivery = resolveEmailDelivery({
    kind: "institution_invitation",
    to: options.toEmail,
    actionUrl,
  });

  if (!delivery) {
    return;
  }

  const message = wordInstitutionInvitationEmail({
    institutionDisplayName: options.institutionDisplayName,
    invitedRole: options.invitedRole,
    expiresAt: options.expiresAt,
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
    throwEmailSendFailure("institution_invitation", error);
  }

  logger.info("invitation.email_sent", {
    institutionDisplayName: options.institutionDisplayName,
    invitedRole: options.invitedRole,
    mode: options.mode,
    toEmail: options.toEmail,
  });
};
