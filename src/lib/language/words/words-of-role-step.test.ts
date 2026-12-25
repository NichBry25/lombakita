import { describe, expect, it } from "vitest";
import { ORGANIZATION_EMAIL_WORDS } from "./organization-email-words";
import { ROLE_STEP_WORDS } from "./role-step-words";

const roleStep = ROLE_STEP_WORDS.id;
const organizationEmail = ORGANIZATION_EMAIL_WORDS.id;
const ADDRESS = "andi@example.test";

describe("the Indonesian side", () => {
  it.each([
    [
      "the Google sign-up heading",
      roleStep.googleSignUpHeading,
      "Selesaikan pendaftaran dengan Google",
    ],
    [
      "the signed-in notice",
      `${roleStep.googleSignedInNotice.beforeEmail}${ADDRESS}${roleStep.googleSignedInNotice.afterEmail}`,
      "Anda masuk sebagai andi@example.test. Akun baru dibuat setelah data Anda lengkap.",
    ],
    [
      "the expired Google session sentence",
      roleStep.googleSessionExpired,
      "Sesi Google sudah kedaluwarsa atau tidak valid. Silakan masuk dengan Google lagi.",
    ],
    [
      "the offline Google sign-up sentence",
      roleStep.googleSignUpFailedOffline,
      "Pendaftaran dengan Google gagal karena gangguan koneksi atau server. Coba lagi.",
    ],
    ["the candidate heading", roleStep.roleHeadings.candidate, "Daftar sebagai kandidat"],
    ["the organizer heading", roleStep.roleHeadings.recruiter, "Mulai menyelenggarakan lomba"],
    [
      "the unknown role sentence",
      `${roleStep.unknownRole.beforeParameter}?as=${roleStep.unknownRole.beforeChoices}?as=candidate${roleStep.unknownRole.betweenChoices}?as=recruiter.`,
      "Parameter ?as= tidak valid. Gunakan ?as=candidate atau ?as=recruiter.",
    ],
    [
      "the already verified role sentence",
      roleStep.roleAlreadyVerified,
      "Akun Anda sudah terverifikasi untuk peran ini.",
    ],
    [
      "the refused account sentence",
      roleStep.roleNotAllowed,
      "Akun ini tidak dapat menambah peran kandidat atau penyelenggara.",
    ],
    [
      "the trusted account notice",
      roleStep.trustedAccountNotice,
      "Akun Anda tepercaya. Lomba yang Anda terbitkan langsung tayang.",
    ],
    [
      "the staff check help with its closing space",
      roleStep.staffCheckHelp,
      "Pakai email dengan domain organisasi agar lomba Anda langsung tayang tanpa menunggu pemeriksaan staf. Jika tidak menggunakan email organisasi yang terkonfirmasi, lomba pertama Anda akan diperiksa staf terlebih dahulu sebelum tayang. ",
    ],
    ["the guide link name", roleStep.trustGuideLinkName, "cara kerja status tepercaya"],
    [
      "the failed send sentence",
      organizationEmail.sendFailed,
      "Kode belum dapat dikirim. Coba lagi beberapa saat.",
    ],
    ["the resend wait name", organizationEmail.resendWaitButton(42), "Kirim ulang dalam 42 detik"],
    [
      "the confirmed sentence with the address",
      organizationEmail.confirmedNotice(ADDRESS),
      "Email organisasi andi@example.test sudah terkonfirmasi.",
    ],
    [
      "the field help",
      organizationEmail.help,
      "Pakai email berdomain organisasi Anda, misalnya nama@kampus.ac.id. Begitu kodenya cocok, lomba Anda langsung tayang tanpa pemeriksaan staf.",
    ],
    ["the field placeholder", organizationEmail.placeholder, "nama@kampus.ac.id"],
    [
      "the sent code line",
      organizationEmail.codeSentHelp(ADDRESS),
      "Kode dikirim ke andi@example.test dan berlaku 10 menit.",
    ],
  ])("keeps %s", (_name, actualText, expectedText) => {
    expect(actualText).toBe(expectedText);
  });
});
