import { HOST_CHECK_PENDING_LOCK_MESSAGE } from "@/lib/competitions/host-check-copy";
import type { WordsByLanguage } from "../words";

// The refusals that any route can send, keyed by code.
type SharedRefusalCode =
  | "session_user_mismatch"
  | "unauthenticated"
  | "account_suspended"
  | "account_state_unavailable"
  | "forbidden"
  | "mfa_enrolment_required"
  | "mfa_challenge_required"
  | "rate_limited"
  | "competition_host_check_pending"
  | "competition_not_hosted"
  | "repost_link_exists"
  | "repost_claimed"
  | "repost_registration_closed"
  | "repost_image_limit"
  | "repost_incomplete";

type SharedRefusalWords = {
  refusals: Record<SharedRefusalCode, string>;
  requestNotSent: string;
};

// error-copy.ts and session-fetch.ts read this file, so it must not import either of them.
export const SHARED_REFUSAL_WORDS: WordsByLanguage<SharedRefusalWords> = {
  id: {
    refusals: {
      session_user_mismatch: "Sesi telah berubah ke akun lain. Muat ulang halaman dan coba lagi.",
      unauthenticated: "Sesi Anda sudah berakhir. Masuk kembali lalu coba lagi.",
      account_suspended: "Akun Anda sedang ditangguhkan oleh tim Lombakita.",
      account_state_unavailable: "Status akun Anda belum bisa diperiksa. Coba lagi beberapa saat.",
      forbidden: "Anda tidak punya akses untuk tindakan ini.",
      mfa_enrolment_required: "Aktifkan verifikasi dua langkah terlebih dahulu untuk melanjutkan.",
      mfa_challenge_required:
        "Selesaikan verifikasi dua langkah terlebih dahulu untuk melanjutkan.",
      rate_limited: "Terlalu banyak permintaan. Coba lagi dalam beberapa menit.",
      competition_host_check_pending: HOST_CHECK_PENDING_LOCK_MESSAGE,
      competition_not_hosted:
        "Lomba ini dikelola di luar Lombakita. Pendaftaran dan pembayaran dilakukan lewat tautan penyelenggara.",
      repost_link_exists: "Lomba ini sudah ada di Lombakita.",
      repost_claimed: "Repost ini sudah diklaim penyelenggara.",
      repost_registration_closed: "Pendaftaran lomba ini sudah ditutup.",
      repost_image_limit: "Maksimal 10 gambar per lomba.",
      repost_incomplete: "Data lomba belum lengkap. Periksa setiap bagian.",
    },
    requestNotSent: "Gagal mengirim permintaan karena gangguan koneksi.",
  },
  en: {
    refusals: {
      session_user_mismatch:
        "The session has changed to another account. Reload the page and try again.",
      unauthenticated: "Your session has ended. Sign in again, then try again.",
      account_suspended: "Your account is suspended by Lombakita staff.",
      account_state_unavailable:
        "The status of your account cannot be checked yet. Try again in a moment.",
      forbidden: "You do not have access to this action.",
      mfa_enrolment_required: "Turn on two-step verification first to continue.",
      mfa_challenge_required: "Complete two-step verification first to continue.",
      rate_limited: "Too many requests. Try again in a few minutes.",
      competition_host_check_pending:
        "The draft is locked while the check runs. Withdraw the check request to change it.",
      competition_not_hosted:
        "This competition is run outside Lombakita. Registration and payment are done through the organizer's link.",
      repost_link_exists: "This competition is already on Lombakita.",
      repost_claimed: "This repost has already been claimed by the organizer.",
      repost_registration_closed: "Registration for this competition has closed.",
      repost_image_limit: "Up to 10 images per competition.",
      repost_incomplete: "The competition details are incomplete. Check every section.",
    },
    requestNotSent: "Could not send the request because of a connection problem.",
  },
};
