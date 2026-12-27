import { SUSPENDED_WORKSPACE_EXPORTS_MESSAGE } from "@/lib/competitions/competition-freeze-copy";
import type { WordsByLanguage } from "../words";
import { PROOF_CHECK_WORDS } from "./proof-check-words";
import { RESULT_FORM_WORDS } from "./result-form-words";
import { ROLE_LABEL_WORDS } from "./role-label-words";

// The list of participants, its filters and exports, and the heading of the page of one.
type ParticipantListWords = {
  heading: (competitionTitle: string) => string;
  subLine: string;
  branchSubLine: (branchTitle: string, competitionTitle: string) => string;
  entrantBranchSubLine: (branchTitle: string, competitionTitle: string) => string;
  unnamedParticipant: string;
  registrationStatuses: Record<"confirmed" | "cancelled" | "removed", string>;
  participantTypes: Record<"individual" | "team", string>;
  paymentStates: Record<"paid" | "unpaid", string>;
  submissionStates: Record<"none" | "uploaded", string>;
  participantColumn: string;
  typeName: string;
  statusName: string;
  membersColumn: string;
  submissionColumn: string;
  notesName: string;
  documentsName: string;
  registeredColumn: string;
  paymentName: string;
  reviewRegistrationName: (participantName: string) => string;
  teamMembersName: (teamName: string) => string;
  summary: { name: string; total: string; withSubmission: string };
  exports: {
    name: string;
    registrants: string;
    submissions: string;
    results: string;
    failed: string;
    withheld: string;
  };
  paymentsLink: string;
  listName: string;
  tableName: string;
  pagingName: string;
  participantCount: (count: number) => string;
  emptyTitle: string;
  emptyDescription: string;
  noMatchTitle: string;
  noMatchDescription: string;
  clearFilters: string;
  searchName: string;
  searchPlaceholder: string;
  searchButton: string;
  allFilter: string;
  missingDocumentsFilter: string;
  unmetDocuments: { heading: string; beforeStart: string; afterStart: string };
  teamMembers: {
    captainSuffix: string;
    invitedByEmail: string;
    notJoined: (username: string) => string;
  };
  detail: { title: string; subLine: string };
};

export const PARTICIPANT_LIST_WORDS: WordsByLanguage<ParticipantListWords> = {
  id: {
    heading: (competitionTitle) => `Peserta ${competitionTitle}`,
    subLine: "Tinjau pendaftaran, karya, dan hasil.",
    branchSubLine: (branchTitle, competitionTitle) =>
      `Cabang ${branchTitle} di ${competitionTitle}. Tinjau pendaftaran, karya, dan hasil.`,
    entrantBranchSubLine: (branchTitle, competitionTitle) =>
      `Cabang ${branchTitle} di ${competitionTitle}.`,
    unnamedParticipant: "Peserta",
    registrationStatuses: {
      confirmed: "Dikonfirmasi",
      cancelled: "Dibatalkan",
      removed: "Dihapus",
    },
    participantTypes: { individual: "Individu", team: "Tim" },
    paymentStates: { paid: "Sudah bayar", unpaid: "Belum bayar" },
    submissionStates: {
      none: "Tidak ada",
      uploaded: RESULT_FORM_WORDS.id.submission.uploadedStatus,
    },
    participantColumn: "Peserta",
    typeName: "Tipe",
    statusName: "Status",
    membersColumn: "Anggota",
    submissionColumn: "Karya",
    notesName: "Catatan",
    documentsName: "Dokumen",
    registeredColumn: "Terdaftar",
    paymentName: "Pembayaran",
    reviewRegistrationName: (participantName) => `Tinjau pendaftaran ${participantName}`,
    teamMembersName: (teamName) => `Daftar anggota ${teamName}`,
    summary: { name: "Ringkasan peserta", total: "Total", withSubmission: "Ada karya" },
    exports: {
      name: "Ekspor",
      registrants: "Pendaftar",
      submissions: "Karya",
      results: "Hasil",
      failed: "Gagal mengunduh ekspor. Coba lagi.",
      withheld: SUSPENDED_WORKSPACE_EXPORTS_MESSAGE,
    },
    paymentsLink: PROOF_CHECK_WORDS.id.title,
    listName: "Daftar peserta",
    tableName: "Peserta",
    pagingName: "Halaman peserta",
    participantCount: (count) => `${count} peserta`,
    emptyTitle: "Belum ada peserta",
    emptyDescription: "Peserta akan muncul di sini setelah ada yang mendaftar.",
    noMatchTitle: "Belum ada peserta yang cocok",
    noMatchDescription: "Coba ubah pencarian atau filter untuk melihat peserta lain.",
    clearFilters: "Bersihkan filter",
    searchName: "Cari peserta",
    searchPlaceholder: "Cari nama peserta atau tim…",
    searchButton: "Cari",
    allFilter: "Semua",
    missingDocumentsFilter: "Dokumen kurang",
    unmetDocuments: {
      heading: "Dokumen belum terpenuhi",
      beforeStart: "Hapus peserta yang belum memenuhi dokumen sebelum acara dimulai.",
      afterStart: "Acara sudah dimulai. Peserta tidak dapat dihapus lagi.",
    },
    teamMembers: {
      captainSuffix: ` (${ROLE_LABEL_WORDS.id.team.captain})`,
      invitedByEmail: "Undangan ke email, belum punya akun",
      notJoined: (username) => `${username} (belum bergabung)`,
    },
    detail: {
      title: "Detail peserta",
      subLine: "Catatan internal tidak terlihat oleh peserta.",
    },
  },
  en: {
    heading: (competitionTitle) => `Participants of ${competitionTitle}`,
    subLine: "Review registrations, submissions and results.",
    branchSubLine: (branchTitle, competitionTitle) =>
      `Branch ${branchTitle} in ${competitionTitle}. Review registrations, submissions and results.`,
    entrantBranchSubLine: (branchTitle, competitionTitle) =>
      `Branch ${branchTitle} in ${competitionTitle}.`,
    unnamedParticipant: "Participant",
    registrationStatuses: {
      confirmed: "Confirmed",
      cancelled: "Canceled",
      removed: "Removed",
    },
    participantTypes: { individual: "Individual", team: "Team" },
    paymentStates: { paid: "Paid", unpaid: "Not paid" },
    submissionStates: {
      none: "None",
      uploaded: RESULT_FORM_WORDS.en.submission.uploadedStatus,
    },
    participantColumn: "Participant",
    typeName: "Type",
    statusName: "Status",
    membersColumn: "Members",
    submissionColumn: "Submission",
    notesName: "Notes",
    documentsName: "Documents",
    registeredColumn: "Registered",
    paymentName: "Payment",
    reviewRegistrationName: (participantName) => `Review the registration of ${participantName}`,
    teamMembersName: (teamName) => `Members of ${teamName}`,
    summary: { name: "Participant summary", total: "Total", withSubmission: "With a submission" },
    exports: {
      name: "Export",
      registrants: "Registered participants",
      submissions: "Submissions",
      results: "Results",
      failed: "Could not download the export. Try again.",
      withheld: "Data export is not available while the institution is suspended.",
    },
    paymentsLink: PROOF_CHECK_WORDS.en.title,
    listName: "Participant list",
    tableName: "Participants",
    pagingName: "Participant pages",
    participantCount: (count) => (count === 1 ? "1 participant" : `${count} participants`),
    emptyTitle: "No participants yet",
    emptyDescription: "Participants will appear here after someone registers.",
    noMatchTitle: "No matching participants yet",
    noMatchDescription: "Try changing the search or the filters to see other participants.",
    clearFilters: "Clear filters",
    searchName: "Search participants",
    searchPlaceholder: "Search participant or team name…",
    searchButton: "Search",
    allFilter: "All",
    missingDocumentsFilter: "Missing documents",
    unmetDocuments: {
      heading: "Documents not yet accepted",
      beforeStart:
        "Check these documents, then remove participants who do not meet the requirements before the event starts.",
      afterStart: "The event has started. Participants can no longer be removed.",
    },
    teamMembers: {
      captainSuffix: ` (${ROLE_LABEL_WORDS.en.team.captain})`,
      invitedByEmail: "Invited by email, no account yet",
      notJoined: (username) => `${username} (not joined yet)`,
    },
    detail: {
      title: "Participant details",
      subLine: "Participants cannot see internal notes.",
    },
  },
};
