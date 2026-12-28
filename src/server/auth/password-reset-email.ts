import { COMPANY } from "@/config/company";
import { serverEnv } from "@/config/env.server";
import type { AppLanguage } from "@/lib/language/app-languages";
import { addressInLanguage } from "@/lib/language/english-address";
import { wordsIn } from "@/lib/language/words";
import { ACCOUNT_EMAIL_WORDS } from "@/lib/language/words/account-email-words";
import { EMAIL_WORDS } from "@/lib/language/words/email-words";
import { logger } from "@/lib/logger";
import { resolveBaseUrl } from "@/server/auth/email-verification";
import { resolveEmailDelivery } from "@/server/email/delivery";
import { escapeHtml } from "@/server/email/escape-html";
import { rethrowSmtpSendFailure } from "@/server/email/send-failure";
import { buildResendSmtpTransport } from "@/server/email/smtp-transport";
import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/auth/password-reset-email");

const buildActionUrl = (path: string, language: AppLanguage): URL =>
  new URL(addressInLanguage(language, path), resolveBaseUrl());

// The same inline styles as the registration verification email. Every paragraph is escaped here,
// so a caller passes plain text and never HTML.
const renderEmailHtml = (options: {
  heading: string;
  name: string;
  paragraphs: string[];
  buttonLabel: string;
  actionUrl: string;
  showPlainLink: boolean;
  footer: string | null;
  language: AppLanguage;
}): string => {
  const greeting = wordsIn(ACCOUNT_EMAIL_WORDS, options.language).password.greeting(options.name);
  const otherLinkLead = wordsIn(EMAIL_WORDS, options.language).otherLinkLead;
  const paragraphs = options.paragraphs
    .map((paragraph) => `<p style="margin: 0 0 16px;">${escapeHtml(paragraph)}</p>`)
    .join("\n          ");
  const plainLink = options.showPlainLink
    ? `<p style="margin: 0 0 10px;">${otherLinkLead}</p>
          <p style="word-break: break-all; margin: 0 0 12px;">
            <a href="${options.actionUrl}">${options.actionUrl}</a>
          </p>`
    : "";
  const footer = options.footer
    ? `<p style="margin: 0; color: #3d5c56;">${escapeHtml(options.footer)}</p>`
    : "";

  return `
        <div lang="${options.language}" style="font-family: Arial, sans-serif; max-width: 560px; margin: 0 auto; color: #14453d;">
          <h2 style="margin-bottom: 12px;">${escapeHtml(options.heading)}</h2>
          <p style="margin: 0 0 12px;">${escapeHtml(greeting)}</p>
          ${paragraphs}
          <p style="margin: 0 0 16px;">
            <a href="${options.actionUrl}" style="background: #c6491b; color: #ffffff; text-decoration: none; padding: 10px 16px; border-radius: 8px; display: inline-block;">
              ${escapeHtml(options.buttonLabel)}
            </a>
          </p>
          ${plainLink}
          ${footer}
        </div>
      `;
};

export const sendPasswordResetEmail = async (options: {
  email: string;
  name: string;
  rawToken: string;
  language: AppLanguage;
}): Promise<void> => {
  const actionUrl = buildActionUrl("/auth/reset-password", options.language);
  actionUrl.searchParams.set("token", options.rawToken);
  const resetUrl = actionUrl.toString();

  // The reset link is an account credential, and a suppressed send logs whatever it is given. Only a
  // local machine may see it in a log.
  const logActionUrl = serverEnv.appEnv === "local" ? resetUrl : undefined;

  const delivery = resolveEmailDelivery({
    kind: "password_reset",
    to: options.email,
    actionUrl: logActionUrl,
  });

  if (!delivery) {
    return;
  }

  const sharedWords = wordsIn(ACCOUNT_EMAIL_WORDS, options.language).password;
  const words = wordsIn(ACCOUNT_EMAIL_WORDS, options.language).passwordReset;
  const transporter = buildResendSmtpTransport(delivery.apiKey);

  // The recipient stays inline at the send call: the send-site census resolves the address argument
  // off the call expression, and a hoisted object hides it.
  try {
    await transporter.sendMail({
      from: delivery.from,
      to: options.email,
      subject: words.subject,
      text: [
        sharedWords.greeting(options.name),
        "",
        words.requestLine,
        words.newPasswordLinkLead,
        resetUrl,
        "",
        words.validityLine,
      ].join("\n"),
      html: renderEmailHtml({
        heading: words.subject,
        name: options.name,
        paragraphs: [`${words.requestLine} ${words.newPasswordLinkLead}`],
        buttonLabel: sharedWords.resetButton,
        actionUrl: resetUrl,
        showPlainLink: true,
        footer: words.validityLine,
        language: options.language,
      }),
    });
  } catch (error: unknown) {
    rethrowSmtpSendFailure("password_reset", error);
  }

  logger.info("Password reset email sent");
};

export const sendPasswordResetGoogleNoticeEmail = async (options: {
  email: string;
  name: string;
  language: AppLanguage;
}): Promise<void> => {
  const loginUrl = buildActionUrl("/auth/login", options.language).toString();

  const delivery = resolveEmailDelivery({
    kind: "password_reset_google_notice",
    to: options.email,
    actionUrl: loginUrl,
  });

  if (!delivery) {
    return;
  }

  const sharedWords = wordsIn(ACCOUNT_EMAIL_WORDS, options.language).password;
  const words = wordsIn(ACCOUNT_EMAIL_WORDS, options.language).googleNotice;
  const transporter = buildResendSmtpTransport(delivery.apiKey);

  try {
    await transporter.sendMail({
      from: delivery.from,
      to: options.email,
      subject: words.subject,
      text: [
        sharedWords.greeting(options.name),
        "",
        words.explanation,
        words.signInLine,
        loginUrl,
        "",
        sharedWords.notRequestedLine,
      ].join("\n"),
      html: renderEmailHtml({
        heading: words.subject,
        name: options.name,
        paragraphs: [`${words.explanation} ${words.signInLine}`],
        buttonLabel: words.signInButton,
        actionUrl: loginUrl,
        showPlainLink: false,
        footer: sharedWords.notRequestedLine,
        language: options.language,
      }),
    });
  } catch (error: unknown) {
    rethrowSmtpSendFailure("password_reset_google_notice", error);
  }

  logger.info("Password reset Google notice email sent");
};

export const sendPasswordChangedEmail = async (options: {
  email: string;
  name: string;
  language: AppLanguage;
}): Promise<void> => {
  const forgotPasswordUrl = buildActionUrl("/auth/forgot-password", options.language).toString();

  const delivery = resolveEmailDelivery({
    kind: "password_changed",
    to: options.email,
    actionUrl: forgotPasswordUrl,
  });

  if (!delivery) {
    return;
  }

  const sharedWords = wordsIn(ACCOUNT_EMAIL_WORDS, options.language).password;
  const words = wordsIn(ACCOUNT_EMAIL_WORDS, options.language).passwordChanged;
  const notYouLine = words.notYouLine(forgotPasswordUrl, COMPANY.supportEmail);
  const transporter = buildResendSmtpTransport(delivery.apiKey);

  try {
    await transporter.sendMail({
      from: delivery.from,
      to: options.email,
      subject: words.subject,
      text: [sharedWords.greeting(options.name), "", words.changedLine, notYouLine].join("\n"),
      html: renderEmailHtml({
        heading: words.subject,
        name: options.name,
        paragraphs: [words.changedLine, notYouLine],
        buttonLabel: sharedWords.resetButton,
        actionUrl: forgotPasswordUrl,
        showPlainLink: false,
        footer: null,
        language: options.language,
      }),
    });
  } catch (error: unknown) {
    rethrowSmtpSendFailure("password_changed", error);
  }

  logger.info("Password changed email sent");
};
