import { REVIEW_STATUS_LABELS } from "@/app/institution/[institutionSlug]/(workspace)/competitions/[competitionSlug]/participants/review-status-labels";
import type { CompetitionRegistrationReviewStatus } from "@/server/db/schema";
import type { WordsByLanguage } from "../words";
import { INSTITUTION_FRAME_WORDS } from "./institution-frame-words";

type AuditEventCode =
  | "member.role_changed"
  | "member.removed"
  | "participant.removed"
  | "participant.removal_undone"
  | "result_published"
  | "result_unpublished"
  | "review_status_changed"
  | "submission.file_accessed"
  | "payment_proof.file_accessed"
  | "document_request.created"
  | "document_request.reviewed"
  | "document_request.deadline_extended"
  | "document_request.cancelled"
  | "document_request.file_accessed"
  | "repost.created"
  | "repost.updated"
  | "repost.published"
  | "repost.taken_down"
  | "repost.draft_deleted"
  | "repost.image_attached"
  | "repost.image_removed"
  | "repost.images_reordered"
  | "repost.guidebook_attached"
  | "repost.claimed"
  | "host_check.withdrawn";

type AuditLogWords = {
  eventNames: Record<AuditEventCode, string>;
  documentVerdicts: Record<"accept" | "reject", string>;
  reviewStatuses: Record<CompetitionRegistrationReviewStatus, string>;
  roleChange: (fromRoleName: string, toRoleName: string) => string;
  removedRole: (roleName: string) => string;
  publishedResult: (resultLabel: string) => string;
  notesUpdated: string;
  // The summaries of the two events whose metadata holds ids only.
  repostClaimed: string;
  checkRequestWithdrawn: string;
  newReviewStatus: (statusName: string) => string;
  fileVersion: (fileName: string, version: number) => string;
  proofAttempt: (attemptNumber: number) => string;
  // The date follows the lead.
  newDeadlineLead: string;
  removedFrom: (participantNames: string, competitionTitle: string) => string;
  title: string;
  history: (institutionName: string) => string;
  columns: { event: string; actor: string; summary: string; time: string; actions: string };
  viewData: string;
  hiddenFromEntrant: string;
  noMatchTitle: string;
  emptyTitle: string;
  noMatchDescription: string;
  emptyDescription: string;
  clearFilters: string;
  entryCount: (count: number) => string;
  pagingName: string;
  searchLabel: string;
  searchPlaceholder: string;
  allEvents: string;
  matchCount: (count: number) => string;
  showAll: string;
  timeFilterName: string;
  fromLabel: string;
  toLabel: string;
  clearDates: string;
  apply: string;
  actorFilterName: string;
  actorSearchLabel: string;
  allActors: string;
  noActorMatch: string;
};

export const AUDIT_LOG_WORDS: WordsByLanguage<AuditLogWords> = {
  id: {
    eventNames: {
      "member.role_changed": "Peran anggota diubah",
      "member.removed": "Anggota dihapus",
      "participant.removed": "Peserta dihapus",
      "participant.removal_undone": "Penghapusan peserta dibatalkan",
      result_published: "Hasil dipublikasikan",
      result_unpublished: "Publikasi hasil dibatalkan",
      review_status_changed: "Catatan diperbarui",
      "submission.file_accessed": "Berkas karya dibuka",
      "payment_proof.file_accessed": "Bukti pembayaran dibuka",
      "document_request.created": "Permintaan dokumen dibuat",
      "document_request.reviewed": "Permintaan dokumen ditinjau",
      "document_request.deadline_extended": "Tenggat permintaan diperpanjang",
      "document_request.cancelled": "Permintaan dokumen dibatalkan",
      "document_request.file_accessed": "Berkas permintaan dokumen dibuka",
      "repost.created": "Repost dibuat",
      "repost.updated": "Repost diubah",
      "repost.published": "Repost ditayangkan",
      "repost.taken_down": "Repost diturunkan",
      "repost.draft_deleted": "Draf repost dihapus",
      "repost.image_attached": "Gambar repost ditambahkan",
      "repost.image_removed": "Gambar repost dihapus",
      "repost.images_reordered": "Urutan gambar repost diubah",
      "repost.guidebook_attached": "Buku panduan repost ditambahkan",
      "repost.claimed": "Repost diklaim",
      "host_check.withdrawn": "Permintaan pemeriksaan ditarik",
    },
    documentVerdicts: { accept: "Diterima", reject: "Ditolak" },
    reviewStatuses: REVIEW_STATUS_LABELS,
    roleChange: (fromRoleName, toRoleName) => `${fromRoleName} menjadi ${toRoleName}`,
    removedRole: (roleName) => `Peran saat dihapus: ${roleName}`,
    publishedResult: (resultLabel) => `Hasil: ${resultLabel}`,
    notesUpdated: "Catatan diperbarui",
    repostClaimed: "Klaim penyelenggara atas repost ini disetujui.",
    checkRequestWithdrawn: "Draf lomba bisa diubah lagi.",
    newReviewStatus: (statusName) => `Status baru: ${statusName}`,
    fileVersion: (fileName, version) => `${fileName}, versi ${version}`,
    proofAttempt: (attemptNumber) => `Percobaan ${attemptNumber}`,
    newDeadlineLead: "Tenggat baru ",
    removedFrom: (participantNames, competitionTitle) =>
      `${participantNames} dari ${competitionTitle}`,
    title: INSTITUTION_FRAME_WORDS.id.sections["audit-log"].label,
    history: (institutionName) =>
      `Riwayat perubahan penting untuk ${institutionName}, diurutkan dari yang terbaru.`,
    columns: {
      event: "Peristiwa",
      actor: "Aktor",
      summary: "Ringkasan",
      time: "Waktu",
      actions: "Tindakan",
    },
    viewData: "Lihat data",
    hiddenFromEntrant: "Disembunyikan karena Anda terdaftar di lomba ini.",
    noMatchTitle: "Tidak ada entri yang cocok",
    emptyTitle: "Belum ada entri audit",
    noMatchDescription: "Coba kata kunci lain atau longgarkan filternya.",
    emptyDescription: "Tindakan administratif dan perubahan penting akan muncul di sini.",
    clearFilters: "Bersihkan filter",
    entryCount: (count) => `${count} entri tercatat`,
    pagingName: "Halaman log audit",
    searchLabel: "Cari",
    searchPlaceholder: "Nama peristiwa atau aktor",
    allEvents: "Semua",
    matchCount: (count) => `${count} entri cocok`,
    showAll: "Tampilkan semua",
    timeFilterName: "Saring waktu",
    fromLabel: "Dari",
    toLabel: "Sampai",
    clearDates: "Hapus",
    apply: "Terapkan",
    actorFilterName: "Saring aktor",
    actorSearchLabel: "Cari aktor",
    allActors: "Semua aktor",
    noActorMatch: "Tidak ada aktor yang cocok.",
  },
  en: {
    eventNames: {
      "member.role_changed": "Member role changed",
      "member.removed": "Member removed",
      "participant.removed": "Participant removed",
      "participant.removal_undone": "Participant removal undone",
      result_published: "Result published",
      result_unpublished: "Result unpublished",
      review_status_changed: "Notes updated",
      "submission.file_accessed": "Submission file opened",
      "payment_proof.file_accessed": "Proof of transfer opened",
      "document_request.created": "Document request created",
      "document_request.reviewed": "Document request reviewed",
      "document_request.deadline_extended": "Request deadline extended",
      "document_request.cancelled": "Document request canceled",
      "document_request.file_accessed": "Document request file opened",
      "repost.created": "Repost created",
      "repost.updated": "Repost changed",
      "repost.published": "Repost published",
      "repost.taken_down": "Repost taken down",
      "repost.draft_deleted": "Repost draft deleted",
      "repost.image_attached": "Repost image added",
      "repost.image_removed": "Repost image deleted",
      "repost.images_reordered": "Order of repost images changed",
      "repost.guidebook_attached": "Repost guidebook added",
      "repost.claimed": "Repost claimed",
      "host_check.withdrawn": "Check request withdrawn",
    },
    documentVerdicts: { accept: "Accepted", reject: "Rejected" },
    reviewStatuses: {
      pending_review: "Waiting for review",
      under_review: "Under review",
      shortlisted: "Shortlisted",
      rejected: "Rejected",
    },
    roleChange: (fromRoleName, toRoleName) => `${fromRoleName} to ${toRoleName}`,
    removedRole: (roleName) => `Role when removed: ${roleName}`,
    publishedResult: (resultLabel) => `Result: ${resultLabel}`,
    notesUpdated: "Notes updated",
    repostClaimed: "The organizer's claim on this repost was approved.",
    checkRequestWithdrawn: "The competition draft can be edited again.",
    newReviewStatus: (statusName) => `New status: ${statusName}`,
    fileVersion: (fileName, version) => `${fileName}, version ${version}`,
    proofAttempt: (attemptNumber) => `Attempt ${attemptNumber}`,
    newDeadlineLead: "New deadline ",
    removedFrom: (participantNames, competitionTitle) =>
      `${participantNames} from ${competitionTitle}`,
    title: INSTITUTION_FRAME_WORDS.en.sections["audit-log"].label,
    history: (institutionName) =>
      `History of important changes for ${institutionName}, newest first.`,
    columns: {
      event: "Event",
      actor: "Actor",
      summary: "Summary",
      time: "Time",
      actions: "Actions",
    },
    viewData: "View data",
    hiddenFromEntrant: "Hidden because you are registered for this competition.",
    noMatchTitle: "No matching entries",
    emptyTitle: "No audit entries yet",
    noMatchDescription: "Try another keyword or loosen the filters.",
    emptyDescription: "Administrative actions and important changes will appear here.",
    clearFilters: "Clear filters",
    entryCount: (count) => (count === 1 ? "1 entry recorded" : `${count} entries recorded`),
    pagingName: "Audit log pages",
    searchLabel: "Search",
    searchPlaceholder: "Event or actor name",
    allEvents: "All",
    matchCount: (count) => (count === 1 ? "1 matching entry" : `${count} matching entries`),
    showAll: "Show all",
    timeFilterName: "Filter by time",
    fromLabel: "From",
    toLabel: "To",
    clearDates: "Clear",
    apply: "Apply",
    actorFilterName: "Filter by actor",
    actorSearchLabel: "Search actors",
    allActors: "All actors",
    noActorMatch: "No matching actors.",
  },
};
