import {
  CODE_CHECK_UNAVAILABLE_MESSAGE,
  CODE_EXPIRED_MESSAGE,
  CODE_LOCKED_MESSAGE,
  codeInvalidMessage,
  DAILY_LIMIT_MESSAGE,
  DOMAIN_TRY_LIMIT_MESSAGE,
  EMAIL_TAKEN_MESSAGE,
  FREE_DOMAIN_MESSAGE,
  INVALID_EMAIL_MESSAGE,
  NO_CODE_MESSAGE,
  resendTooSoonMessage,
} from "@/lib/host-trust/organization-email-messages";
import type { WordsByLanguage } from "../words";
import { COMPETITION_REFUSAL_WORDS } from "./competition-refusal-words";

type OrganizationEmailRefusalCode =
  | "organization_email_invalid"
  | "organization_email_free_domain"
  | "organization_email_daily_limit"
  | "organization_email_code_expired"
  | "organization_email_code_locked"
  | "organization_email_no_code"
  | "organization_email_taken";

type OrganizationEmailWords = {
  sendFailed: string;
  confirmFailed: string;
  sendCodeButton: string;
  resendWaitButton: (secondsUntilResend: number) => string;
  resendCodeButton: string;
  confirmedNotice: (email: string) => string;
  fieldLabel: string;
  placeholder: string;
  help: string;
  trustGuideLinkName: string;
  codeLabel: string;
  confirmCodeButton: string;
  codeSentHelp: (email: string) => string;
  requestNotSent: string;
  refusals: Record<OrganizationEmailRefusalCode, string>;
  resendTooSoon: (secondsToWait: number) => string;
  codeInvalid: (attemptsLeft: number) => string;
  // The two other causes of organization_email_code_locked.
  domainTryLimit: string;
  codeCheckUnavailable: string;
};

export const ORGANIZATION_EMAIL_WORDS: WordsByLanguage<OrganizationEmailWords> = {
  id: {
    sendFailed: "Kode belum dapat dikirim. Coba lagi beberapa saat.",
    confirmFailed: "Kode belum dapat dicocokkan. Coba lagi beberapa saat.",
    sendCodeButton: "Kirim kode",
    resendWaitButton: (secondsUntilResend) => `Kirim ulang dalam ${secondsUntilResend} detik`,
    resendCodeButton: "Kirim ulang kode",
    confirmedNotice: (email) => `Email organisasi ${email} sudah terkonfirmasi.`,
    fieldLabel: "Email organisasi",
    placeholder: "nama@kampus.ac.id",
    help: "Pakai email berdomain organisasi Anda, misalnya nama@kampus.ac.id. Begitu kodenya cocok, lomba Anda langsung tayang tanpa pemeriksaan staf.",
    trustGuideLinkName: "Pelajari status tepercaya",
    codeLabel: "Kode 6 angka",
    confirmCodeButton: "Cocokkan",
    codeSentHelp: (email) => `Kode dikirim ke ${email} dan berlaku 10 menit.`,
    requestNotSent: COMPETITION_REFUSAL_WORDS.id.requestNotSent,
    refusals: {
      organization_email_invalid: INVALID_EMAIL_MESSAGE,
      organization_email_free_domain: FREE_DOMAIN_MESSAGE,
      organization_email_daily_limit: DAILY_LIMIT_MESSAGE,
      organization_email_code_expired: CODE_EXPIRED_MESSAGE,
      organization_email_code_locked: CODE_LOCKED_MESSAGE,
      organization_email_no_code: NO_CODE_MESSAGE,
      organization_email_taken: EMAIL_TAKEN_MESSAGE,
    },
    resendTooSoon: resendTooSoonMessage,
    codeInvalid: codeInvalidMessage,
    domainTryLimit: DOMAIN_TRY_LIMIT_MESSAGE,
    codeCheckUnavailable: CODE_CHECK_UNAVAILABLE_MESSAGE,
  },
  en: {
    sendFailed: "The code cannot be sent right now. Try again in a moment.",
    confirmFailed: "The code cannot be checked right now. Try again in a moment.",
    sendCodeButton: "Send code",
    resendWaitButton: (secondsUntilResend) =>
      secondsUntilResend === 1 ? "Resend in 1 second" : `Resend in ${secondsUntilResend} seconds`,
    resendCodeButton: "Resend code",
    confirmedNotice: (email) => `The organization email ${email} is confirmed.`,
    fieldLabel: "Organization email",
    placeholder: "name@campus.ac.id",
    help: "Use an email with your organization's domain, for example name@campus.ac.id. Once the code matches, your competitions go live right away without a staff check.",
    trustGuideLinkName: "Learn about trusted status",
    codeLabel: "6-digit code",
    confirmCodeButton: "Confirm",
    codeSentHelp: (email) => `The code was sent to ${email} and is valid for 10 minutes.`,
    requestNotSent: COMPETITION_REFUSAL_WORDS.en.requestNotSent,
    refusals: {
      organization_email_invalid: "The email address is not correct yet. Check the spelling again.",
      organization_email_free_domain:
        "Use an email with your organization's domain, not a personal email such as Gmail or a temporary email.",
      organization_email_daily_limit:
        "Today's limit for sending codes has been reached. Try again tomorrow.",
      organization_email_code_expired: "The code has expired. Request a new code.",
      organization_email_code_locked: "The code was wrong 5 times. Request a new code.",
      organization_email_no_code: "There is no active code yet. Request a code first.",
      organization_email_taken:
        "This email is already used by another account. One organization email is for one account only.",
    },
    resendTooSoon: (secondsToWait) =>
      secondsToWait === 1
        ? "Wait 1 second before you request a new code."
        : `Wait ${secondsToWait} seconds before you request a new code.`,
    codeInvalid: (attemptsLeft) => `The code does not match. Attempts left: ${attemptsLeft}.`,
    domainTryLimit: "Too many code attempts for this email domain today. Try again tomorrow.",
    codeCheckUnavailable:
      "The code cannot be checked right now. Wait a few minutes before you try again, or request a new code.",
  },
};
