import type { WordsByLanguage } from "../words";

type PasswordWords = {
  newPasswordLabel: string;
  repeatNewPasswordLabel: string;
  passwordsDiffer: string;
  somethingWentWrong: string;

  resetPasswordHeading: string;
  resetPasswordIntro: string;
  sendResetLinkButton: string;
  tooManyResetRequests: string;
  checkEmailHeading: string;
  // The words around the link that shows the support address.
  resetLinkSentNotice: { beforeAddress: string; afterAddress: string };
  // The words around the element that shows the seconds.
  resendWait: (seconds: number) => { beforeSeconds: string; afterSeconds: string };
  resendButton: string;

  invalidResetLinkHeading: string;
  incompleteResetLinkNotice: string;
  expiredResetLinkHeading: string;
  requestNewLinkButton: string;
  newPasswordHeading: string;
  saveNewPasswordButton: string;
  savingMessage: string;

  googleAccountHeading: string;
  noPasswordNotice: (googleButtonName: string) => string;

  changePassword: string;
  currentPasswordLabel: string;
  wrongCurrentPassword: string;
  lockedOut: string;
  lockedOutForMinutes: (minutes: number) => string;
  serviceUnavailable: string;
  signingOutMessage: string;
  refusals: Record<"password_not_set", string>;
};

export const PASSWORD_WORDS: WordsByLanguage<PasswordWords> = {
  id: {
    newPasswordLabel: "Password baru",
    repeatNewPasswordLabel: "Ulangi password baru",
    passwordsDiffer: "Password dan konfirmasi tidak sama.",
    somethingWentWrong: "Terjadi kesalahan. Coba lagi beberapa saat.",

    resetPasswordHeading: "Atur ulang password",
    resetPasswordIntro: "Kami kirim tautan untuk membuat password baru ke email Anda.",
    sendResetLinkButton: "Kirim tautan atur ulang",
    tooManyResetRequests: "Terlalu banyak percobaan. Coba lagi beberapa saat.",
    checkEmailHeading: "Cek email Anda",
    resetLinkSentNotice: {
      beforeAddress:
        "Jika email itu terdaftar, kami sudah mengirim tautan untuk mengatur ulang password. Tautan berlaku 30 menit. Belum ada email dalam beberapa menit? Periksa folder spam, lalu minta lagi setelah 60 detik atau hubungi ",
      afterAddress: ".",
    },
    resendWait: () => ({ beforeSeconds: "Kirim ulang dalam ", afterSeconds: " detik" }),
    resendButton: "Kirim ulang",

    invalidResetLinkHeading: "Tautan atur ulang tidak valid",
    incompleteResetLinkNotice: "Tautan tidak lengkap. Minta tautan baru.",
    expiredResetLinkHeading: "Tautan atur ulang tidak valid atau sudah kedaluwarsa",
    requestNewLinkButton: "Minta tautan baru",
    newPasswordHeading: "Buat password baru",
    saveNewPasswordButton: "Simpan password baru",
    savingMessage: "Menyimpan…",

    googleAccountHeading: "Akun Anda masuk dengan Google",
    noPasswordNotice: (googleButtonName) =>
      `Akun ini tidak memiliki password, jadi tidak ada yang bisa diubah. Masuk lewat tombol '${googleButtonName}'.`,

    changePassword: "Ubah password",
    currentPasswordLabel: "Password saat ini",
    wrongCurrentPassword: "Password saat ini salah.",
    lockedOut: "Terlalu banyak password saat ini yang salah. Coba lagi nanti.",
    lockedOutForMinutes: (minutes) =>
      `Terlalu banyak password saat ini yang salah. Coba lagi dalam ${minutes} menit.`,
    serviceUnavailable: "Layanan sementara tidak tersedia. Coba lagi beberapa saat.",
    signingOutMessage: "Mengeluarkan semua perangkat…",
    refusals: {
      password_not_set: "Akun ini masuk dengan Google dan tidak memiliki password.",
    },
  },
  en: {
    newPasswordLabel: "New password",
    repeatNewPasswordLabel: "Repeat new password",
    passwordsDiffer: "The password and its confirmation do not match.",
    somethingWentWrong: "Something went wrong. Try again in a moment.",

    resetPasswordHeading: "Reset password",
    resetPasswordIntro: "We will send a link to create a new password to your email.",
    sendResetLinkButton: "Send reset link",
    tooManyResetRequests: "Too many attempts. Try again later.",
    checkEmailHeading: "Check your email",
    resetLinkSentNotice: {
      beforeAddress:
        "If that email is registered, we have sent a link to reset the password. The link is valid for 30 minutes. No email after a few minutes? Check your spam folder, then request the link again after 60 seconds or contact ",
      afterAddress: ".",
    },
    resendWait: (seconds) => ({
      beforeSeconds: "Resend in ",
      afterSeconds: seconds === 1 ? " second" : " seconds",
    }),
    resendButton: "Resend",

    invalidResetLinkHeading: "The reset link is not valid",
    incompleteResetLinkNotice: "The link is incomplete. Request a new link.",
    expiredResetLinkHeading: "The reset link is not valid or has expired",
    requestNewLinkButton: "Request a new link",
    newPasswordHeading: "Create a new password",
    saveNewPasswordButton: "Save new password",
    savingMessage: "Saving…",

    googleAccountHeading: "Your account signs in with Google",
    noPasswordNotice: (googleButtonName) =>
      `This account has no password, so there is nothing to change. Sign in with the '${googleButtonName}' button.`,

    changePassword: "Change password",
    currentPasswordLabel: "Current password",
    wrongCurrentPassword: "The current password is wrong.",
    lockedOut: "You entered the wrong current password too many times. Try again later.",
    lockedOutForMinutes: (minutes) =>
      `You entered the wrong current password too many times. Try again in ${minutes} ${minutes === 1 ? "minute" : "minutes"}.`,
    serviceUnavailable: "The service is temporarily unavailable. Try again in a moment.",
    signingOutMessage: "Signing out of all devices…",
    refusals: {
      password_not_set: "This account signs in with Google and has no password.",
    },
  },
};
