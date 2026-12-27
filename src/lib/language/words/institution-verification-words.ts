import type { InstitutionType } from "@/server/db/schema";
import type { TickPath } from "@/server/institution-verification/tick-transition";
import {
  PATH_A_CLOSED_REQUEST_NOTE,
  PROOF_REQUESTED_CLOSES_PATH_B_NOTE,
  REMOVAL_CLOSES_PATH_B_NOTE,
  TICK_TAKEN_CLOSED_REQUEST_NOTE,
} from "@/server/institution-verification/verification-requirements";
import type { WordsByLanguage } from "../words";
import { CANDIDATE_PAYMENT_WORDS } from "./candidate-payment-words";
import { COMPETITION_ACTION_WORDS } from "./competition-action-words";
import { COMPETITION_REFUSAL_WORDS } from "./competition-refusal-words";
import { DOCUMENT_REQUEST_WORDS } from "./document-request-words";
import { INSTITUTION_FRAME_WORDS } from "./institution-frame-words";
import { ORGANIZATION_EMAIL_WORDS } from "./organization-email-words";
import { ORGANIZER_PUBLIC_WORDS } from "./organizer-public-words";

// The notes that the server writes itself and stores as Indonesian text.
export type SystemReasonName =
  | "requestClosedByDomainTick"
  | "requestClosedByProofRequest"
  | "requestClosedByTickRemoval"
  | "requestClosedByStaffDecision"
  | "tickRemovedWebsite"
  | "tickRemovedRename"
  | "tickRemovedWebsiteDuringProof"
  | "tickRemovedRenameDuringProof"
  | "tickRemovedNameProof"
  | "addressChanged"
  | "tickEarnedByOrganizationEmail"
  | "checkClosedDraftGone"
  | "checkWithdrawnByOrganizer"
  | "checkClosedProcessChanged";

type SubmissionStatus = "pending_review" | "approved" | "rejected";

type InstitutionVerificationWords = {
  title: string;
  subLine: string;
  pageNote: string;
  guideLinkName: string;
  institutionTypes: Record<InstitutionType, string>;
  suspendedTitle: string;
  suspendedBody: string;
  verifiedTitle: string;
  tickedLines: Record<TickPath, string>;
  reviewerNoteLabel: string;
  // The date stands between the two parts of the name proof warning.
  nameProofBeforeDate: (displayName: string) => string;
  nameProofAfterDate: string;
  nameCheckPending: string;
  rejected: {
    heading: string;
    pill: string;
    reasonLabel: string;
    nextStep: string;
  };
  pending: {
    title: string;
    requestLine: string;
    lockedNote: string;
  };
  email: {
    heading: string;
    intro: string;
    noOrganizationEmail: string;
    noWebsite: string;
    addresses: (emailDomain: string | null, websiteHost: string | null) => string;
    matchButton: string;
    matched: string;
  };
  social: {
    heading: string;
    urlLabel: string;
    urlHelp: string;
    copyName: string;
    sendButton: string;
    sent: string;
    linkCopied: string;
    linkCopyFailed: string;
  };
  documents: {
    heading: string;
    typeLabel: string;
    requiredHeading: string;
    noFileName: string;
    pickName: (documentName: string) => string;
    pickButton: string;
    sendButton: string;
    emptyFile: string;
    otherDocument: string;
    incompleteTitle: string;
    incompleteBody: (documentName: string) => string;
    uploadFailed: (documentNames: string) => string;
    sent: string;
  };
  history: {
    heading: string;
    statusLoadingName: string;
    loadingName: string;
    columns: {
      target: string;
      status: string;
      documents: string;
      submittedAt: string;
      notes: string;
    };
    statuses: Record<SubmissionStatus, string>;
    staffTick: string;
    emptyTitle: string;
    emptyAfterStaffTick: string;
    emptyDescription: string;
  };
  failureTitle: string;
  acknowledgeButton: string;
  requestNotSent: string;
  systemReasons: Record<SystemReasonName, string>;
};

export const INSTITUTION_VERIFICATION_WORDS: WordsByLanguage<InstitutionVerificationWords> = {
  id: {
    title: INSTITUTION_FRAME_WORDS.id.sections.verification.label,
    subLine: "Centang menunjukkan bahwa institusi ini benar milik organisasinya.",
    pageNote: "Lomba gratis tetap bisa tayang tanpa centang. Lomba berbayar membutuhkan centang.",
    guideLinkName: "Cara mendapatkan centang",
    institutionTypes: ORGANIZER_PUBLIC_WORDS.id.institutionTypes,
    suspendedTitle: "Institusi ditangguhkan",
    suspendedBody:
      "Staf Lombakita menangguhkan institusi ini. Halaman publik dan lombanya tidak tampil untuk umum selama penangguhan.",
    verifiedTitle: "Institusi terverifikasi",
    tickedLines: {
      domain: "Institusi ini terverifikasi lewat email organisasi.",
      instagram: "Institusi ini terverifikasi lewat media sosial.",
      documents: "Institusi ini terverifikasi lewat dokumen.",
      staff: "Institusi ini terverifikasi lewat keputusan staf.",
    },
    reviewerNoteLabel: "Catatan peninjau:",
    nameProofBeforeDate: (displayName) =>
      `Staf meminta bukti bahwa institusi ini berhak memakai nama ${displayName}. Kirim dokumen sebagai bukti sebelum `,
    nameProofAfterDate: ". Tanpa bukti, centang dicabut otomatis.",
    nameCheckPending:
      "Nama institusi diperiksa staf sebelum lomba berbayar pertama tayang. Perkiraan 1x24 jam pada hari kerja.",
    rejected: {
      heading: "Verifikasi tidak berlaku",
      pill: "Ditolak",
      reasonLabel: "Alasan dari tim platform:",
      nextStep: "Perbaiki hal di atas, lalu kirim dokumen baru untuk ditinjau ulang.",
    },
    pending: {
      title: "Menunggu peninjauan",
      requestLine: "Permintaan Anda sedang diperiksa staf. Perkiraan 1x24 jam pada hari kerja.",
      lockedNote:
        "Selama peninjauan berlangsung, Anda belum dapat mengirim pengajuan baru, karena peninjau menilai berkas yang sama dengan yang Anda kirim.",
    },
    email: {
      heading: ORGANIZATION_EMAIL_WORDS.id.fieldLabel,
      intro: "Cocok bila domain email organisasi Anda sama dengan domain situs web institusi ini.",
      noOrganizationEmail: `Konfirmasi email organisasi Anda dulu di ${INSTITUTION_FRAME_WORDS.id.dashboardName}.`,
      noWebsite: "Isi situs web resmi di pengaturan profil institusi.",
      addresses: (emailDomain, websiteHost) =>
        `Email organisasi Anda: ${emailDomain}. Situs web: ${websiteHost}.`,
      matchButton: "Cocokkan domain",
      matched: "Domain cocok. Institusi ini kini mendapat centang.",
    },
    social: {
      heading: "Media sosial resmi",
      urlLabel: "Tautan profil media sosial",
      urlHelp:
        "Pasang tautan ini di bio akun media sosial resmi organisasi Anda (Instagram, TikTok, X, Facebook, LinkedIn, YouTube, atau Threads), atau di halaman tautan seperti Linktree atau lynk.id yang ada di bio itu. Tautan ke beranda Lombakita tidak dihitung.",
      copyName: "Salin tautan",
      sendButton: "Kirim untuk diperiksa",
      sent: "Tautan terkirim. Staf akan memeriksanya dalam 1x24 jam pada hari kerja.",
      linkCopied: COMPETITION_ACTION_WORDS.id.share.linkCopied,
      linkCopyFailed: COMPETITION_ACTION_WORDS.id.share.linkCopyFailed,
    },
    documents: {
      heading: "Dokumen",
      typeLabel: "Tipe institusi",
      requiredHeading: "Dokumen yang dibutuhkan",
      noFileName: DOCUMENT_REQUEST_WORDS.id.noFileName,
      pickName: (documentName) => `Unggah berkas ${documentName}`,
      pickButton: "Unggah",
      sendButton: "Kirim",
      emptyFile: CANDIDATE_PAYMENT_WORDS.id.emptyFile,
      otherDocument: "Dokumen lainnya",
      incompleteTitle: "Dokumen belum lengkap",
      incompleteBody: (documentName) => `Unggah dokumen ${documentName} sebelum melanjutkan.`,
      uploadFailed: (documentNames) =>
        `Pengajuan dibuat, tetapi dokumen berikut gagal diunggah: ${documentNames}. Hubungi dukungan Lombakita.`,
      sent: "Dokumen berhasil dikirim. Kami akan meninjau dalam 1 sampai 3 hari kerja.",
    },
    history: {
      heading: "Riwayat verifikasi",
      statusLoadingName: "Memuat status verifikasi",
      loadingName: "Memuat riwayat verifikasi",
      columns: {
        target: "Tipe tujuan",
        status: "Status",
        documents: "Dokumen",
        submittedAt: "Dikirim",
        notes: "Catatan",
      },
      statuses: {
        pending_review: "Menunggu ditinjau",
        approved: "Disetujui",
        rejected: "Ditolak",
      },
      staffTick: "Diverifikasi oleh staf Lombakita",
      emptyTitle: "Belum ada pengajuan",
      emptyAfterStaffTick:
        "Institusi ini diverifikasi langsung oleh tim platform, tanpa pengajuan dokumen.",
      emptyDescription: "Riwayat peninjauan dokumen institusi akan muncul di sini.",
    },
    failureTitle: "Pengajuan gagal",
    acknowledgeButton: "Mengerti",
    requestNotSent: COMPETITION_REFUSAL_WORDS.id.requestNotSent,
    systemReasons: {
      requestClosedByDomainTick: PATH_A_CLOSED_REQUEST_NOTE,
      requestClosedByProofRequest: PROOF_REQUESTED_CLOSES_PATH_B_NOTE,
      requestClosedByTickRemoval: REMOVAL_CLOSES_PATH_B_NOTE,
      requestClosedByStaffDecision: TICK_TAKEN_CLOSED_REQUEST_NOTE,
      tickRemovedWebsite: "Situs web diubah.",
      tickRemovedRename: "Nama institusi diubah.",
      tickRemovedWebsiteDuringProof: "Situs web diubah selama bukti nama berjalan.",
      tickRemovedRenameDuringProof: "Nama ruang kerja diubah selama bukti nama berjalan.",
      tickRemovedNameProof: "Bukti nama tidak dikirim dalam 28 hari.",
      addressChanged: "Alamat institusi diubah.",
      tickEarnedByOrganizationEmail: "Centang didapat lewat email organisasi.",
      checkClosedDraftGone: "Ditutup karena draf tidak lagi tersedia.",
      checkWithdrawnByOrganizer: "Ditarik oleh penyelenggara.",
      checkClosedProcessChanged: "Ditutup karena alur penyelenggara berubah.",
    },
  },
  en: {
    title: INSTITUTION_FRAME_WORDS.en.sections.verification.label,
    subLine: "The checkmark shows that this institution really belongs to its organization.",
    pageNote:
      "Free competitions can still go live without a checkmark. Paid competitions need a checkmark.",
    guideLinkName: "How to get the checkmark",
    institutionTypes: ORGANIZER_PUBLIC_WORDS.en.institutionTypes,
    suspendedTitle: "Institution suspended",
    suspendedBody:
      "Lombakita staff suspended this institution. Its public page and its competitions are not shown to the public during the suspension.",
    verifiedTitle: "Verified institution",
    tickedLines: {
      domain: "This institution is verified through an organization email.",
      instagram: "This institution is verified through social media.",
      documents: "This institution is verified through documents.",
      staff: "This institution is verified by a staff decision.",
    },
    reviewerNoteLabel: "Reviewer note:",
    nameProofBeforeDate: (displayName) =>
      `Staff asked for proof that this institution has the right to use the name ${displayName}. Send documents as proof before `,
    nameProofAfterDate: ". Without proof, the checkmark is removed automatically.",
    nameCheckPending:
      "Staff check the name of the institution before its first paid competition goes live. Estimated time: 24 hours on working days.",
    rejected: {
      heading: "Verification not accepted",
      pill: "Rejected",
      reasonLabel: "Reason from Lombakita staff:",
      nextStep: "Fix the point above, then send new documents to be reviewed again.",
    },
    pending: {
      title: "Waiting for review",
      requestLine: "Staff are checking your request. Estimated time: 24 hours on working days.",
      lockedNote:
        "While the review is running, you cannot send a new request yet, because the reviewer assesses the same files that you sent.",
    },
    email: {
      heading: ORGANIZATION_EMAIL_WORDS.en.fieldLabel,
      intro:
        "This works when the domain of your organization email is the same as the domain of this institution's website.",
      noOrganizationEmail: `Confirm your organization email in the ${INSTITUTION_FRAME_WORDS.en.dashboardName} first.`,
      noWebsite: "Enter the official website in the profile settings of the institution.",
      addresses: (emailDomain, websiteHost) =>
        `Your organization email: ${emailDomain}. Website: ${websiteHost}.`,
      matchButton: "Match domain",
      matched: "Domain matched. This institution now has the checkmark.",
    },
    social: {
      heading: "Official social media",
      urlLabel: "Social media profile link",
      urlHelp:
        "Put this link in the bio of your organization's official social media account (Instagram, TikTok, X, Facebook, LinkedIn, YouTube or Threads), or on a link page such as Linktree or lynk.id that is in that bio. A link to the Lombakita home page does not count.",
      copyName: "Copy link",
      sendButton: "Send for checking",
      sent: "Link sent. Staff will check it within 24 hours on working days.",
      linkCopied: COMPETITION_ACTION_WORDS.en.share.linkCopied,
      linkCopyFailed: COMPETITION_ACTION_WORDS.en.share.linkCopyFailed,
    },
    documents: {
      heading: "Documents",
      typeLabel: "Institution type",
      requiredHeading: "Required documents",
      noFileName: DOCUMENT_REQUEST_WORDS.en.noFileName,
      pickName: (documentName) => `Choose file for ${documentName}`,
      pickButton: "Choose file",
      sendButton: "Send",
      emptyFile: CANDIDATE_PAYMENT_WORDS.en.emptyFile,
      otherDocument: "Other document",
      incompleteTitle: "Documents incomplete",
      incompleteBody: (documentName) => `Choose a file for ${documentName} before you continue.`,
      uploadFailed: (documentNames) =>
        `The request was created, but these documents could not be uploaded: ${documentNames}. Contact Lombakita support.`,
      sent: "Documents sent. We will review them within 1 to 3 working days.",
    },
    history: {
      heading: "Verification history",
      statusLoadingName: "Loading verification status",
      loadingName: "Loading verification history",
      columns: {
        target: "Institution type",
        status: "Status",
        documents: "Documents",
        submittedAt: "Sent",
        notes: "Notes",
      },
      statuses: {
        pending_review: "Waiting for review",
        approved: "Approved",
        rejected: "Rejected",
      },
      staffTick: "Verified by Lombakita staff",
      emptyTitle: "No requests yet",
      emptyAfterStaffTick:
        "Lombakita staff verified this institution directly, without a document request.",
      emptyDescription: "The review history of the institution's documents appears here.",
    },
    failureTitle: "Request failed",
    acknowledgeButton: "Got it",
    requestNotSent: COMPETITION_REFUSAL_WORDS.en.requestNotSent,
    systemReasons: {
      requestClosedByDomainTick:
        "Closed because the checkmark was already earned through an organization email.",
      requestClosedByProofRequest:
        "Closed because staff asked for a name proof. A name proof can only be sent through documents.",
      requestClosedByTickRemoval:
        "Closed because the checkmark of the institution was removed automatically. The checkmark can only be earned again through documents.",
      requestClosedByStaffDecision:
        "Closed because staff removed or turned down the checkmark of the institution. The checkmark can only be earned again through documents.",
      tickRemovedWebsite: "The website was changed.",
      tickRemovedRename: "The institution name was changed.",
      tickRemovedWebsiteDuringProof: "The website was changed while a name proof was running.",
      tickRemovedRenameDuringProof:
        "The institution name was changed while a name proof was running.",
      tickRemovedNameProof: "The name proof was not sent within 28 days.",
      addressChanged: "The institution address was changed.",
      tickEarnedByOrganizationEmail: "The checkmark was earned through an organization email.",
      checkClosedDraftGone: "Closed because the draft is no longer available.",
      checkWithdrawnByOrganizer: "Withdrawn by the organizer.",
      checkClosedProcessChanged: "Closed because the process for organizers changed.",
    },
  },
};
