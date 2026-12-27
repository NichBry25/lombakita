// @vitest-environment node

import { describe, expect, it } from "vitest";
import { HOST_CHECK_PENDING_LOCK_MESSAGE } from "@/lib/competitions/host-check-copy";
import { NETWORK_ERROR_MESSAGE, RATE_LIMITED_MESSAGE } from "@/lib/errors/error-copy";
import { SESSION_MISMATCH_MESSAGE } from "@/lib/session/session-fetch";
import { COMPETITION_REFUSAL_WORDS } from "./competition-refusal-words";
import { SHARED_REFUSAL_WORDS } from "./shared-refusal-words";

const words = SHARED_REFUSAL_WORDS.id;

describe("the Indonesian side", () => {
  it.each([
    [
      "a changed session",
      words.refusals.session_user_mismatch,
      "Sesi telah berubah ke akun lain. Muat ulang halaman dan coba lagi.",
    ],
    [
      "an ended session",
      words.refusals.unauthenticated,
      "Sesi Anda sudah berakhir. Masuk kembali lalu coba lagi.",
    ],
    [
      "a suspended account",
      words.refusals.account_suspended,
      "Akun Anda sedang ditangguhkan oleh tim Lombakita.",
    ],
    [
      "an account that cannot be checked",
      words.refusals.account_state_unavailable,
      "Status akun Anda belum bisa diperiksa. Coba lagi beberapa saat.",
    ],
    ["no access", words.refusals.forbidden, "Anda tidak punya akses untuk tindakan ini."],
    [
      "the two-step setup",
      words.refusals.mfa_enrolment_required,
      "Aktifkan verifikasi dua langkah terlebih dahulu untuk melanjutkan.",
    ],
    [
      "the two-step check",
      words.refusals.mfa_challenge_required,
      "Selesaikan verifikasi dua langkah terlebih dahulu untuk melanjutkan.",
    ],
    [
      "too many requests",
      words.refusals.rate_limited,
      "Terlalu banyak permintaan. Coba lagi dalam beberapa menit.",
    ],
    [
      "the locked draft",
      words.refusals.competition_host_check_pending,
      "Draf terkunci selama pemeriksaan berjalan, tarik permintaan pemeriksaan untuk mengubahnya.",
    ],
    [
      "a competition run elsewhere",
      words.refusals.competition_not_hosted,
      "Lomba ini dikelola di luar Lombakita. Pendaftaran dan pembayaran dilakukan lewat tautan penyelenggara.",
    ],
    ["a listed link", words.refusals.repost_link_exists, "Lomba ini sudah ada di Lombakita."],
    ["a claimed repost", words.refusals.repost_claimed, "Repost ini sudah diklaim penyelenggara."],
    [
      "a closed registration",
      words.refusals.repost_registration_closed,
      "Pendaftaran lomba ini sudah ditutup.",
    ],
    ["the image limit", words.refusals.repost_image_limit, "Maksimal 10 gambar per lomba."],
    [
      "an incomplete competition",
      words.refusals.repost_incomplete,
      "Data lomba belum lengkap. Periksa setiap bagian.",
    ],
    [
      "a request not sent",
      words.requestNotSent,
      "Gagal mengirim permintaan karena gangguan koneksi.",
    ],
    [
      "the constant of too many requests",
      RATE_LIMITED_MESSAGE,
      "Terlalu banyak permintaan. Coba lagi dalam beberapa menit.",
    ],
    [
      "the constant of a request not sent",
      NETWORK_ERROR_MESSAGE,
      "Gagal mengirim permintaan karena gangguan koneksi.",
    ],
    [
      "the constant of a changed session",
      SESSION_MISMATCH_MESSAGE,
      "Sesi telah berubah ke akun lain. Muat ulang halaman dan coba lagi.",
    ],
    [
      "the constant of the locked draft",
      HOST_CHECK_PENDING_LOCK_MESSAGE,
      "Draf terkunci selama pemeriksaan berjalan, tarik permintaan pemeriksaan untuk mengubahnya.",
    ],
    [
      "too many requests on a competition form",
      COMPETITION_REFUSAL_WORDS.id.rate_limited,
      "Terlalu banyak permintaan. Coba lagi dalam beberapa menit.",
    ],
  ])("keeps %s", (_name, actual, expected) => {
    expect(actual).toBe(expected);
  });
});
