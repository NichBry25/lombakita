import { describe, expect, it } from "vitest";
import { ASSENT_WORDS } from "./assent-words";
import {
  CANDIDATE_ONBOARDING_WORDS,
  candidateFieldRefusalCopy,
} from "./candidate-onboarding-words";
import { SIGN_IN_WORDS } from "./sign-in-words";

const candidate = CANDIDATE_ONBOARDING_WORDS.id;
const signIn = SIGN_IN_WORDS.id;

describe("the Indonesian side", () => {
  it.each([
    [
      "the school student status",
      candidate.occupationNames.school_student,
      "Pelajar (SMA/SMK/sederajat)",
    ],
    ["the university student status", candidate.occupationNames.college_student, "Mahasiswa"],
    ["the new graduate status", candidate.occupationNames.new_graduate, "Lulusan baru"],
    ["the professional status", candidate.occupationNames.professional, "Profesional / bekerja"],
    ["the other status", candidate.occupationNames.other, "Lainnya"],
    [
      "the candidate intro",
      candidate.intro,
      "Lengkapi data kandidat Anda. Data ini bisa diubah nanti di dasbor Anda.",
    ],
    ["the phone placeholder", candidate.phoneNumberPlaceholder, "Contoh: 0812xxxxxxx"],
    ["the account setup message", candidate.accountSetupMessage, "Menyiapkan akun Anda…"],
    ["the entry heading", signIn.heading, "Masuk atau daftar"],
    ["the email method", signIn.emailMethodButton, "Lanjut dengan email & password"],
    ["the continue button", signIn.continueButton, "Lanjut"],
    ["the redirect message", signIn.redirecting, "Mengalihkan…"],
    [
      "the wrong password message with its two names",
      signIn.wrongPasswordWithGoogle("Ganti metode", "Lanjut dengan Google"),
      "Login gagal karena email atau password salah. Apakah Anda pernah masuk dengan Google? Jika ya, klik 'Ganti metode' lalu pilih 'Lanjut dengan Google'.",
    ],
    [
      "the lockout sentence",
      signIn.tooManyFailedSignIns,
      "Terlalu banyak percobaan login gagal. Tunggu beberapa menit sebelum mencoba lagi.",
    ],
    [
      "the sent code notice",
      `${signIn.codeSentNotice.beforeEmail}andi@example.test${signIn.codeSentNotice.afterEmail}`,
      "Kami sudah mengirim kode 6 digit ke andi@example.test. Masukkan kode tersebut untuk mengaktifkan akun Anda. Kode berlaku 10 menit.",
    ],
    [
      "the missing account notice",
      `${signIn.noAccountRepeatPassword.beforeEmail}andi@example.test${signIn.noAccountRepeatPassword.afterEmail}`,
      "Belum ada akun untuk andi@example.test. Ulangi password Anda untuk mendaftar.",
    ],
    [
      "the daily code limit",
      signIn.codeDailyLimit,
      "Terlalu banyak percobaan kode yang salah untuk email ini. Coba lagi dalam 24 jam.",
    ],
    [
      "the invalid session heading",
      signIn.invalidSignUpSessionHeading,
      "Sesi pendaftaran tidak valid",
    ],
    [
      "the words before the terms link",
      ASSENT_WORDS.id.beforeTermsLink,
      "Dengan mendaftar, Anda menyetujui ",
    ],
    [
      "the refund sentence",
      ASSENT_WORDS.id.refundTerms,
      "Biaya pendaftaran yang sudah dibayarkan tidak dapat dikembalikan atas permintaan Anda sendiri.",
    ],
  ])("keeps %s", (_name, actualText, expectedText) => {
    expect(actualText).toBe(expectedText);
  });

  it("keeps the field refusals", () => {
    expect(candidateFieldRefusalCopy("id")).toEqual({
      "candidate_profile_invalid_value.fullName": "Isi nama lengkap (minimal 2 karakter).",
      "candidate_profile_invalid_value.phoneNumber":
        "Isi nomor telepon yang valid (minimal 8 digit).",
      "candidate_profile_invalid_value.occupation": "Pilih status Anda saat ini.",
      "candidate_profile_invalid_value.dateOfBirth": "Isi tanggal lahir Anda.",
    });
  });

  it("keeps the unverified Google sentence", () => {
    expect(signIn.googleEmailUnverified).toBe(
      "Google belum memverifikasi email ini, sehingga akun tidak dapat dibuat dengan Google. Daftar dengan email dan password, lalu masukkan kode verifikasi yang kami kirim ke email Anda.",
    );
  });
});
