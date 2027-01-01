import { CONTACT_REQUIRED_TO_SAVE_MESSAGE } from "@/lib/competitions/competition-contacts";
import type { RepostLinkRemovalReason } from "@/server/reposts/repost-error";
import type { WordsByLanguage } from "../words";
import { COMPETITION_EDITOR_WORDS } from "./competition-editor-words";

type RepostRefusalCode =
  | "forbidden"
  | "repost_not_found"
  | "repost_page_outdated"
  | "repost_storage_unavailable"
  | "repost_already_taken_down"
  | "repost_institution_suspended"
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

// The codes an Indonesian page words with the message of the server.
type ServerWordedCode =
  | "repost_not_published"
  | "repost_post_as_refused"
  | "repost_image_not_found"
  | "repost_not_hosted"
  | "repost_not_claimable"
  | "repost_claim_method_unavailable"
  | "repost_claim_email_mismatch"
  | "repost_claim_target_invalid"
  | "repost_claim_open_exists"
  | "repost_claim_not_open"
  | "repost_claim_document_limit"
  | "repost_cabang_link_required";

// The actions that can meet repost_not_draft.
export type DraftOnlyAction = "delete" | "publish";

type RepostRefusalWords = {
  refusals: Record<RepostRefusalCode, string>;
  // The sentences an English page holds for them. The Indonesian side holds none.
  serverWorded: Partial<Record<ServerWordedCode, string>>;
  // The sentence of repost_not_draft for the action that met it, on an English page only.
  draftOnly: Partial<Record<DraftOnlyAction, string>>;
  // The sentence of repost_link_removed for each reason the server names.
  removedLinkReasons: Record<RepostLinkRemovalReason, string>;
  // That sentence for one cabang. The server's own Indonesian sentence already names the cabang.
  removedLinkOfBranch: (
    branchNumber: number,
    reasonSentence: string,
    serverSentence: string,
  ) => string;
  // What the new repost page and the claim page say to an account that may not act on reposts.
  accountRefusals: Record<"repost_email_not_confirmed" | "host_trust_removed", string>;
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

const HOST_TRUST_REMOVED_ID = "Akun ini tidak bisa menambahkan lomba.";
const HOST_TRUST_REMOVED_EN = "This account cannot add competitions.";

export const REPOST_REFUSAL_WORDS: WordsByLanguage<RepostRefusalWords> = {
  id: {
    refusals: {
      forbidden: "Anda tidak punya akses untuk mengubah repost ini.",
      repost_not_found: "Repost tidak ditemukan.",
      repost_page_outdated: "Halaman ini sudah berubah. Muat ulang halaman lalu coba lagi.",
      repost_storage_unavailable: "Unggahan berkas sedang tidak tersedia. Coba lagi nanti.",
      repost_already_taken_down: "Repost ini sudah diturunkan.",
      repost_institution_suspended:
        "Institusi ini sedang ditangguhkan oleh tim Lombakita. Repost tidak dapat diubah.",
      repost_email_not_confirmed: "Konfirmasi email Anda dulu sebelum melanjutkan.",
      host_trust_removed: HOST_TRUST_REMOVED_ID,
      competition_organizer_contact_missing: CONTACT_REQUIRED_TO_SAVE_MESSAGE,
      repost_guidebook_file_not_found: "Berkas dokumen lomba tidak ditemukan pada repost ini.",
      repost_reading_unavailable:
        "Pembacaan postingan sedang tidak tersedia. Isi kolomnya secara manual.",
      repost_reading_rate_limited: `${READING_TOO_OFTEN_ID} Coba lagi nanti.`,
      repost_reading_nothing_to_read:
        "Tidak ada yang bisa dibaca. Tempel keterangan, unggah dokumen lomba, atau tambahkan gambar poster.",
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
    serverWorded: {},
    draftOnly: {},
    removedLinkReasons: {
      organizer_request: "Tautan ini pernah diturunkan atas permintaan penyelenggara.",
      open_request:
        "Tautan ini sudah dipakai info lomba yang sedang diminta penyelenggaranya untuk diturunkan.",
      claimed: "Tautan ini sudah dipakai info lomba yang sudah diklaim penyelenggaranya.",
      staff: "Tautan ini sudah dipakai info lomba yang diturunkan tim Lombakita.",
    },
    removedLinkOfBranch: (_branchNumber, _reasonSentence, serverSentence) => serverSentence,
    accountRefusals: {
      repost_email_not_confirmed: "Konfirmasi email Anda dulu sebelum menambahkan lomba.",
      host_trust_removed: HOST_TRUST_REMOVED_ID,
    },
    waitOpenings: {
      rate_limited: "Terlalu banyak permintaan.",
      repost_reading_rate_limited: READING_TOO_OFTEN_ID,
    },
    waitMinutes: (minutes) => `${minutes} menit`,
    waitHours: (hours) => `${hours} jam`,
    waitMessage: (opening, wait) => `${opening} Coba lagi dalam ${wait}.`,
    requiredField: "Wajib diisi.",
    branchSourceNeeded: "Isi tautan pendaftaran atau cara/ketentuan mendaftar.",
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
      repost_institution_suspended:
        "This institution is suspended by the Lombakita team. The repost cannot be changed.",
      repost_email_not_confirmed: "Confirm your email first before you continue.",
      host_trust_removed: HOST_TRUST_REMOVED_EN,
      competition_organizer_contact_missing:
        COMPETITION_EDITOR_WORDS.en.saveRefusals.competition_organizer_contact_missing,
      repost_guidebook_file_not_found:
        "The competition document file was not found on this repost.",
      repost_reading_unavailable:
        "Reading the post is not available right now. Fill in the fields manually.",
      repost_reading_rate_limited: `${READING_TOO_OFTEN_EN} Try again later.`,
      repost_reading_nothing_to_read:
        "There is nothing to read. Paste the caption, upload a competition document or add a poster image.",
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
    serverWorded: {
      repost_not_published: "Only a live repost can be taken down.",
      repost_post_as_refused: "You cannot post in the name of this institution.",
      repost_image_not_found: "The image was not found.",
      repost_not_hosted: "The repost was not found.",
      repost_not_claimable: "This competition is already managed by its organizer.",
      repost_claim_method_unavailable: "This type of proof is not available for this competition.",
      repost_claim_email_mismatch:
        "The domain of your organization email does not match the website of the organizer.",
      repost_claim_target_invalid: "You cannot move the competition to this institution.",
      repost_claim_open_exists: "You already have a claim waiting for this competition.",
      repost_claim_not_open: "This claim has already been decided.",
      repost_claim_document_limit: "Max. 3 documents per claim.",
      repost_cabang_link_required:
        "A branch needs a registration link or registration steps and terms.",
    },
    draftOnly: {
      delete: "Only a draft can be deleted.",
      publish: "Only a draft can be published.",
    },
    removedLinkReasons: {
      organizer_request: "This link was taken down before at the organizer's request.",
      open_request:
        "This link is already used by competition info with a takedown request that waits for a decision.",
      claimed: "This link is already used by competition info that its organizer has claimed.",
      staff: "This link is already used by competition info that Lombakita staff took down.",
    },
    removedLinkOfBranch: (branchNumber, reasonSentence) =>
      `Branch ${branchNumber}: ${reasonSentence}`,
    accountRefusals: {
      repost_email_not_confirmed: "Confirm your email first before you add a competition.",
      host_trust_removed: HOST_TRUST_REMOVED_EN,
    },
    waitOpenings: {
      rate_limited: "Too many requests.",
      repost_reading_rate_limited: READING_TOO_OFTEN_EN,
    },
    waitMinutes: (minutes) => (minutes === 1 ? "1 minute" : `${minutes} minutes`),
    waitHours: (hours) => (hours === 1 ? "1 hour" : `${hours} hours`),
    waitMessage: (opening, wait) => `${opening} Try again in ${wait}.`,
    requiredField: "Required.",
    branchSourceNeeded: "Fill in a registration link or registration steps and terms.",
    organizerNeeded: "Fill in the organizer name or account.",
    incompleteSentence: () => "Fill in the required fields.",
    otherFields: (count) => (count === 1 ? "1 other field" : `${count} other fields`),
    fieldOfBranch: (branchNumber, label) => `Branch ${branchNumber} · ${label}`,
  },
};
