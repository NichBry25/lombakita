import { describe, expect, it } from "vitest";
import { ACCOUNT_EMAIL_WORDS } from "./account-email-words";
import { EMAIL_WORDS } from "./email-words";
import { INVITATION_EMAIL_WORDS } from "./invitation-email-words";

const { code, signUpCode, organizationEmailCode, password, passwordReset, googleNotice } =
  ACCOUNT_EMAIL_WORDS.id;
const { institution, team, claimButton, inboxButton, notExpectedLine } = INVITATION_EMAIL_WORDS.id;

describe("the Indonesian side", () => {
  it.each([
    ["the greeting of a code email", code.greeting, "Halo,"],
    ["the subject of the sign-up code", signUpCode.subject, "Kode verifikasi akun Lombakita"],
    [
      "the code lead of the organization email code",
      organizationEmailCode.codeLead,
      "Kode konfirmasi email organisasi Anda di Lombakita:",
    ],
    ["the greeting of a password email", password.greeting("Sari"), "Halo Sari,"],
    ["the name of an account with none", password.unnamedRecipient, "Pengguna Lombakita"],
    ["the reset button", password.resetButton, "Atur Ulang Password"],
    ["the subject of a reset", passwordReset.subject, "Atur ulang password Lombakita"],
    [
      "the lead of a reset link",
      passwordReset.newPasswordLinkLead,
      "Klik tautan berikut untuk membuat password baru:",
    ],
    [
      "the sign-in line of the Google notice",
      googleNotice.signInLine,
      "Untuk masuk, buka halaman masuk lalu pilih 'Lanjut dengan Google':",
    ],
    ["the button of the Google notice", googleNotice.signInButton, "Buka Halaman Masuk"],
    [
      "the subject of a changed password",
      ACCOUNT_EMAIL_WORDS.id.passwordChanged.subject,
      "Password Lombakita Anda berubah",
    ],
    ["the button of a claim", claimButton, "Daftar untuk menerima"],
    ["the button to the inbox", inboxButton, "Buka kotak masuk"],
    [
      "the line of no invitation",
      notExpectedLine,
      "Jika Anda tidak merasa diundang, abaikan email ini.",
    ],
    ["the role of an owner", institution.roleAfterAs.institution_owner, "Pemilik institusi"],
    [
      "the subject of an institution invitation",
      institution.subject("Kampus Uji"),
      "Undangan bergabung ke Kampus Uji di Lombakita",
    ],
    ["an inviter with no name", team.unnamedInviter, "Kapten tim"],
    [
      "the subject of a team invitation",
      team.subject("Elang", "Robot"),
      "Undangan tim: Elang untuk Robot",
    ],
    [
      "the last day of a team invitation",
      team.expiryLine("1 Januari 2027"),
      "Undangan ini berlaku hingga pendaftaran ditutup pada 1 Januari 2027 WIB.",
    ],
    ["the lead of another link", EMAIL_WORDS.id.otherLinkLead, "Atau gunakan tautan ini:"],
  ])("keeps %s", (_name, actual, expected) => {
    expect(actual).toBe(expected);
  });
});
