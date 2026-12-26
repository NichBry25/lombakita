import type { TickQueueClosureItem, TickRequestItem } from "@/components/admin/tick-queue";
import type { InstitutionType, InstitutionVerificationStatus } from "@/server/db/schema";
import type { WordsByLanguage } from "../words";
import { COMPETITION_REFUSAL_WORDS } from "./competition-refusal-words";
import { ORGANIZER_PUBLIC_WORDS } from "./organizer-public-words";
import { STAFF_FRAME_WORDS } from "./staff-frame-words";
import { STAFF_INSTITUTION_WORDS } from "./staff-institution-words";
import { VERIFICATION_REFUSAL_WORDS } from "./verification-refusal-words";

type ReasonDialogWords = {
  title: string;
  sentence: string;
  dismissButton: string;
  confirmButton: string;
};

type TickQueueWords = {
  institutionTypes: Record<InstitutionType, string>;
  statusNames: Record<InstitutionVerificationStatus, string>;
  documentNames: Record<string, string>;
  // Keyed as the resolver of the verification refusals keys them.
  verificationRefusals: Record<string, string>;
  queueLoadFailed: string;
  queueConnectionFailed: string;
  detailLoadFailed: string;
  detailConnectionFailed: string;
  decisionConnectionFailed: string;
  requestNotSent: string;
  approveFallback: string;
  turnDownFallback: string;
  nameOkFallback: string;
  requireProofFallback: string;
  revokeFallback: string;
  approvedTrusted: string;
  approved: string;
  turnedDown: string;
  nameOkDone: string;
  requireProofDone: string;
  revokeDone: string;
  trustedOnApprovalNote: string;
  review: {
    title: string;
    proposedName: (name: string) => string;
    documentsName: string;
    columns: { type: string; fileName: string; format: string };
    notesLabel: string;
    notesPlaceholder: string;
    dismissButton: string;
    turnDownButton: string;
    approveButton: string;
  };
  reasonLabel: string;
  nameOk: ReasonDialogWords;
  requireProof: ReasonDialogWords;
  revoke: {
    title: (institutionName: string) => string;
    sentence: string;
    dismissButton: string;
    confirmButton: string;
  };
  siblingClosures: Record<TickQueueClosureItem["cause"], string>;
  lastLeftVerified: {
    heading: string;
    toStatus: string;
    reason: string;
    actor: string;
    at: string;
  };
  requestPaths: Record<TickRequestItem["requestedPath"], string>;
  instagram: {
    openStep: string;
    openName: (institutionName: string) => string;
    linkStep: string;
    copyName: (institutionName: string) => string;
    copied: string;
    copyFailed: string;
  };
  senderLabel: string;
  documentCountLabel: string;
  // A date follows this.
  sentLead: string;
  reviewButton: string;
  paidCompetitionLabel: string;
  reportedCompetitionLabel: string;
  tickDomainLabel: string;
  ownerEmailDomainsLabel: string;
  // A date follows this.
  waitingSinceLead: string;
  requireProofButton: string;
  nameOkButton: string;
  revokeButton: string;
  proofDueLabel: string;
  reminderLabel: string;
  reminderSent: string;
  sections: { requests: string; nameChecks: string; runningProofs: string };
  emptyTitle: string;
  emptyDescription: string;
  failedTitle: string;
  failedDescription: string;
  reloadButton: string;
  requestsOf: (institutionSlug: string) => string;
  showAll: string;
  loadingName: string;
  pagingName: string;
};

const GO_BACK_ID = "Batal";
const GO_BACK_EN = "Go back";

const NAME_OK_BUTTON_ID = "Nama sesuai";
const NAME_OK_BUTTON_EN = "Name is correct";

const REQUIRE_PROOF_BUTTON_ID = "Minta bukti nama";
const REQUIRE_PROOF_BUTTON_EN = "Ask for name proof";

export const TICK_QUEUE_WORDS: WordsByLanguage<TickQueueWords> = {
  id: {
    institutionTypes: ORGANIZER_PUBLIC_WORDS.id.institutionTypes,
    statusNames: STAFF_INSTITUTION_WORDS.id.list.statusNames,
    documentNames: VERIFICATION_REFUSAL_WORDS.id.documentNames,
    verificationRefusals: STAFF_INSTITUTION_WORDS.id.list.verificationRefusals,
    queueLoadFailed: "Gagal memuat antrean verifikasi.",
    queueConnectionFailed: "Terjadi kesalahan.",
    detailLoadFailed: "Gagal memuat detail pengajuan.",
    detailConnectionFailed: "Terjadi kesalahan saat memuat detail.",
    decisionConnectionFailed: "Terjadi kesalahan saat memproses keputusan.",
    requestNotSent: COMPETITION_REFUSAL_WORDS.id.requestNotSent,
    approveFallback: "Pengajuan gagal disetujui. Coba lagi.",
    turnDownFallback: "Pengajuan gagal ditolak. Coba lagi.",
    nameOkFallback: "Nama gagal ditandai sesuai. Coba lagi.",
    requireProofFallback: "Bukti nama gagal diminta. Coba lagi.",
    revokeFallback: STAFF_INSTITUTION_WORDS.id.list.tickDecisions.remove.fallback,
    approvedTrusted: "Disetujui. Institusi ini kini mendapat centang dan pengirimnya tepercaya.",
    approved: "Disetujui. Institusi ini kini mendapat centang.",
    turnedDown: "Permintaan ditolak dan keluar dari antrean.",
    nameOkDone: "Nama ditandai sesuai.",
    requireProofDone: "Bukti nama diminta. Batasnya 28 hari dari sekarang.",
    revokeDone: STAFF_INSTITUTION_WORDS.id.list.tickDecisions.remove.success,
    trustedOnApprovalNote: "Jika disetujui, pengirim juga menjadi penyelenggara tepercaya.",
    review: {
      title: "Tinjau pengajuan",
      proposedName: (name) => `Nama: “${name}”`,
      documentsName: "Dokumen",
      columns: { type: "Tipe", fileName: "Nama file", format: "Format" },
      notesLabel: "Catatan reviewer",
      notesPlaceholder: "Catatan untuk pemilik institusi...",
      dismissButton: GO_BACK_ID,
      turnDownButton: "Tolak",
      approveButton: "Setujui",
    },
    reasonLabel: "Alasan",
    nameOk: {
      title: "Nama sesuai?",
      sentence: "Centang tetap ada, dan lomba berbayar institusi ini dapat tayang.",
      dismissButton: GO_BACK_ID,
      confirmButton: NAME_OK_BUTTON_ID,
    },
    requireProof: {
      title: "Minta bukti nama?",
      sentence:
        "Pemilik punya 28 hari untuk mengirim bukti nama lewat dokumen. Jika tidak ada bukti, centang hilang pada hari ke-29.",
      dismissButton: GO_BACK_ID,
      confirmButton: REQUIRE_PROOF_BUTTON_ID,
    },
    revoke: {
      title: STAFF_INSTITUTION_WORDS.id.list.tickDecisions.remove.confirmTitle,
      sentence:
        "Institusi ini kehilangan centang dan hanya bisa mendapatkannya lagi lewat dokumen.",
      dismissButton: GO_BACK_ID,
      confirmButton: STAFF_INSTITUTION_WORDS.id.list.tickDecisions.remove.title,
    },
    siblingClosures: {
      staff: "Institusi lain milik pemilik yang sama dicabut centangnya oleh staf.",
      automatic: "Institusi lain milik pemilik yang sama kehilangan centang secara otomatis.",
    },
    lastLeftVerified: {
      heading: "Terakhir kehilangan centang",
      toStatus: STAFF_INSTITUTION_WORDS.id.list.history.columns.to,
      reason: STAFF_INSTITUTION_WORDS.id.list.history.columns.reason,
      actor: STAFF_INSTITUTION_WORDS.id.list.history.columns.actor,
      at: STAFF_INSTITUTION_WORDS.id.list.history.columns.at,
    },
    requestPaths: {
      instagram: "Verifikasi lewat Instagram",
      documents: "Verifikasi lewat dokumen",
    },
    instagram: {
      openStep: "Buka profil Instagram ini",
      openName: (institutionName) => `Buka profil Instagram ${institutionName}`,
      linkStep: "Pastikan tautan ini ada di bio",
      copyName: (institutionName) => `Salin tautan halaman ${institutionName}`,
      copied: "Tautan disalin.",
      copyFailed: "Tautan gagal disalin. Salin dengan tangan.",
    },
    senderLabel: "Pengirim",
    documentCountLabel: "Dokumen",
    sentLead: "Dikirim ",
    reviewButton: "Tinjau",
    paidCompetitionLabel: "Lomba berbayar",
    reportedCompetitionLabel: "Lomba dilaporkan",
    tickDomainLabel: "Domain centang",
    ownerEmailDomainsLabel: "Domain Email organisasi pemilik",
    waitingSinceLead: "Menunggu sejak ",
    requireProofButton: REQUIRE_PROOF_BUTTON_ID,
    nameOkButton: NAME_OK_BUTTON_ID,
    revokeButton: STAFF_INSTITUTION_WORDS.id.list.tickDecisions.remove.title,
    proofDueLabel: "Batas bukti",
    reminderLabel: "Pengingat",
    reminderSent: "Terkirim",
    sections: {
      requests: STAFF_FRAME_WORDS.id.queue.tabs.checkmark.requests,
      nameChecks: STAFF_FRAME_WORDS.id.queue.tabs.checkmark.nameChecks,
      runningProofs: STAFF_FRAME_WORDS.id.queue.tabs.checkmark.runningProofs,
    },
    emptyTitle: "Antrean sudah bersih",
    emptyDescription: "Tidak ada yang menunggu.",
    failedTitle: "Antrean belum dapat dimuat",
    failedDescription: STAFF_INSTITUTION_WORDS.id.list.readFailedDescription,
    reloadButton: STAFF_INSTITUTION_WORDS.id.list.reloadButton,
    requestsOf: (institutionSlug) => `Permintaan centang dari ${institutionSlug}`,
    showAll: STAFF_INSTITUTION_WORDS.id.list.showAll,
    loadingName: "Memuat antrean verifikasi",
    pagingName: "Halaman antrean centang",
  },
  en: {
    institutionTypes: ORGANIZER_PUBLIC_WORDS.en.institutionTypes,
    statusNames: STAFF_INSTITUTION_WORDS.en.list.statusNames,
    documentNames: VERIFICATION_REFUSAL_WORDS.en.documentNames,
    verificationRefusals: STAFF_INSTITUTION_WORDS.en.list.verificationRefusals,
    queueLoadFailed: "Could not load the verification queue.",
    queueConnectionFailed: "Something went wrong.",
    detailLoadFailed: "Could not load the request details.",
    detailConnectionFailed: "Something went wrong while loading the details.",
    decisionConnectionFailed: "Something went wrong while processing the decision.",
    requestNotSent: COMPETITION_REFUSAL_WORDS.en.requestNotSent,
    approveFallback: "Could not approve the request. Try again.",
    turnDownFallback: "Could not reject the request. Try again.",
    nameOkFallback: "Could not mark the name as correct. Try again.",
    requireProofFallback: "Could not ask for the name proof. Try again.",
    revokeFallback: STAFF_INSTITUTION_WORDS.en.list.tickDecisions.remove.fallback,
    approvedTrusted: "Approved. This institution now has the checkmark and its sender is trusted.",
    approved: "Approved. This institution now has the checkmark.",
    turnedDown: "Request rejected. It has left the queue.",
    nameOkDone: "Name marked as correct.",
    requireProofDone: "Name proof requested. The deadline is 28 days from now.",
    revokeDone: STAFF_INSTITUTION_WORDS.en.list.tickDecisions.remove.success,
    trustedOnApprovalNote: "If approved, the sender also becomes a trusted organizer.",
    review: {
      title: "Review request",
      proposedName: (name) => `Name: “${name}”`,
      documentsName: "Documents",
      columns: { type: "Type", fileName: "File name", format: "Format" },
      notesLabel: "Reviewer notes",
      notesPlaceholder: "Notes for the institution owner...",
      dismissButton: GO_BACK_EN,
      turnDownButton: "Reject",
      approveButton: "Approve",
    },
    reasonLabel: "Reason",
    nameOk: {
      title: "Is the name correct?",
      sentence: "The checkmark stays, and the paid competitions of this institution can go live.",
      dismissButton: GO_BACK_EN,
      confirmButton: NAME_OK_BUTTON_EN,
    },
    requireProof: {
      title: "Ask for name proof?",
      sentence:
        "The owner has 28 days to send a name proof through documents. Without proof, the checkmark is lost on day 29.",
      dismissButton: GO_BACK_EN,
      confirmButton: REQUIRE_PROOF_BUTTON_EN,
    },
    revoke: {
      title: STAFF_INSTITUTION_WORDS.en.list.tickDecisions.remove.confirmTitle,
      sentence: "This institution loses the checkmark and can only get it back through documents.",
      dismissButton: GO_BACK_EN,
      confirmButton: STAFF_INSTITUTION_WORDS.en.list.tickDecisions.remove.title,
    },
    siblingClosures: {
      staff: "Staff removed the checkmark of another institution of the same owner.",
      automatic: "Another institution of the same owner lost its checkmark automatically.",
    },
    lastLeftVerified: {
      heading: "Last time the checkmark was lost",
      toStatus: STAFF_INSTITUTION_WORDS.en.list.history.columns.to,
      reason: STAFF_INSTITUTION_WORDS.en.list.history.columns.reason,
      actor: STAFF_INSTITUTION_WORDS.en.list.history.columns.actor,
      at: STAFF_INSTITUTION_WORDS.en.list.history.columns.at,
    },
    requestPaths: {
      instagram: "Verification through Instagram",
      documents: "Verification through documents",
    },
    instagram: {
      openStep: "Open this Instagram profile",
      openName: (institutionName) => `Open the Instagram profile of ${institutionName}`,
      linkStep: "Make sure this link is in the bio",
      copyName: (institutionName) => `Copy the page link of ${institutionName}`,
      copied: "Link copied.",
      copyFailed: "Could not copy the link. Copy it by hand.",
    },
    senderLabel: "Sender",
    documentCountLabel: "Documents",
    sentLead: "Sent ",
    reviewButton: "Review",
    paidCompetitionLabel: "Paid competition",
    reportedCompetitionLabel: "Reported competition",
    tickDomainLabel: "Checkmark domain",
    ownerEmailDomainsLabel: "Organization email domain of the owner",
    waitingSinceLead: "Waiting since ",
    requireProofButton: REQUIRE_PROOF_BUTTON_EN,
    nameOkButton: NAME_OK_BUTTON_EN,
    revokeButton: STAFF_INSTITUTION_WORDS.en.list.tickDecisions.remove.title,
    proofDueLabel: "Proof deadline",
    reminderLabel: "Reminder",
    reminderSent: "Sent",
    sections: {
      requests: STAFF_FRAME_WORDS.en.queue.tabs.checkmark.requests,
      nameChecks: STAFF_FRAME_WORDS.en.queue.tabs.checkmark.nameChecks,
      runningProofs: STAFF_FRAME_WORDS.en.queue.tabs.checkmark.runningProofs,
    },
    emptyTitle: "The queue is empty",
    emptyDescription: "Nothing is waiting.",
    failedTitle: "The queue cannot be loaded yet",
    failedDescription: STAFF_INSTITUTION_WORDS.en.list.readFailedDescription,
    reloadButton: STAFF_INSTITUTION_WORDS.en.list.reloadButton,
    requestsOf: (institutionSlug) => `Checkmark request from ${institutionSlug}`,
    showAll: STAFF_INSTITUTION_WORDS.en.list.showAll,
    loadingName: "Loading verification queue",
    pagingName: "Checkmark queue pages",
  },
};
