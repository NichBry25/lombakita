import { errorMessageFor, RELOAD_THEN_UPLOAD_MESSAGE } from "@/lib/errors/error-copy";
import { VERIFICATION_REFUSAL_COPY } from "@/lib/institutions/verification-refusal-copy";
import type { TickPageClosureCause } from "@/server/institution-verification/tick-service";
import { DOCUMENT_TYPE_LABELS } from "@/server/institution-verification/verification-requirements";
import type { WordsByLanguage } from "../words";

// The refusals an owner can read on the verification page, keyed by code.
type OwnerRefusalCode =
  | "forbidden"
  | "rate_limited"
  | "invalid_payload"
  | "verification_storage_unavailable"
  | "institution_not_found"
  | "institution_verification_not_applicable"
  | "institution_already_verified"
  | "institution_tick_no_name_proof_asked"
  | "missing_required_documents"
  | "verification_document_type_not_required"
  | "verification_document_type_repeated"
  | "verification_document_file_type_not_allowed"
  | "verification_document_too_large"
  | "verification_submission_already_pending"
  | "institution_tick_no_organization_email"
  | "institution_tick_no_website"
  | "institution_tick_domain_mismatch"
  | "institution_tick_owner_trust_removed"
  | "institution_tick_live_paid_competition"
  | "institution_name_proof_needs_documents"
  | "institution_tick_instagram_invalid"
  | "institution_tick_already_held";

type VerificationRefusalWords = {
  fallback: string;
  refusals: Record<OwnerRefusalCode, string>;
  // One code, two sentences: the submission of documents is refused this way only for a payload its
  // own page cannot send.
  documentSubmissionRefusals: { invalid_payload: string };
  closures: Record<TickPageClosureCause, string>;
  // The parts of a closure sentence that change for another workspace of the owner, and for a
  // personal workspace. Each is a piece of both sentences of `closures`.
  thisWorkspaceSubject: string;
  otherWorkspaceSubject: string;
  closureRemedy: string;
  personalClosureRemedy: string;
  documentNames: Record<string, string>;
};

const FALLBACK_ID = "Pengajuan gagal dikirim. Coba lagi.";

// A sentence that staff pages show too stays where they read it.
const sharedSentenceId = (code: string): string =>
  errorMessageFor(code, VERIFICATION_REFUSAL_COPY, FALLBACK_ID, "id");

export const VERIFICATION_REFUSAL_WORDS: WordsByLanguage<VerificationRefusalWords> = {
  id: {
    fallback: FALLBACK_ID,
    refusals: {
      forbidden: "Hanya akun penyelenggara yang dapat mengajukan verifikasi institusi.",
      rate_limited: "Terlalu banyak permintaan unggah. Coba lagi dalam beberapa menit.",
      invalid_payload: "Permintaan tidak dapat diproses. Muat ulang halaman lalu coba lagi.",
      verification_storage_unavailable: "Unggahan berkas sedang tidak tersedia. Coba lagi nanti.",
      institution_not_found: "Institusi tidak ditemukan, atau Anda bukan pemiliknya.",
      institution_verification_not_applicable:
        "Institusi pribadi mendapat centang lewat email organisasi atau media sosial.",
      institution_already_verified: "Institusi ini sudah terverifikasi.",
      institution_tick_no_name_proof_asked:
        "Institusi ini sudah bercentang dan staf tidak meminta bukti nama, jadi tidak ada dokumen yang perlu dikirim.",
      missing_required_documents: "Lengkapi semua dokumen yang dibutuhkan lalu kirim lagi.",
      verification_document_type_not_required:
        "Ada dokumen yang tidak dibutuhkan untuk tipe institusi ini. Muat ulang halaman lalu kirim lagi.",
      verification_document_type_repeated:
        "Satu jenis dokumen terkirim lebih dari sekali. Muat ulang halaman lalu kirim lagi.",
      verification_document_file_type_not_allowed:
        "Format berkas tidak didukung. Gunakan PDF, JPG, JPEG, PNG, atau WEBP.",
      verification_document_too_large: "Ukuran berkas melebihi 50 MB.",
      verification_submission_already_pending:
        "Pengajuan verifikasi untuk institusi ini masih menunggu tinjauan.",
      institution_tick_no_organization_email: "Konfirmasi email organisasi Anda dulu.",
      institution_tick_no_website: "Isi situs web resmi institusi dulu.",
      institution_tick_domain_mismatch:
        "Domain email organisasi Anda tidak sama dengan domain situs web institusi ini.",
      institution_tick_owner_trust_removed:
        "Status tepercaya akun Anda dicabut staf, jadi centang tidak dapat didapat lewat email organisasi.",
      institution_tick_live_paid_competition: sharedSentenceId(
        "institution_tick_live_paid_competition",
      ),
      institution_name_proof_needs_documents: sharedSentenceId(
        "institution_name_proof_needs_documents",
      ),
      institution_tick_instagram_invalid:
        "Tautan belum benar. Gunakan tautan profil Instagram, TikTok, X, Facebook, LinkedIn, YouTube, atau Threads.",
      institution_tick_already_held:
        "Institusi ini sudah memiliki centang. Kirim dokumen bila staf meminta bukti nama.",
    },
    documentSubmissionRefusals: {
      invalid_payload: RELOAD_THEN_UPLOAD_MESSAGE,
    },
    closures: {
      staff: sharedSentenceId("institution_tick_path_a_closed:staff"),
      automatic: sharedSentenceId("institution_tick_path_a_closed:automatic"),
    },
    thisWorkspaceSubject: "Centang institusi ini",
    otherWorkspaceSubject: "Centang institusi lain milik Anda",
    closureRemedy: ", jadi centang hanya bisa didapat lagi lewat dokumen.",
    personalClosureRemedy: ". Hubungi staf Lombakita lewat halaman kontak untuk memulihkannya.",
    documentNames: DOCUMENT_TYPE_LABELS,
  },
  en: {
    fallback: "Could not send the request. Try again.",
    refusals: {
      forbidden: "Only an organizer account can request verification of an institution.",
      rate_limited: "Too many upload requests. Try again in a few minutes.",
      invalid_payload: "The request cannot be processed. Reload the page, then try again.",
      verification_storage_unavailable:
        "File uploads are not available right now. Try again later.",
      institution_not_found: "The institution was not found, or you are not its owner.",
      institution_verification_not_applicable:
        "A personal institution gets the checkmark through an organization email or social media.",
      institution_already_verified: "This institution is already verified.",
      institution_tick_no_name_proof_asked:
        "This institution already has the checkmark and staff have not asked for a name proof, so there is no document to send.",
      missing_required_documents: "Complete all the required documents, then send them again.",
      verification_document_type_not_required:
        "A document was sent that this type of institution does not need. Reload the page, then send again.",
      verification_document_type_repeated:
        "One kind of document was sent more than once. Reload the page, then send again.",
      verification_document_file_type_not_allowed:
        "This file format is not supported. Use a file in one of these formats: PDF, JPG, JPEG, PNG, WEBP.",
      verification_document_too_large: "The file is larger than 50 MB.",
      verification_submission_already_pending:
        "A verification request for this institution is still waiting for review.",
      institution_tick_no_organization_email: "Confirm your organization email first.",
      institution_tick_no_website: "Enter the official website of the institution first.",
      institution_tick_domain_mismatch:
        "The domain of your organization email is not the same as the domain of this institution's website.",
      institution_tick_owner_trust_removed:
        "Staff removed the trusted status of your account, so the checkmark cannot be earned through an organization email.",
      institution_tick_live_paid_competition:
        "This institution has a published paid competition. The checkmark can only be earned again through documents, because staff need to check the name of the institution. A personal institution cannot send documents, so contact Lombakita staff through the Contact page instead.",
      institution_name_proof_needs_documents:
        "While a name proof is running, the name of the institution can only be proven through documents. Send the documents before the deadline.",
      institution_tick_instagram_invalid:
        "The link is not correct yet. Use a profile link from Instagram, TikTok, X, Facebook, LinkedIn, YouTube or Threads.",
      institution_tick_already_held:
        "This institution already has the checkmark. Send documents if staff ask for a name proof.",
    },
    documentSubmissionRefusals: {
      invalid_payload: "Reload the page, then upload the file again.",
    },
    closures: {
      staff:
        "The checkmark of this institution was removed or turned down by staff, so the checkmark can only be earned again through documents.",
      automatic:
        "The checkmark of this institution was lost because its name or website was changed while a name proof was running, or because the name proof was not sent in time, so the checkmark can only be earned again through documents.",
    },
    thisWorkspaceSubject: "The checkmark of this institution",
    otherWorkspaceSubject: "The checkmark of another of your institutions",
    closureRemedy: ", so the checkmark can only be earned again through documents.",
    personalClosureRemedy: ". Contact Lombakita staff through the contact page to get it back.",
    documentNames: {
      ktp: "KTP (identity card)",
      npwp: "NPWP (taxpayer number)",
      nib: "NIB (business identification number)",
      akta_pendirian: "Deed of establishment",
      sk_kemenkumham: "SK Kemenkumham",
      sk_pendirian: "SK pendirian (decree of establishment)",
      surat_keterangan_organisasi: "Organization reference letter",
      ktm: "KTM (student card)",
    },
  },
};
