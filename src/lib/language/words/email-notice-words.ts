import type { WordsByLanguage } from "../words";

// The two pages that only tell the person something about a verification email.
type EmailNoticeWords = {
  afterSignUp: {
    heading: string;
    explanation: string;
  };
  oldVerificationLink: {
    heading: string;
    explanation: string;
    signInButton: string;
  };
};

export const EMAIL_NOTICE_WORDS: WordsByLanguage<EmailNoticeWords> = {
  id: {
    afterSignUp: {
      heading: "Periksa email Anda",
      explanation:
        "Jika Anda baru mendaftar, kami telah mengirim email verifikasi akun. Periksa juga folder spam bila pesan belum terlihat.",
    },
    oldVerificationLink: {
      heading: "Tautan ini sudah tidak dipakai",
      explanation:
        "Lombakita sekarang memverifikasi email dengan kode. Masuk dengan email dan password Anda, lalu minta kode verifikasi.",
      signInButton: "Ke halaman masuk",
    },
  },
  en: {
    afterSignUp: {
      heading: "Check your email",
      explanation:
        "If you have just signed up, we have sent an email to verify your account. Check your spam folder too if you do not see it yet.",
    },
    oldVerificationLink: {
      heading: "This link is no longer used",
      explanation:
        "Lombakita now verifies emails with a code. Sign in with your email and password, then request a verification code.",
      signInButton: "Go to the sign-in page",
    },
  },
};
