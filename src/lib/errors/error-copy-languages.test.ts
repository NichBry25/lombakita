import { describe, expect, it } from "vitest";
import { resolveSessionMismatchMessage } from "@/lib/session/session-fetch";
import { errorMessageFor } from "./error-copy";

const SHARED_CODES = [
  [
    "session_user_mismatch",
    "Sesi telah berubah ke akun lain. Muat ulang halaman dan coba lagi.",
    "The session has changed to another account. Reload the page and try again.",
  ],
  [
    "unauthenticated",
    "Sesi Anda sudah berakhir. Masuk kembali lalu coba lagi.",
    "Your session has ended. Sign in again, then try again.",
  ],
  [
    "account_suspended",
    "Akun Anda sedang ditangguhkan oleh tim Lombakita.",
    "Your account is suspended by Lombakita staff.",
  ],
  [
    "account_state_unavailable",
    "Status akun Anda belum bisa diperiksa. Coba lagi beberapa saat.",
    "The status of your account cannot be checked yet. Try again in a moment.",
  ],
  [
    "forbidden",
    "Anda tidak punya akses untuk tindakan ini.",
    "You do not have access to this action.",
  ],
  [
    "mfa_enrolment_required",
    "Aktifkan verifikasi dua langkah terlebih dahulu untuk melanjutkan.",
    "Turn on two-step verification first to continue.",
  ],
  [
    "mfa_challenge_required",
    "Selesaikan verifikasi dua langkah terlebih dahulu untuk melanjutkan.",
    "Complete two-step verification first to continue.",
  ],
  [
    "rate_limited",
    "Terlalu banyak permintaan. Coba lagi dalam beberapa menit.",
    "Too many requests. Try again in a few minutes.",
  ],
  [
    "competition_host_check_pending",
    "Draf terkunci selama pemeriksaan berjalan, tarik permintaan pemeriksaan untuk mengubahnya.",
    "The draft is locked while the check runs. Withdraw the check request to change it.",
  ],
  [
    "competition_not_hosted",
    "Lomba ini dikelola di luar Lombakita. Pendaftaran dan pembayaran dilakukan lewat tautan penyelenggara.",
    "This competition is run outside Lombakita. Registration and payment are done through the organizer's link.",
  ],
  [
    "repost_link_exists",
    "Lomba ini sudah ada di Lombakita.",
    "This competition is already on Lombakita.",
  ],
  [
    "repost_claimed",
    "Repost ini sudah diklaim penyelenggara.",
    "This repost has already been claimed by the organizer.",
  ],
  [
    "repost_registration_closed",
    "Pendaftaran lomba ini sudah ditutup.",
    "Registration for this competition has closed.",
  ],
  ["repost_image_limit", "Maksimal 10 gambar per lomba.", "Up to 10 images per competition."],
  [
    "repost_incomplete",
    "Data lomba belum lengkap. Periksa setiap bagian.",
    "The competition details are incomplete. Check every section.",
  ],
] as const;

const CASES = SHARED_CODES.flatMap(([code, indonesian, english]) => [
  { code, language: "id" as const, sentence: indonesian },
  { code, language: "en" as const, sentence: english },
]);

const FALLBACK = "Fallback.";

describe("every refusal in both languages", () => {
  it.each(CASES)("$code in $language", ({ code, language, sentence }) => {
    expect(errorMessageFor(code, {}, FALLBACK, language)).toBe(sentence);
  });

  it.each(CASES)(
    "$code in $language: the copy of the screen wins",
    ({ code, language, sentence }) => {
      const screenCopy = { [code]: `Screen: ${sentence}` };

      expect(errorMessageFor(code, screenCopy, FALLBACK, language)).toBe(`Screen: ${sentence}`);
    },
  );

  it.each(["id", "en"] as const)("a code without a sentence, in %s", (language) => {
    expect(errorMessageFor("code_without_a_sentence", {}, FALLBACK, language)).toBe(FALLBACK);
  });

  it.each([null, undefined, ""])("no code at all: %s", (code) => {
    expect(errorMessageFor(code, {}, FALLBACK, "en")).toBe(FALLBACK);
  });
});

describe("a changed session in both languages", () => {
  it.each([
    ["id", "Sesi telah berubah ke akun lain. Muat ulang halaman dan coba lagi."],
    ["en", "The session has changed to another account. Reload the page and try again."],
  ] as const)("is said in %s", (language, sentence) => {
    expect(resolveSessionMismatchMessage("session_user_mismatch", FALLBACK, language)).toBe(
      sentence,
    );
  });

  it.each(["id", "en"] as const)("leaves another code to the caller, in %s", (language) => {
    expect(resolveSessionMismatchMessage("forbidden", FALLBACK, language)).toBe(FALLBACK);
  });
});
