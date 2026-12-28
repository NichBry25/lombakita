import type { WordsByLanguage } from "../words";
import { SIGN_IN_WORDS } from "./sign-in-words";

type CodeEmailWords = {
  subject: string;
  heading: string;
  codeLead: string;
  validityLine: string;
  secrecyLine: string;
};

// The emails that carry a code and the emails about a password.
type AccountEmailWords = {
  code: {
    greeting: string;
    notRequestedLine: string;
  };
  signUpCode: CodeEmailWords;
  organizationEmailCode: CodeEmailWords;
  password: {
    greeting: (name: string) => string;
    unnamedRecipient: string;
    notRequestedLine: string;
    resetButton: string;
  };
  passwordReset: {
    subject: string;
    requestLine: string;
    newPasswordLinkLead: string;
    validityLine: string;
  };
  googleNotice: {
    subject: string;
    explanation: string;
    signInLine: string;
    signInButton: string;
  };
  passwordChanged: {
    subject: string;
    changedLine: string;
    notYouLine: (forgotPasswordUrl: string, supportEmail: string) => string;
  };
};

export const ACCOUNT_EMAIL_WORDS: WordsByLanguage<AccountEmailWords> = {
  id: {
    code: {
      greeting: "Halo,",
      notRequestedLine: "Jika Anda tidak meminta kode ini, abaikan email ini.",
    },
    signUpCode: {
      subject: "Kode verifikasi akun Lombakita",
      heading: "Verifikasi akun Lombakita",
      codeLead: "Kode verifikasi akun Lombakita Anda:",
      validityLine:
        "Kode ini berlaku 10 menit. Masukkan kode ini di halaman tempat Anda mendaftar atau masuk.",
      secrecyLine:
        "Jangan berikan kode ini kepada siapa pun, termasuk yang mengaku dari Lombakita atau institusi Anda.",
    },
    organizationEmailCode: {
      subject: "Kode konfirmasi email organisasi Lombakita",
      heading: "Konfirmasi email organisasi Lombakita",
      codeLead: "Kode konfirmasi email organisasi Anda di Lombakita:",
      validityLine: "Kode ini berlaku 10 menit.",
      secrecyLine:
        "Jangan berikan kode ini kepada siapa pun, termasuk yang mengaku dari Lombakita.",
    },
    password: {
      greeting: (name) => `Halo ${name},`,
      unnamedRecipient: "Pengguna Lombakita",
      notRequestedLine: "Jika Anda tidak memintanya, abaikan email ini.",
      resetButton: "Atur Ulang Password",
    },
    passwordReset: {
      subject: "Atur ulang password Lombakita",
      requestLine: "Kami menerima permintaan untuk mengatur ulang password akun Lombakita Anda.",
      newPasswordLinkLead: "Klik tautan berikut untuk membuat password baru:",
      validityLine:
        "Tautan ini berlaku selama 30 menit dan hanya bisa dipakai satu kali. Jika Anda tidak memintanya, abaikan email ini. Password Anda tidak berubah.",
    },
    googleNotice: {
      subject: "Akun Lombakita Anda masuk dengan Google",
      explanation:
        "Kami menerima permintaan atur ulang password untuk akun Lombakita ini, tetapi akun ini masuk dengan Google dan tidak memiliki password.",
      signInLine: `Untuk masuk, buka halaman masuk lalu pilih '${SIGN_IN_WORDS.id.googleButton}':`,
      signInButton: "Buka Halaman Masuk",
    },
    passwordChanged: {
      subject: "Password Lombakita Anda berubah",
      changedLine:
        "Password akun Lombakita Anda baru saja diubah. Semua perangkat yang sedang masuk telah dikeluarkan.",
      notYouLine: (forgotPasswordUrl, supportEmail) =>
        `Jika ini bukan Anda, atur ulang password sekarang lewat ${forgotPasswordUrl} atau hubungi ${supportEmail}.`,
    },
  },
  en: {
    code: {
      greeting: "Hi,",
      notRequestedLine: "If you did not request this code, ignore this email.",
    },
    signUpCode: {
      subject: "Lombakita account verification code",
      heading: "Lombakita account verification",
      codeLead: "Your Lombakita account verification code:",
      validityLine:
        "This code is valid for 10 minutes. Enter this code on the page where you are signing up or signing in.",
      secrecyLine:
        "Do not give this code to anyone, including someone who claims to be from Lombakita or your institution.",
    },
    organizationEmailCode: {
      subject: "Lombakita organization email confirmation code",
      heading: "Lombakita organization email confirmation",
      codeLead: "Your organization email confirmation code on Lombakita:",
      validityLine: "This code is valid for 10 minutes.",
      secrecyLine:
        "Do not give this code to anyone, including someone who claims to be from Lombakita.",
    },
    password: {
      greeting: (name) => `Hi ${name},`,
      unnamedRecipient: "Lombakita user",
      notRequestedLine: "If you did not request this, ignore this email.",
      resetButton: "Reset password",
    },
    passwordReset: {
      subject: "Reset your Lombakita password",
      requestLine: "We received a request to reset the password of your Lombakita account.",
      newPasswordLinkLead: "Click the following link to create a new password:",
      validityLine:
        "This link is valid for 30 minutes and can be used only once. If you did not request this, ignore this email. Your password has not changed.",
    },
    googleNotice: {
      subject: "Your Lombakita account signs in with Google",
      explanation:
        "We received a password reset request for this Lombakita account, but this account signs in with Google and has no password.",
      signInLine: `To sign in, open the sign-in page, then choose “${SIGN_IN_WORDS.en.googleButton}”:`,
      signInButton: "Open the sign-in page",
    },
    passwordChanged: {
      subject: "Your Lombakita password was changed",
      changedLine:
        "The password of your Lombakita account was just changed. All signed-in devices have been signed out.",
      notYouLine: (forgotPasswordUrl, supportEmail) =>
        `If this was not you, reset your password now at ${forgotPasswordUrl} or contact ${supportEmail}.`,
    },
  },
};
