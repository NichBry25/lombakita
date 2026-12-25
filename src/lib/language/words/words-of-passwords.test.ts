import { describe, expect, it } from "vitest";
import { PASSWORD_WORDS } from "./password-words";
import { SIGN_IN_WORDS } from "./sign-in-words";

const passwords = PASSWORD_WORDS.id;
const signIn = SIGN_IN_WORDS.id;
const resendWait = passwords.resendWait(42);

describe("the Indonesian side", () => {
  it.each([
    ["the new password label", passwords.newPasswordLabel, "Password baru"],
    ["the repeated password label", passwords.repeatNewPasswordLabel, "Ulangi password baru"],
    [
      "the two passwords that differ",
      passwords.passwordsDiffer,
      "Password dan konfirmasi tidak sama.",
    ],
    [
      "the generic failure",
      passwords.somethingWentWrong,
      "Terjadi kesalahan. Coba lagi beberapa saat.",
    ],
    [
      "the sent link notice",
      `${passwords.resetLinkSentNotice.beforeAddress}dukungan@example.test${passwords.resetLinkSentNotice.afterAddress}`,
      "Jika email itu terdaftar, kami sudah mengirim tautan untuk mengatur ulang password. Tautan berlaku 30 menit. Belum ada email dalam beberapa menit? Periksa folder spam, lalu minta lagi setelah 60 detik atau hubungi dukungan@example.test.",
    ],
    [
      "the resend wait",
      `${resendWait.beforeSeconds}42${resendWait.afterSeconds}`,
      "Kirim ulang dalam 42 detik",
    ],
    ["the send button", passwords.sendResetLinkButton, "Kirim tautan atur ulang"],
    [
      "the expired link heading",
      passwords.expiredResetLinkHeading,
      "Tautan atur ulang tidak valid atau sudah kedaluwarsa",
    ],
    ["the saving message", passwords.savingMessage, "Menyimpan…"],
    ["the signing out message", passwords.signingOutMessage, "Mengeluarkan semua perangkat…"],
    [
      "the sentence that names the Google button",
      passwords.noPasswordNotice(signIn.googleButton),
      "Akun ini tidak memiliki password, jadi tidak ada yang bisa diubah. Masuk lewat tombol 'Lanjut dengan Google'.",
    ],
    ["the change password name", passwords.changePassword, "Ubah password"],
    ["the wrong current password", passwords.wrongCurrentPassword, "Password saat ini salah."],
    [
      "the lockout with a wait",
      passwords.lockedOutForMinutes(2),
      "Terlalu banyak password saat ini yang salah. Coba lagi dalam 2 menit.",
    ],
    [
      "the unavailable service",
      passwords.serviceUnavailable,
      "Layanan sementara tidak tersedia. Coba lagi beberapa saat.",
    ],
  ])("keeps %s", (_name, actualText, expectedText) => {
    expect(actualText).toBe(expectedText);
  });
});
