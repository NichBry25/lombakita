import type { WordsByLanguage } from "../words";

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
  },
};
