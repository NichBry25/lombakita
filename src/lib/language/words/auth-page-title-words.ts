import type { WordsByLanguage } from "../words";

// The browser tab titles of the sign-in pages.
type AuthPageTitleWords = {
  signIn: string;
  forgotPassword: string;
  resetPassword: string;
  emailVerification: string;
  roleVerification: string;
  twoStepEnrolment: string;
  twoStepChallenge: string;
  changePassword: string;
};

export const AUTH_PAGE_TITLE_WORDS: WordsByLanguage<AuthPageTitleWords> = {
  id: {
    signIn: "Masuk · Lombakita",
    forgotPassword: "Atur ulang password · Lombakita",
    resetPassword: "Password baru · Lombakita",
    emailVerification: "Verifikasi email · Lombakita",
    roleVerification: "Verifikasi peran · Lombakita",
    twoStepEnrolment: "Aktifkan verifikasi dua langkah · Lombakita",
    twoStepChallenge: "Kode verifikasi · Lombakita",
    changePassword: "Ubah password · Lombakita",
  },
  en: {
    signIn: "Sign in · Lombakita",
    forgotPassword: "Reset password · Lombakita",
    resetPassword: "New password · Lombakita",
    emailVerification: "Email verification · Lombakita",
    roleVerification: "Role verification · Lombakita",
    twoStepEnrolment: "Turn on two-step verification · Lombakita",
    twoStepChallenge: "Verification code · Lombakita",
    changePassword: "Change password · Lombakita",
  },
};
