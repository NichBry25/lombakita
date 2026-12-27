import { CONTACT_REQUIRED_TO_SAVE_MESSAGE } from "@/lib/competitions/competition-contacts";
import type { WordsByLanguage } from "../words";
import { COMPETITION_EDITOR_WORDS } from "./competition-editor-words";

type RepostRefusalCode =
  | "forbidden"
  | "repost_not_found"
  | "repost_page_outdated"
  | "repost_storage_unavailable"
  | "repost_already_taken_down"
  | "repost_email_not_confirmed"
  | "host_trust_removed"
  | "competition_organizer_contact_missing"
  | "repost_guidebook_file_not_found"
  | "repost_reading_unavailable"
  | "repost_reading_rate_limited"
  | "repost_reading_nothing_to_read"
  | "repost_reading_refused"
  | "repost_reading_cut_short"
  | "repost_reading_failed"
  | "repost_reading_timeout"
  | "operator_actor_not_found"
  | "operator_actor_not_platform_ops"
  | "operator_actor_suspended";

type RepostRefusalWords = {
  refusals: Record<RepostRefusalCode, string>;
  // The codes that carry Retry-After, each with the sentence that opens its wait message.
  waitOpenings: Record<"rate_limited" | "repost_reading_rate_limited", string>;
  waitMinutes: (minutes: number) => string;
  waitHours: (hours: number) => string;
  waitMessage: (opening: string, wait: string) => string;
  requiredField: string;
  branchSourceNeeded: string;
  organizerNeeded: string;
  // What leads the list of missing fields. The server writes its sentence in Indonesian only.
  incompleteSentence: (serverSentence: string) => string;
  otherFields: (count: number) => string;
  fieldOfBranch: (branchNumber: number, label: string) => string;
};

const READING_TOO_OFTEN_ID = "Pembacaan postingan sudah terlalu sering.";
const READING_TOO_OFTEN_EN = "The automatic reading has been used too many times.";

export const REPOST_REFUSAL_WORDS: WordsByLanguage<RepostRefusalWords> = {
  id: {
    refusals: {
      forbidden: "Anda tidak punya akses untuk mengubah repost ini.",
      repost_not_found: "Repost tidak ditemukan.",
      repost_page_outdated: "Halaman ini sudah berubah. Muat ulang halaman lalu coba lagi.",
      repost_storage_unavailable: "Unggahan berkas sedang tidak tersedia. Coba lagi nanti.",
      repost_already_taken_down: "Repost ini sudah diturunkan.",
      repost_email_not_confirmed: "Konfirmasi email Anda dulu sebelum melanjutkan.",
      host_trust_removed: "Akun ini tidak bisa menambahkan lomba.",
      competition_organizer_contact_missing: CONTACT_REQUIRED_TO_SAVE_MESSAGE,
      repost_guidebook_file_not_found: "Berkas buku panduan tidak ditemukan pada repost ini.",
      repost_reading_unavailable:
        "Pembacaan postingan sedang tidak tersedia. Isi kolomnya secara manual.",
      repost_reading_rate_limited: `${READING_TOO_OFTEN_ID} Coba lagi nanti.`,
      repost_reading_nothing_to_read:
        "Tidak ada yang bisa dibaca. Tempel keterangan, unggah buku panduan, atau tambahkan gambar poster.",
      repost_reading_refused:
        "Isi postingan ini tidak bisa dibaca otomatis. Isi kolomnya secara manual.",
      repost_reading_cut_short:
        "Pembacaan berhenti sebelum selesai. Coba lagi atau isi kolomnya secara manual.",
      repost_reading_failed:
        "Pembacaan postingan gagal. Coba lagi atau isi kolomnya secara manual.",
      repost_reading_timeout:
        "Pembacaan postingan terlalu lama. Coba lagi atau isi kolomnya secara manual.",
      operator_actor_not_found: "Akun Anda tidak ditemukan. Masuk lagi untuk melanjutkan.",
      operator_actor_not_platform_ops:
        "Akun Anda tidak lagi memiliki peran yang diperlukan untuk tindakan ini.",
      operator_actor_suspended: "Akun Anda sedang ditangguhkan oleh tim Lombakita.",
    },
    waitOpenings: {
      rate_limited: "Terlalu banyak permintaan.",
      repost_reading_rate_limited: READING_TOO_OFTEN_ID,
    },
    waitMinutes: (minutes) => `${minutes} menit`,
    waitHours: (hours) => `${hours} jam`,
    waitMessage: (opening, wait) => `${opening} Coba lagi dalam ${wait}.`,
    requiredField: "Wajib diisi.",
    branchSourceNeeded: "Isi tautan pendaftaran atau buku panduan.",
    organizerNeeded: "Isi nama atau akun penyelenggara.",
    incompleteSentence: (serverSentence) => serverSentence,
    otherFields: (count) => `${count} isian lain`,
    fieldOfBranch: (branchNumber, label) => `Cabang ${branchNumber} · ${label}`,
  },
  en: {
    refusals: {
      forbidden: "You do not have access to change this repost.",
      repost_not_found: "Repost not found.",
      repost_page_outdated: "This page has changed. Reload the page, then try again.",
      repost_storage_unavailable: "File upload is not available right now. Try again later.",
      repost_already_taken_down: "This repost has already been taken down.",
      repost_email_not_confirmed: "Confirm your email first before you continue.",
      host_trust_removed: "This account cannot add competitions.",
      competition_organizer_contact_missing:
        COMPETITION_EDITOR_WORDS.en.saveRefusals.competition_organizer_contact_missing,
      repost_guidebook_file_not_found: "The guidebook file was not found on this repost.",
      repost_reading_unavailable:
        "Reading the post is not available right now. Fill in the fields manually.",
      repost_reading_rate_limited: `${READING_TOO_OFTEN_EN} Try again later.`,
      repost_reading_nothing_to_read:
        "There is nothing to read. Paste the caption, upload a guidebook or add a poster image.",
      repost_reading_refused:
        "The content of this post cannot be read automatically. Fill in the fields manually.",
      repost_reading_cut_short:
        "The reading stopped before it finished. Try again or fill in the fields manually.",
      repost_reading_failed: "Could not read the post. Try again or fill in the fields manually.",
      repost_reading_timeout:
        "Reading the post took too long. Try again or fill in the fields manually.",
      operator_actor_not_found: "Your account was not found. Sign in again to continue.",
      operator_actor_not_platform_ops:
        "Your account no longer has the role that this action needs.",
      operator_actor_suspended: "Your account is suspended by Lombakita staff.",
    },
    waitOpenings: {
      rate_limited: "Too many requests.",
      repost_reading_rate_limited: READING_TOO_OFTEN_EN,
    },
    waitMinutes: (minutes) => (minutes === 1 ? "1 minute" : `${minutes} minutes`),
    waitHours: (hours) => (hours === 1 ? "1 hour" : `${hours} hours`),
    waitMessage: (opening, wait) => `${opening} Try again in ${wait}.`,
    requiredField: "Required.",
    branchSourceNeeded: "Fill in a registration link or a guidebook.",
    organizerNeeded: "Fill in the organizer name or account.",
    incompleteSentence: () => "Fill in the required fields.",
    otherFields: (count) => (count === 1 ? "1 other field" : `${count} other fields`),
    fieldOfBranch: (branchNumber, label) => `Branch ${branchNumber} · ${label}`,
  },
};
