import { describe, expect, it } from "vitest";
import { COMPETITION_FREEZE_REFUSAL_COPY } from "@/lib/competitions/competition-freeze-copy";
import { INSTITUTION_SUSPENDED_REGISTRATION_MESSAGE } from "@/lib/errors/error-copy";
import { SESSION_MISMATCH_MESSAGE } from "@/lib/session/session-fetch";
import { COMPETITION_REFUSAL_WORDS } from "./competition-refusal-words";
import { REGISTRATION_PAGE_WORDS } from "./registration-page-words";

const page = REGISTRATION_PAGE_WORDS.id;
const refusals = COMPETITION_REFUSAL_WORDS.id;

describe("the Indonesian side", () => {
  it.each([
    ["the title of the choice", page.chooseBranchTitle, "Pilih cabang lomba"],
    [
      "the notice of an account that is not a candidate",
      page.notCandidateAccount,
      "Akun Anda bukan akun kandidat. Masuk dengan akun kandidat untuk mendaftar ke lomba ini.",
    ],
    [
      "the notice of a removal",
      page.removedByOrganizer("Karya bukan buatan sendiri"),
      "Anda dihapus dari lomba ini oleh penyelenggara. Alasan: Karya bukan buatan sendiri",
    ],
    [
      "the warning about a fee that cannot be paid",
      page.paymentUnavailable,
      "Lomba ini berbayar, tetapi penyelenggaranya belum dapat menerima pembayaran. Anda belum dapat mendaftar sekarang. Hubungi penyelenggara atau periksa kembali nanti.",
    ],
    [
      "what the organizer of a free competition receives",
      page.organizerReceivesFree,
      "Jika Anda mendaftar, penyelenggara menerima nama, username, dan email Anda, serta karya dan berkas yang Anda kirim.",
    ],
    [
      "what the organizer of a paid competition receives",
      page.organizerReceivesPaid,
      "Jika Anda mendaftar, penyelenggara menerima nama lengkap, username, dan email Anda, serta karya dan berkas yang Anda kirim.",
    ],
    ["the name of a branch button", page.chooseBranchName("Biologi"), "Pilih cabang Biologi"],
    [
      "the line of a branch without a close date",
      page.closeDateNotStated,
      "Pendaftaran ditutup Tidak disebut",
    ],
    [
      "the sentence of the cancel pop-up",
      page.cancelDialogSummary("Lomba Uji"),
      "Pendaftaran Anda di Lomba Uji akan dibatalkan.",
    ],
    ["the button that closes the pop-up", page.keepRegistration, "Batal"],
    ["the message after a cancel", page.canceledMessage, "Pendaftaran dibatalkan."],
    [
      "the refusal of a competition under review",
      refusals.competition_frozen,
      COMPETITION_FREEZE_REFUSAL_COPY.competition_frozen,
    ],
    [
      "the refusal of a paused registration",
      refusals.competition_registration_paused,
      COMPETITION_FREEZE_REFUSAL_COPY.competition_registration_paused,
    ],
    [
      "the refusal of a deactivated organizer",
      refusals.institution_suspended,
      INSTITUTION_SUSPENDED_REGISTRATION_MESSAGE,
    ],
    ["the refusal of a changed session", refusals.session_user_mismatch, SESSION_MISMATCH_MESSAGE],
    ["the general refusal", refusals.somethingWentWrong, "Terjadi kesalahan. Coba lagi."],
    [
      "the refusal of a failed request",
      refusals.networkWentWrong,
      "Terjadi kesalahan jaringan. Coba lagi.",
    ],
  ])("keeps %s", (_name, actualText, expectedText) => {
    expect(actualText).toBe(expectedText);
  });
});

describe("the refusals that both registration cards show", () => {
  it.each([
    [
      "a changed fee",
      "registration_fee_changed",
      "Biaya pendaftaran berubah. Muat ulang halaman untuk melihat biaya terbaru.",
      "The registration fee has changed. Reload the page to see the current fee.",
    ],
    [
      "too many requests",
      "rate_limited",
      "Terlalu banyak permintaan. Coba lagi dalam beberapa menit.",
      "Too many requests. Try again in a few minutes.",
    ],
  ] as const)("words %s", (_case, code, indonesian, english) => {
    expect(COMPETITION_REFUSAL_WORDS.id[code]).toBe(indonesian);
    expect(COMPETITION_REFUSAL_WORDS.en[code]).toBe(english);
  });
});
