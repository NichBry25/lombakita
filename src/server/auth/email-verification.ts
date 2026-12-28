import { publicEnv } from "@/config/env";
import { serverEnv } from "@/config/env.server";
import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { ACCOUNT_EMAIL_WORDS } from "@/lib/language/words/account-email-words";
import { logger } from "@/lib/logger";
import { resolveEmailDelivery } from "@/server/email/delivery";
import { rethrowSmtpSendFailure } from "@/server/email/send-failure";
import { buildResendSmtpTransport } from "@/server/email/smtp-transport";
import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/auth/email-verification");

export const resolveBaseUrl = (): string => {
  return serverEnv.authUrl ?? serverEnv.appBaseUrl ?? publicEnv.appUrl ?? "http://localhost:3000";
};

export const sendRegistrationVerificationEmail = async (options: {
  email: string;
  code: string;
  language: AppLanguage;
}): Promise<void> => {
  const delivery = resolveEmailDelivery({
    kind: "registration_verification",
    to: options.email,
  });

  if (!delivery) {
    if (!serverEnv.emailDeliveryEnabled) {
      // Only where delivery is switched off (local and test), so a local sign-up can be finished
      // without an inbox.
      logger.info("auth.registration_code.delivery_suppressed", {
        email: options.email,
        code: options.code,
      });
    }
    return;
  }

  const sharedWords = wordsIn(ACCOUNT_EMAIL_WORDS, options.language).code;
  const words = wordsIn(ACCOUNT_EMAIL_WORDS, options.language).signUpCode;
  const transporter = buildResendSmtpTransport(delivery.apiKey);

  // The recipient stays inline at the send call rather than hoisted into a variable: the send-site
  // census resolves the address argument off the call expression, and a hoisted object hides it.
  try {
    await transporter.sendMail({
      from: delivery.from,
      to: options.email,
      subject: words.subject,
      text: [
        sharedWords.greeting,
        "",
        words.codeLead,
        options.code,
        "",
        words.validityLine,
        "",
        words.secrecyLine,
        "",
        sharedWords.notRequestedLine,
      ].join("\n"),
      html: `
        <div style="font-family: Arial, sans-serif; max-width: 560px; margin: 0 auto; color: #14453d;">
          <h2 style="margin-bottom: 12px;">${words.heading}</h2>
          <p style="margin: 0 0 12px;">${sharedWords.greeting}</p>
          <p style="margin: 0 0 12px;">${words.codeLead}</p>
          <p style="font-size: 28px; font-weight: 700; letter-spacing: 6px; margin: 0 0 16px;">${options.code}</p>
          <p style="margin: 0 0 12px;">${words.validityLine}</p>
          <p style="margin: 0 0 12px;">${words.secrecyLine}</p>
          <p style="margin: 0; color: #3d5c56;">${sharedWords.notRequestedLine}</p>
        </div>
      `,
    });
  } catch (error: unknown) {
    // Nodemailer throws rather than returning a provider error, so the SMTP reply code is the only
    // thing that separates a rejected sending identity from a temporary failure.
    rethrowSmtpSendFailure("registration_verification", error);
  }

  logger.info("Registration verification email sent", {
    email: options.email,
  });
};

export const sendOrganizationEmailCode = async (options: {
  userId: string;
  email: string;
  domain: string;
  code: string;
  language: AppLanguage;
}): Promise<void> => {
  const delivery = resolveEmailDelivery({
    kind: "organization_email_verification",
    to: options.email,
  });

  if (!delivery) {
    if (!serverEnv.emailDeliveryEnabled) {
      // Only where delivery is switched off (local and test), so a code can be read without an inbox.
      logger.info("auth.organization_email_code.delivery_suppressed", {
        userId: options.userId,
        domain: options.domain,
        code: options.code,
      });
    }
    return;
  }

  const sharedWords = wordsIn(ACCOUNT_EMAIL_WORDS, options.language).code;
  const words = wordsIn(ACCOUNT_EMAIL_WORDS, options.language).organizationEmailCode;
  const transporter = buildResendSmtpTransport(delivery.apiKey);

  // The recipient stays inline at the send call rather than hoisted into a variable: the send-site
  // census resolves the address argument off the call expression, and a hoisted object hides it.
  try {
    await transporter.sendMail({
      from: delivery.from,
      to: options.email,
      subject: words.subject,
      text: [
        sharedWords.greeting,
        "",
        words.codeLead,
        options.code,
        "",
        words.validityLine,
        "",
        words.secrecyLine,
        "",
        sharedWords.notRequestedLine,
      ].join("\n"),
      html: `
        <div style="font-family: Arial, sans-serif; max-width: 560px; margin: 0 auto; color: #14453d;">
          <h2 style="margin-bottom: 12px;">${words.heading}</h2>
          <p style="margin: 0 0 12px;">${sharedWords.greeting}</p>
          <p style="margin: 0 0 12px;">${words.codeLead}</p>
          <p style="font-size: 28px; font-weight: 700; letter-spacing: 6px; margin: 0 0 16px;">${options.code}</p>
          <p style="margin: 0 0 12px;">${words.validityLine}</p>
          <p style="margin: 0 0 12px;">${words.secrecyLine}</p>
          <p style="margin: 0; color: #3d5c56;">${sharedWords.notRequestedLine}</p>
        </div>
      `,
    });
  } catch (error: unknown) {
    // Nodemailer throws rather than returning a provider error, so the SMTP reply code is the only
    // thing that separates a rejected sending identity from a temporary failure.
    rethrowSmtpSendFailure("organization_email_verification", error);
  }

  logger.info("Organization email code sent", {
    userId: options.userId,
    domain: options.domain,
  });
};
