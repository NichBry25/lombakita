// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";
import { COMPANY } from "@/config/company";
import type { AppLanguage } from "@/lib/language/app-languages";

const mocks = vi.hoisted(() => ({
  resolveEmailDelivery: vi.fn(),
  sendMail: vi.fn(),
  serverEnv: { appEnv: "test" as string, emailDeliveryEnabled: true },
}));

vi.mock("@/config/env.server", () => ({ serverEnv: mocks.serverEnv }));
vi.mock("@/config/env", () => ({ publicEnv: { appUrl: "https://lombakita.test" } }));
vi.mock("@/server/runtime/assert-server-only", () => ({ assertServerOnly: vi.fn() }));
vi.mock("@/lib/logger", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock("@/server/email/delivery", () => ({ resolveEmailDelivery: mocks.resolveEmailDelivery }));
vi.mock("@/server/email/smtp-transport", () => ({
  buildResendSmtpTransport: () => ({ sendMail: mocks.sendMail }),
}));

import {
  sendOrganizationEmailCode,
  sendRegistrationVerificationEmail,
} from "@/server/auth/email-verification";
import {
  sendPasswordChangedEmail,
  sendPasswordResetEmail,
  sendPasswordResetGoogleNoticeEmail,
} from "@/server/auth/password-reset-email";

const EMAIL = "ada@example.test";
const CODE = "042917";
const TOKEN = "t".repeat(64);
const NAME = "Ada <b> & co";
const NAME_HTML = "Ada &lt;b&gt; &amp; co";

const codeHtml = (parts: {
  heading: string;
  greeting: string;
  codeLead: string;
  validityLine: string;
  secrecyLine: string;
  notRequestedLine: string;
}) => `
        <div style="font-family: Arial, sans-serif; max-width: 560px; margin: 0 auto; color: #14453d;">
          <h2 style="margin-bottom: 12px;">${parts.heading}</h2>
          <p style="margin: 0 0 12px;">${parts.greeting}</p>
          <p style="margin: 0 0 12px;">${parts.codeLead}</p>
          <p style="font-size: 28px; font-weight: 700; letter-spacing: 6px; margin: 0 0 16px;">${CODE}</p>
          <p style="margin: 0 0 12px;">${parts.validityLine}</p>
          <p style="margin: 0 0 12px;">${parts.secrecyLine}</p>
          <p style="margin: 0; color: #3d5c56;">${parts.notRequestedLine}</p>
        </div>
      `;

const passwordHtml = (parts: {
  language: AppLanguage;
  heading: string;
  greeting: string;
  paragraphs: string[];
  button: string;
  url: string;
  otherLinkLead: string | null;
  footer: string | null;
}) => {
  const paragraphs = parts.paragraphs
    .map((paragraph) => `<p style="margin: 0 0 16px;">${paragraph}</p>`)
    .join("\n          ");
  const plainLink =
    parts.otherLinkLead === null
      ? ""
      : `<p style="margin: 0 0 10px;">${parts.otherLinkLead}</p>
          <p style="word-break: break-all; margin: 0 0 12px;">
            <a href="${parts.url}">${parts.url}</a>
          </p>`;
  const footer =
    parts.footer === null ? "" : `<p style="margin: 0; color: #3d5c56;">${parts.footer}</p>`;

  return `
        <div lang="${parts.language}" style="font-family: Arial, sans-serif; max-width: 560px; margin: 0 auto; color: #14453d;">
          <h2 style="margin-bottom: 12px;">${parts.heading}</h2>
          <p style="margin: 0 0 12px;">${parts.greeting}</p>
          ${paragraphs}
          <p style="margin: 0 0 16px;">
            <a href="${parts.url}" style="background: #c6491b; color: #ffffff; text-decoration: none; padding: 10px 16px; border-radius: 8px; display: inline-block;">
              ${parts.button}
            </a>
          </p>
          ${plainLink}
          ${footer}
        </div>
      `;
};

const sentMessage = () =>
  mocks.sendMail.mock.calls[0]![0] as { subject: string; text: string; html: string };

const expectSent = (message: { subject: string; text: string; html: string }) => {
  expect(sentMessage()).toEqual({ from: "noreply@lombakita.test", to: EMAIL, ...message });
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.resolveEmailDelivery.mockReturnValue({ apiKey: "key", from: "noreply@lombakita.test" });
});

describe("the sign-up code email", () => {
  it.each([
    {
      language: "id" as const,
      subject: "Kode verifikasi akun Lombakita",
      heading: "Verifikasi akun Lombakita",
      greeting: "Halo,",
      codeLead: "Kode verifikasi akun Lombakita Anda:",
      validityLine:
        "Kode ini berlaku 10 menit. Masukkan kode ini di halaman tempat Anda mendaftar atau masuk.",
      secrecyLine:
        "Jangan berikan kode ini kepada siapa pun, termasuk yang mengaku dari Lombakita atau institusi Anda.",
      notRequestedLine: "Jika Anda tidak meminta kode ini, abaikan email ini.",
    },
    {
      language: "en" as const,
      subject: "Lombakita account verification code",
      heading: "Lombakita account verification",
      greeting: "Hi,",
      codeLead: "Your Lombakita account verification code:",
      validityLine:
        "This code is valid for 10 minutes. Enter this code on the page where you are signing up or signing in.",
      secrecyLine:
        "Do not give this code to anyone, including someone who claims to be from Lombakita or your institution.",
      notRequestedLine: "If you did not request this code, ignore this email.",
    },
  ])("is worded in $language", async (words) => {
    await sendRegistrationVerificationEmail({
      email: EMAIL,
      code: CODE,
      language: words.language,
    });

    expectSent({
      subject: words.subject,
      text: [
        words.greeting,
        "",
        words.codeLead,
        CODE,
        "",
        words.validityLine,
        "",
        words.secrecyLine,
        "",
        words.notRequestedLine,
      ].join("\n"),
      html: codeHtml(words),
    });
  });
});

describe("the organization email code email", () => {
  it.each([
    {
      language: "id" as const,
      subject: "Kode konfirmasi email organisasi Lombakita",
      heading: "Konfirmasi email organisasi Lombakita",
      greeting: "Halo,",
      codeLead: "Kode konfirmasi email organisasi Anda di Lombakita:",
      validityLine: "Kode ini berlaku 10 menit.",
      secrecyLine:
        "Jangan berikan kode ini kepada siapa pun, termasuk yang mengaku dari Lombakita.",
      notRequestedLine: "Jika Anda tidak meminta kode ini, abaikan email ini.",
    },
    {
      language: "en" as const,
      subject: "Lombakita organization email confirmation code",
      heading: "Lombakita organization email confirmation",
      greeting: "Hi,",
      codeLead: "Your organization email confirmation code on Lombakita:",
      validityLine: "This code is valid for 10 minutes.",
      secrecyLine:
        "Do not give this code to anyone, including someone who claims to be from Lombakita.",
      notRequestedLine: "If you did not request this code, ignore this email.",
    },
  ])("is worded in $language", async (words) => {
    await sendOrganizationEmailCode({
      userId: "user-1",
      email: EMAIL,
      domain: "example.test",
      code: CODE,
      language: words.language,
    });

    expectSent({
      subject: words.subject,
      text: [
        words.greeting,
        "",
        words.codeLead,
        CODE,
        "",
        words.validityLine,
        "",
        words.secrecyLine,
        "",
        words.notRequestedLine,
      ].join("\n"),
      html: codeHtml(words),
    });
  });
});

describe("the password reset email", () => {
  const url = `https://lombakita.test/auth/reset-password?token=${TOKEN}`;

  it.each([
    {
      language: "id" as const,
      subject: "Atur ulang password Lombakita",
      greeting: "Halo",
      requestLine: "Kami menerima permintaan untuk mengatur ulang password akun Lombakita Anda.",
      linkLead: "Klik tautan berikut untuk membuat password baru:",
      validityLine:
        "Tautan ini berlaku selama 30 menit dan hanya bisa dipakai satu kali. Jika Anda tidak memintanya, abaikan email ini. Password Anda tidak berubah.",
      button: "Atur Ulang Password",
      otherLinkLead: "Atau gunakan tautan ini:",
    },
    {
      language: "en" as const,
      subject: "Reset your Lombakita password",
      greeting: "Hi",
      requestLine: "We received a request to reset the password of your Lombakita account.",
      linkLead: "Click the following link to create a new password:",
      validityLine:
        "This link is valid for 30 minutes and can be used only once. If you did not request this, ignore this email. Your password has not changed.",
      button: "Reset password",
      otherLinkLead: "Or use this link:",
    },
  ])("is worded in $language", async (words) => {
    await sendPasswordResetEmail({
      email: EMAIL,
      name: NAME,
      rawToken: TOKEN,
      language: words.language,
    });

    expectSent({
      subject: words.subject,
      text: [
        `${words.greeting} ${NAME},`,
        "",
        words.requestLine,
        words.linkLead,
        url,
        "",
        words.validityLine,
      ].join("\n"),
      html: passwordHtml({
        language: words.language,
        heading: words.subject,
        greeting: `${words.greeting} ${NAME_HTML},`,
        paragraphs: [`${words.requestLine} ${words.linkLead}`],
        button: words.button,
        url,
        otherLinkLead: words.otherLinkLead,
        footer: words.validityLine,
      }),
    });
  });
});

describe("the Google notice email", () => {
  const url = "https://lombakita.test/auth/login";

  it.each([
    {
      language: "id" as const,
      subject: "Akun Lombakita Anda masuk dengan Google",
      greeting: "Halo",
      explanation:
        "Kami menerima permintaan atur ulang password untuk akun Lombakita ini, tetapi akun ini masuk dengan Google dan tidak memiliki password.",
      signInLine: "Untuk masuk, buka halaman masuk lalu pilih 'Lanjut dengan Google':",
      signInLineHtml: "Untuk masuk, buka halaman masuk lalu pilih &#39;Lanjut dengan Google&#39;:",
      button: "Buka Halaman Masuk",
      notRequestedLine: "Jika Anda tidak memintanya, abaikan email ini.",
    },
    {
      language: "en" as const,
      subject: "Your Lombakita account signs in with Google",
      greeting: "Hi",
      explanation:
        "We received a password reset request for this Lombakita account, but this account signs in with Google and has no password.",
      signInLine: "To sign in, open the sign-in page, then choose 'Continue with Google':",
      signInLineHtml:
        "To sign in, open the sign-in page, then choose &#39;Continue with Google&#39;:",
      button: "Open the sign-in page",
      notRequestedLine: "If you did not request this, ignore this email.",
    },
  ])("is worded in $language", async (words) => {
    await sendPasswordResetGoogleNoticeEmail({
      email: EMAIL,
      name: NAME,
      language: words.language,
    });

    expectSent({
      subject: words.subject,
      text: [
        `${words.greeting} ${NAME},`,
        "",
        words.explanation,
        words.signInLine,
        url,
        "",
        words.notRequestedLine,
      ].join("\n"),
      html: passwordHtml({
        language: words.language,
        heading: words.subject,
        greeting: `${words.greeting} ${NAME_HTML},`,
        paragraphs: [`${words.explanation} ${words.signInLineHtml}`],
        button: words.button,
        url,
        otherLinkLead: null,
        footer: words.notRequestedLine,
      }),
    });
  });
});

describe("the password changed email", () => {
  const url = "https://lombakita.test/auth/forgot-password";

  it.each([
    {
      language: "id" as const,
      subject: "Password Lombakita Anda berubah",
      greeting: "Halo",
      changedLine:
        "Password akun Lombakita Anda baru saja diubah. Semua perangkat yang sedang masuk telah dikeluarkan.",
      notYouLine: `Jika ini bukan Anda, atur ulang password sekarang lewat ${url} atau hubungi ${COMPANY.supportEmail}.`,
      button: "Atur Ulang Password",
    },
    {
      language: "en" as const,
      subject: "Your Lombakita password changed",
      greeting: "Hi",
      changedLine:
        "The password of your Lombakita account was just changed. All signed-in devices have been signed out.",
      notYouLine: `If this was not you, reset your password now at ${url} or contact ${COMPANY.supportEmail}.`,
      button: "Reset password",
    },
  ])("is worded in $language", async (words) => {
    await sendPasswordChangedEmail({ email: EMAIL, name: NAME, language: words.language });

    expectSent({
      subject: words.subject,
      text: [`${words.greeting} ${NAME},`, "", words.changedLine, words.notYouLine].join("\n"),
      html: passwordHtml({
        language: words.language,
        heading: words.subject,
        greeting: `${words.greeting} ${NAME_HTML},`,
        paragraphs: [words.changedLine, words.notYouLine],
        button: words.button,
        url,
        otherLinkLead: null,
        footer: null,
      }),
    });
  });
});
