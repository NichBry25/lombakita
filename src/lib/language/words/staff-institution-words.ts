import { NETWORK_ERROR_MESSAGE } from "@/lib/errors/error-copy";
import { VERIFICATION_REFUSAL_COPY } from "@/lib/institutions/verification-refusal-copy";
import { INSTITUTION_VERIFICATION_STATUS_LABELS } from "@/lib/institutions/verification-status-labels";
import type { InstitutionVerificationStatus } from "@/server/db/schema";
import type { TickPath } from "@/server/institution-verification/tick-transition";
import type { WordsByLanguage } from "../words";
import { COMPETITION_REFUSAL_WORDS } from "./competition-refusal-words";
import { DELETED_ACCOUNT_WORDS } from "./deleted-account-words";
import { ORGANIZATION_EMAIL_WORDS } from "./organization-email-words";
import { REPOST_REFUSAL_WORDS } from "./repost-refusal-words";
import { SHARED_REFUSAL_WORDS } from "./shared-refusal-words";
import { VERIFICATION_REFUSAL_WORDS } from "./verification-refusal-words";

type TickDecisionWords = {
  title: string;
  confirmTitle: (institutionName: string) => string;
  reasonLabel: string;
  reasonMissing: string;
  fallback: string;
  success: string;
};

type RenameRefusalCode =
  | "institution_rename_reason_required"
  | "institution_invalid_payload"
  | "institution_invalid_value"
  | "institution_slug_reserved"
  | "institution_display_name_reserved"
  | "institution_slug_conflicts_with_username"
  | "operator_actor_conflicted";

type ParticipantRemovalScope = "participant" | "team_member" | "team";

// The staff list of institutions, the domain watch and the log of removed participants.
type StaffInstitutionWords = {
  list: {
    heading: string;
    description: string;
    tableName: string;
    pagingName: string;
    searchLabel: string;
    searchPlaceholder: string;
    suggestionKind: string;
    sortLabel: string;
    sortOptions: { newest: string; name: string };
    filterLabel: string;
    allInstitutions: string;
    countLine: (total: number, searchedFor: string) => string;
    showAll: string;
    columns: {
      name: string;
      adminEmail: string;
      status: string;
      tickPath: string;
      createdAt: string;
      actions: string;
    };
    statusNames: Record<InstitutionVerificationStatus, string>;
    shortStatusNames: Record<InstitutionVerificationStatus, string>;
    badges: {
      checkmark: string;
      rejected: string;
      underReview: string;
      suspended: string;
      waiting: string;
    };
    tickPaths: Record<TickPath, string>;
    systemActor: string;
    history: {
      tableName: (institutionName: string) => string;
      columns: { from: string; to: string; reason: string; actor: string; at: string };
      empty: string;
    };
    openButton: string;
    openName: (institutionName: string) => string;
    renameName: (institutionName: string) => string;
    moreActionsName: (institutionName: string) => string;
    moreActions: string;
    moderationLink: string;
    openLog: string;
    closeLog: string;
    readFailedTitle: string;
    readFailedDescription: string;
    reloadButton: string;
    emptyTitle: string;
    emptyDescription: string;
    noMatchTitle: string;
    noMatchDescription: string;
    clearFilters: string;
    accessDenied: string;
    loadFailed: string;
    loadWentWrong: string;
    goBackButton: string;
    networkFailed: string;
    tickDecisions: { give: TickDecisionWords; remove: TickDecisionWords };
    removeTickWarning: string;
    rename: {
      title: string;
      nameLabel: string;
      slugLabel: string;
      reasonLabel: string;
      cancelButton: string;
      saveButton: string;
      fallback: string;
      success: string;
      refusals: Record<RenameRefusalCode, string>;
    };
    // The sentences of the verification refusals, keyed as the resolver of them keys them.
    verificationRefusals: Record<string, string>;
  };
  watch: {
    heading: string;
    description: string;
    emptyTitle: string;
    emptyDescription: string;
    failedMessage: string;
    failedTitle: string;
    failedDescription: string;
    moderationLink: string;
    pagingName: string;
    columns: {
      name: string;
      signInEmail: string;
      organizationEmail: string;
      domain: string;
      trustedSince: string;
      watchEndsAt: string;
    };
  };
  removalLog: {
    loadFailed: string;
    connectionFailed: string;
    emptyTitle: string;
    emptyDescription: string;
    failedTitle: string;
    failedDescription: string;
    reloadButton: string;
    listName: string;
    loadMoreButton: string;
    deletedAccount: string;
    scopes: Record<ParticipantRemovalScope, string>;
    facts: {
      organizer: string;
      removed: string;
      team: string;
      newCaptain: string;
      reason: string;
      at: string;
      undone: string;
    };
    undonePill: string;
  };
};

const REMOVE_TICK_ID = "Cabut centang";
const REMOVE_TICK_EN = "Remove checkmark";

const GIVE_TICK_ID = "Beri centang";
const GIVE_TICK_EN = "Give checkmark";

const ACTOR_CONFLICT_ID =
  "Anda tidak dapat mengambil tindakan atas institusi ini karena akun Anda pernah mengajukan verifikasi, diundang, atau menjadi anggota institusi tersebut.";
const ACTOR_CONFLICT_EN =
  "You cannot act on this institution because your account has requested its verification, been invited to it or been a member of it.";

export const STAFF_INSTITUTION_WORDS: WordsByLanguage<StaffInstitutionWords> = {
  id: {
    list: {
      heading: "Institusi",
      description: "Daftar institusi terdaftar dan jejak audit statusnya.",
      tableName: "Institusi",
      pagingName: "Halaman institusi",
      searchLabel: "Cari institusi",
      searchPlaceholder: "Nama atau slug institusi",
      suggestionKind: "Institusi",
      sortLabel: "Urutkan",
      sortOptions: { newest: "Terbaru bergabung", name: "Nama (A–Z)" },
      filterLabel: "Filter",
      allInstitutions: "Semua Institusi",
      countLine: (total, searchedFor) => `${total} institusi untuk “${searchedFor}”`,
      showAll: "Tampilkan semua",
      columns: {
        name: "Nama",
        adminEmail: "Admin",
        status: "Status",
        tickPath: "Jalur centang",
        createdAt: "Terdaftar",
        actions: "Aksi",
      },
      statusNames: INSTITUTION_VERIFICATION_STATUS_LABELS,
      shortStatusNames: {
        pending_verification: "Belum bercentang",
        under_review: "Ditinjau",
        verified: "Terverifikasi",
        rejected: "Ditolak",
      },
      badges: {
        checkmark: "Centang",
        rejected: "Ditolak",
        underReview: "Ditinjau",
        suspended: "Ditangguhkan",
        waiting: "Menunggu",
      },
      tickPaths: {
        domain: "Email organisasi",
        instagram: "Media sosial",
        documents: "Dokumen",
        staff: "Keputusan staf",
      },
      systemActor: "Sistem",
      history: {
        tableName: (institutionName) => `Riwayat status ${institutionName}`,
        columns: { from: "Dari", to: "Ke", reason: "Alasan", actor: "Aktor", at: "Waktu" },
        empty: "Belum ada log audit.",
      },
      openButton: "Buka",
      openName: (institutionName) => `Buka institusi ${institutionName}`,
      renameName: (institutionName) => `Ubah nama ${institutionName}`,
      moreActionsName: (institutionName) => `Aksi lainnya untuk ${institutionName}`,
      moreActions: "Aksi lainnya",
      moderationLink: "Moderasi",
      openLog: "Lihat log",
      closeLog: "Tutup log",
      readFailedTitle: "Daftar institusi belum dapat dimuat",
      readFailedDescription: "Muat ulang untuk mencoba lagi.",
      reloadButton: "Muat ulang",
      emptyTitle: "Belum ada institusi",
      emptyDescription: "Institusi yang mendaftar akan muncul di sini.",
      noMatchTitle: "Belum ada institusi yang cocok",
      noMatchDescription: "Ubah pencarian atau filter status untuk melihat institusi lainnya.",
      clearFilters: "Bersihkan filter",
      accessDenied: "Akses ditolak. Halaman ini hanya untuk tim Platform Operations.",
      loadFailed: "Gagal memuat data institusi.",
      loadWentWrong: "Terjadi kesalahan saat memuat data.",
      goBackButton: "Batal",
      networkFailed: NETWORK_ERROR_MESSAGE,
      tickDecisions: {
        give: {
          title: GIVE_TICK_ID,
          confirmTitle: (institutionName) => `${GIVE_TICK_ID} ${institutionName}?`,
          reasonLabel: "Alasan memberi centang",
          reasonMissing: "Alasan memberi centang wajib diisi.",
          fallback: "Centang gagal diberikan. Coba lagi.",
          success: "Centang diberikan.",
        },
        remove: {
          title: REMOVE_TICK_ID,
          confirmTitle: (institutionName) => `${REMOVE_TICK_ID} ${institutionName}?`,
          reasonLabel: "Alasan pencabutan",
          reasonMissing: "Alasan pencabutan wajib diisi.",
          fallback: "Centang gagal dicabut. Coba lagi.",
          success: "Centang dicabut.",
        },
      },
      removeTickWarning:
        "Institusi ini akan kehilangan status terverifikasi, dan pemiliknya dapat mengajukan dokumen baru. Lomba yang sudah terbit tidak ikut dicabut. Gunakan penangguhan jika institusi ini harus dihentikan operasinya.",
      rename: {
        title: "Ubah nama",
        nameLabel: "Nama",
        slugLabel: "Alamat",
        reasonLabel: "Alasan",
        cancelButton: "Batal",
        saveButton: "Simpan",
        fallback: "Nama gagal diubah. Coba lagi.",
        success: "Perubahan disimpan.",
        refusals: {
          institution_rename_reason_required:
            VERIFICATION_REFUSAL_COPY.verification_reason_required!,
          institution_invalid_payload: VERIFICATION_REFUSAL_COPY.invalid_payload!,
          institution_invalid_value: "Periksa nama dan alamat lalu coba lagi.",
          institution_slug_reserved: "Alamat ini tidak dapat digunakan. Pilih alamat lain.",
          institution_display_name_reserved: "Nama ini tidak dapat digunakan. Pilih nama lain.",
          institution_slug_conflicts_with_username:
            "Alamat ini sudah dipakai sebagai username. Pilih alamat lain.",
          operator_actor_conflicted: ACTOR_CONFLICT_ID,
        },
      },
      verificationRefusals: {
        ...SHARED_REFUSAL_WORDS.id.refusals,
        ...VERIFICATION_REFUSAL_COPY,
      },
    },
    watch: {
      heading: "Pantauan domain",
      description:
        "Akun yang menjadi tepercaya lewat domain organisasi yang dalam 90 hari terakhir memiliki penyelenggara yang status tepercayanya dicabut. Akun ini tetap langsung tayang. Periksa bila perlu.",
      emptyTitle: "Pantauan sudah bersih",
      emptyDescription: "Tidak ada akun baru di domain yang sedang dipantau.",
      failedMessage: "Daftar pantauan belum dapat dimuat. Muat ulang halaman.",
      failedTitle: "Daftar pantauan belum dapat dimuat",
      failedDescription: "Muat ulang halaman.",
      moderationLink: "Buka di konsol moderasi",
      pagingName: "Halaman pantauan domain",
      columns: {
        name: "Nama",
        signInEmail: "Email akun",
        organizationEmail: "Email organisasi",
        domain: "Domain",
        trustedSince: "Tepercaya sejak",
        watchEndsAt: "Pantauan berakhir",
      },
    },
    removalLog: {
      loadFailed: "Gagal memuat log penghapusan peserta.",
      connectionFailed: "Gagal memuat log karena gangguan koneksi.",
      emptyTitle: "Belum ada penghapusan",
      emptyDescription: "Belum ada penghapusan peserta di lomba ini.",
      failedTitle: "Log belum dapat dimuat",
      failedDescription: "Muat ulang untuk mencoba lagi.",
      reloadButton: "Muat ulang",
      listName: "Penghapusan peserta",
      loadMoreButton: "Muat lebih banyak",
      deletedAccount: DELETED_ACCOUNT_WORDS.id.name,
      scopes: { participant: "Peserta", team_member: "Anggota tim", team: "Seluruh tim" },
      facts: {
        organizer: "Penyelenggara",
        removed: "Dihapus",
        team: "Tim",
        newCaptain: "Kapten baru",
        reason: "Alasan",
        at: "Waktu",
        undone: "Dibatalkan",
      },
      undonePill: "Dibatalkan",
    },
  },
  en: {
    list: {
      heading: "Institutions",
      description: "The list of registered institutions and the audit trail of their status.",
      tableName: "Institutions",
      pagingName: "Institution pages",
      searchLabel: "Search institutions",
      searchPlaceholder: "Institution name or slug",
      suggestionKind: "Institution",
      sortLabel: "Sort",
      sortOptions: { newest: "Newest to join", name: "Name (A to Z)" },
      filterLabel: "Filter",
      allInstitutions: "All institutions",
      countLine: (total, searchedFor) =>
        `${total} ${total === 1 ? "institution" : "institutions"} for “${searchedFor}”`,
      showAll: "Show all",
      columns: {
        name: "Name",
        adminEmail: "Admin",
        status: "Status",
        tickPath: "Checkmark path",
        createdAt: "Registered",
        actions: "Actions",
      },
      statusNames: {
        pending_verification: "Waiting for verification",
        under_review: "Being reviewed",
        verified: "Verified",
        rejected: "Rejected",
      },
      shortStatusNames: {
        pending_verification: "No checkmark yet",
        under_review: "Under review",
        verified: "Verified",
        rejected: "Rejected",
      },
      badges: {
        checkmark: "Checkmark",
        rejected: "Rejected",
        underReview: "Under review",
        suspended: "Suspended",
        waiting: "Waiting",
      },
      tickPaths: {
        domain: ORGANIZATION_EMAIL_WORDS.en.fieldLabel,
        instagram: "Social media",
        documents: "Documents",
        staff: "Staff decision",
      },
      systemActor: "System",
      history: {
        tableName: (institutionName) => `Status history of ${institutionName}`,
        columns: { from: "From", to: "To", reason: "Reason", actor: "Actor", at: "Time" },
        empty: "No audit log yet.",
      },
      openButton: "Open",
      openName: (institutionName) => `Open institution ${institutionName}`,
      renameName: (institutionName) => `Change the name of ${institutionName}`,
      moreActionsName: (institutionName) => `More actions for ${institutionName}`,
      moreActions: "More actions",
      moderationLink: "Moderation",
      openLog: "View log",
      closeLog: "Close log",
      readFailedTitle: "The institution list cannot be loaded yet",
      readFailedDescription: "Reload to try again.",
      reloadButton: "Reload",
      emptyTitle: "No institutions yet",
      emptyDescription: "Institutions that register appear here.",
      noMatchTitle: "No matching institutions yet",
      noMatchDescription: "Change the search or the status filter to see other institutions.",
      clearFilters: "Clear filters",
      accessDenied: "Access denied. This page is only for the Platform Operations team.",
      loadFailed: "Could not load the institution data.",
      loadWentWrong: "Something went wrong while loading the data.",
      goBackButton: "Go back",
      networkFailed: COMPETITION_REFUSAL_WORDS.en.requestNotSent,
      tickDecisions: {
        give: {
          title: GIVE_TICK_EN,
          confirmTitle: (institutionName) => `Give ${institutionName} the checkmark?`,
          reasonLabel: "Reason for giving the checkmark",
          reasonMissing: "A reason for giving the checkmark is required.",
          fallback: "Could not give the checkmark. Try again.",
          success: "Checkmark given.",
        },
        remove: {
          title: REMOVE_TICK_EN,
          confirmTitle: (institutionName) => `Remove the checkmark from ${institutionName}?`,
          reasonLabel: "Reason for removal",
          reasonMissing: "A reason for removal is required.",
          fallback: "Could not remove the checkmark. Try again.",
          success: "Checkmark removed.",
        },
      },
      removeTickWarning:
        "This institution will lose its verified status, and its owner can send new documents. Competitions that are already published stay published. Use a suspension if this institution has to stop operating.",
      rename: {
        title: "Change name",
        nameLabel: "Name",
        slugLabel: "Address",
        reasonLabel: "Reason",
        cancelButton: "Cancel",
        saveButton: "Save",
        fallback: "Could not change the name. Try again.",
        success: "Changes saved.",
        refusals: {
          institution_rename_reason_required: "A reason is required.",
          institution_invalid_payload: VERIFICATION_REFUSAL_WORDS.en.refusals.invalid_payload,
          institution_invalid_value: "Check the name and the address, then try again.",
          institution_slug_reserved: "This address cannot be used. Choose another address.",
          institution_display_name_reserved: "This name cannot be used. Choose another name.",
          institution_slug_conflicts_with_username:
            "This address is already used as a username. Choose another address.",
          operator_actor_conflicted: ACTOR_CONFLICT_EN,
        },
      },
      verificationRefusals: {
        ...SHARED_REFUSAL_WORDS.en.refusals,
        operator_actor_conflicted:
          "You cannot decide the verification of this institution because your account has requested its verification, been invited to it or been a member of it.",
        operator_actor_not_found: REPOST_REFUSAL_WORDS.en.refusals.operator_actor_not_found,
        operator_actor_not_platform_ops:
          REPOST_REFUSAL_WORDS.en.refusals.operator_actor_not_platform_ops,
        operator_actor_suspended: REPOST_REFUSAL_WORDS.en.refusals.operator_actor_suspended,
        invalid_payload: VERIFICATION_REFUSAL_WORDS.en.refusals.invalid_payload,
        verification_invalid_payload: VERIFICATION_REFUSAL_WORDS.en.refusals.invalid_payload,
        verification_reason_required: "A reason is required.",
        institution_tick_request_waiting:
          "A checkmark request of this institution is still waiting. Decide that request in the Checkmark queue.",
        verification_not_found: "The institution was not found. Reload the page, then try again.",
        institution_not_found: "The institution was not found. Reload the page, then try again.",
        institution_verification_not_applicable:
          "A personal institution has no document verification to review.",
        verification_invalid_transition:
          "This verification status cannot be changed to that choice. Reload the page to see the latest status.",
        verification_transition_conflict:
          "The verification status has already changed. Reload the page, then try again.",
        submission_not_found: "The request was not found. Reload the page, then try again.",
        submission_already_reviewed:
          "This request has already been reviewed. Reload the page to see the result.",
        "institution_tick_closed_needs_documents:staff":
          VERIFICATION_REFUSAL_WORDS.en.closures.staff,
        "institution_tick_closed_needs_documents:automatic":
          VERIFICATION_REFUSAL_WORDS.en.closures.automatic,
        "institution_tick_path_a_closed:staff": VERIFICATION_REFUSAL_WORDS.en.closures.staff,
        "institution_tick_path_a_closed:automatic":
          VERIFICATION_REFUSAL_WORDS.en.closures.automatic,
        institution_tick_live_paid_competition:
          "This institution has a published paid competition, so the checkmark can only be earned again through documents, so that staff check its name.",
        institution_name_proof_needs_documents:
          VERIFICATION_REFUSAL_WORDS.en.refusals.institution_name_proof_needs_documents,
        institution_name_check_reason_required:
          "Write the reason for accepting this name, because a name proof is running.",
        institution_name_check_not_applicable:
          "The name of this institution no longer needs to be checked. Reload the page to see the latest queue.",
        institution_name_proof_running:
          "The name proof of this institution is already running. Reload the page to see the latest queue.",
        institution_name_check_reason_invalid: "Enter a reason, up to 1,000 characters.",
      },
    },
    watch: {
      heading: "Domain watch",
      description:
        "Accounts that became trusted through an organization domain that in the last 90 days had an organizer whose trusted status was removed. These accounts still go live right away. Check them if needed.",
      emptyTitle: "The watch is clear",
      emptyDescription: "There are no new accounts on the domains being watched.",
      failedMessage: "The watch list cannot be loaded yet. Reload the page.",
      failedTitle: "The watch list cannot be loaded yet",
      failedDescription: "Reload the page.",
      moderationLink: "Open in the moderation console",
      pagingName: "Domain watch pages",
      columns: {
        name: "Name",
        signInEmail: "Account email",
        organizationEmail: ORGANIZATION_EMAIL_WORDS.en.fieldLabel,
        domain: "Domain",
        trustedSince: "Trusted since",
        watchEndsAt: "Watch ends",
      },
    },
    removalLog: {
      loadFailed: "Could not load the participant removal log.",
      connectionFailed: "Could not load the log because of a connection problem.",
      emptyTitle: "No removals yet",
      emptyDescription: "No participants have been removed from this competition yet.",
      failedTitle: "The log cannot be loaded yet",
      failedDescription: "Reload to try again.",
      reloadButton: "Reload",
      listName: "Participant removals",
      loadMoreButton: "Load more",
      deletedAccount: DELETED_ACCOUNT_WORDS.en.name,
      scopes: { participant: "Participant", team_member: "Team member", team: "Whole team" },
      facts: {
        organizer: "Organizer",
        removed: "Removed",
        team: "Team",
        newCaptain: "New captain",
        reason: "Reason",
        at: "Time",
        undone: "Undone",
      },
      undonePill: "Undone",
    },
  },
};
