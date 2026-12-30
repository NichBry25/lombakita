import { ORGANIZER_COMPETITION_FROZEN_MESSAGE } from "@/lib/competitions/competition-freeze-copy";
import { NETWORK_ERROR_MESSAGE } from "@/lib/errors/error-copy";
import type { WordsByLanguage } from "../words";
import { COMPETITION_ACTION_WORDS } from "./competition-action-words";
import { COMPETITION_PAGE_WORDS } from "./competition-page-words";
import { COMPETITION_REFUSAL_WORDS } from "./competition-refusal-words";
import { COMPETITION_TIMELINE_WORDS } from "./competition-timeline-words";
import { INSTITUTION_FRAME_WORDS } from "./institution-frame-words";
import { PROOF_CHECK_WORDS } from "./proof-check-words";
import { PUBLISH_WORDS } from "./publish-words";
import { REGISTRATION_PAGE_WORDS } from "./registration-page-words";
import { RESULT_FORM_WORDS } from "./result-form-words";

type LoadRefusalCode = "competition_not_found" | "forbidden";

type DeleteRefusalCode = "competition_not_found" | "forbidden" | "competition_delete_not_allowed";

type DecisionRefusalCode =
  | "competition_not_found"
  | "forbidden"
  | "competition_already_cancelled"
  | "competition_frozen"
  | "competition_participation_decision_blocked_trust_removed"
  | "competition_invalid_payload"
  | "competition_participation_decision_unavailable"
  | "competition_participation_not_configured";

type ConfirmDialog = { title: string; body: string };

type OrganizerCompetitionPageWords = {
  networkFailed: string;
  // The action of a pop-up that ends or deletes something, and of any other pop-up.
  goBack: string;
  cancel: string;
  page: {
    loadingName: string;
    notFoundTitle: string;
    notFoundDescription: string;
    backToList: string;
    listName: string;
    canceledPill: string;
    underReviewPill: string;
    publicLinkLabel: string;
    copyLinkName: string;
    linkCopied: string;
    linkCopyFailed: string;
    viewPageLink: string;
    publishedLead: string;
    timelineHeading: string;
    editName: string;
    noDates: string;
    branchesHeading: string;
    canceled: string;
    statusActionsHeading: string;
    deleteButton: string;
    deleting: string;
    deleteDialog: {
      title: string;
      body: (competitionTitle: string) => string;
    };
    proceedDialog: ConfirmDialog;
    cancelDialog: ConfirmDialog;
    loadRefusals: Record<LoadRefusalCode, string>;
    loadFailed: string;
    deleteRefusals: Record<DeleteRefusalCode, string>;
    deleteFailed: string;
  };
  entries: {
    count: (entries: number) => string;
    ofMinimum: (minimum: number) => string;
    countingRule: string;
    proceedButton: string;
    cancelCompetitionButton: string;
    cancelBranchButton: string;
  };
  branchCard: {
    onlyBranchName: string;
    paymentsLink: string;
    paymentsName: (branchTitle: string) => string;
    manageBranchLink: string;
    manageLink: string;
    closeTerm: string;
    entrantsTerm: string;
    unpaidTerm: string;
    missingDocumentsTerm: string;
    publishedResultsTerm: string;
  };
  decision: {
    refusals: Record<DecisionRefusalCode, string>;
    failed: string;
    branchProceeded: string;
    branchCanceled: string;
    lastBranchCanceled: string;
    competitionProceeded: string;
    competitionCanceled: string;
    proceedDialog: ConfirmDialog;
    cancelDialog: ConfirmDialog;
    proceedBranchDialog: { title: string; body: (branchTitle: string) => string };
    cancelBranchDialog: { title: string; body: (branchTitle: string) => string };
  };
  results: {
    categoryNotFound: string;
    publishFailed: string;
    // What the button shows for the refusal to a host who holds an entry.
    actorIsEntrant: (routeSentence: string) => string;
    nothingToPublish: string;
    published: (count: number) => string;
    skipped: (count: number) => string;
    publishAllTitle: string;
    publishAllBody: string;
    publishBranchTitle: string;
    publishBranchBody: (branchTitle: string) => string;
    publishButton: string;
    publishAllButton: string;
  };
  guidelines: {
    heading: string;
    shortLine: string;
    guideLink: string;
  };
};

export const ORGANIZER_COMPETITION_PAGE_WORDS: WordsByLanguage<OrganizerCompetitionPageWords> = {
  id: {
    networkFailed: NETWORK_ERROR_MESSAGE,
    goBack: "Batal",
    cancel: "Batal",
    page: {
      loadingName: "Memuat lomba",
      notFoundTitle: "Lomba tidak ditemukan",
      notFoundDescription: "Data lomba tidak dapat dimuat.",
      backToList: "Kembali ke daftar",
      listName: INSTITUTION_FRAME_WORDS.id.sections.competitions.label,
      canceledPill: "Dibatalkan",
      underReviewPill: COMPETITION_PAGE_WORDS.id.underReviewTitle,
      publicLinkLabel: "Tautan publik",
      copyLinkName: "Salin tautan",
      linkCopied: COMPETITION_ACTION_WORDS.id.share.linkCopied,
      linkCopyFailed: COMPETITION_ACTION_WORDS.id.share.linkCopyFailed,
      viewPageLink: "Lihat halaman",
      publishedLead: "Diterbitkan",
      timelineHeading: COMPETITION_TIMELINE_WORDS.id.heading,
      editName: "Ubah informasi lomba",
      noDates: "Belum ada tanggal yang diisi.",
      branchesHeading: COMPETITION_PAGE_WORDS.id.cabangHeading,
      canceled: "Lomba dibatalkan.",
      statusActionsHeading: "Aksi status",
      deleteButton: "Hapus",
      deleting: "Menghapus draf…",
      deleteDialog: {
        title: "Hapus draf lomba ini?",
        body: (competitionTitle) =>
          `“${competitionTitle}” akan dihapus dan tidak dapat dikembalikan.`,
      },
      proceedDialog: {
        title: "Tetap jalankan lomba?",
        body: "Lomba akan dikonfirmasi tetap berjalan meskipun minimum peserta belum tercapai. Setelah dikonfirmasi, lomba tidak dapat dibatalkan karena kekurangan peserta.",
      },
      cancelDialog: {
        title: "Batalkan lomba?",
        body: "Minimum peserta belum tercapai. Lomba akan tetap terlihat dengan status Dibatalkan, semua pendaftaran aktif dibatalkan, dan peserta diberi tahu. Semua tim dibubarkan. Dana yang sudah ditransfer peserta tidak dikembalikan otomatis oleh Lombakita. Tindakan ini tidak dapat dibatalkan.",
      },
      loadRefusals: {
        competition_not_found: COMPETITION_ACTION_WORDS.id.save.competitionNotFound,
        forbidden: "Anda tidak memiliki akses ke lomba institusi ini.",
      },
      loadFailed: "Data lomba gagal dimuat. Muat ulang halaman lalu coba lagi.",
      deleteRefusals: {
        competition_not_found: COMPETITION_ACTION_WORDS.id.save.competitionNotFound,
        forbidden: "Anda tidak memiliki akses ke lomba institusi ini.",
        competition_delete_not_allowed: "Hanya lomba berstatus draf yang dapat dihapus.",
      },
      deleteFailed: "Draf gagal dihapus. Coba lagi.",
    },
    entries: {
      count: (entries) => entries.toLocaleString("id-ID"),
      ofMinimum: (minimum) => `dari ${minimum.toLocaleString("id-ID")} pendaftaran`,
      countingRule: "Satu peserta individu atau satu tim dihitung sebagai satu pendaftaran.",
      proceedButton: "Tetap jalankan",
      cancelCompetitionButton: "Batalkan",
      cancelBranchButton: "Batalkan",
    },
    branchCard: {
      onlyBranchName: "Peserta",
      paymentsLink: PROOF_CHECK_WORDS.id.title,
      paymentsName: (branchTitle) => `${PROOF_CHECK_WORDS.id.title} ${branchTitle}`,
      manageBranchLink: "Kelola cabang",
      manageLink: "Kelola",
      closeTerm: COMPETITION_PAGE_WORDS.id.registrationCloses,
      entrantsTerm: "Pendaftar",
      unpaidTerm: "Belum bayar",
      missingDocumentsTerm: "Dokumen kurang",
      publishedResultsTerm: "Hasil terbit",
    },
    decision: {
      refusals: {
        competition_not_found: COMPETITION_ACTION_WORDS.id.save.competitionNotFound,
        forbidden: "Hanya pemilik dan staf institusi yang dapat memutuskan kelanjutan lomba.",
        competition_already_cancelled:
          PUBLISH_WORDS.id.unpublishRefusals.competition_already_cancelled,
        competition_frozen: ORGANIZER_COMPETITION_FROZEN_MESSAGE,
        competition_participation_decision_blocked_trust_removed:
          "Status tepercaya akun Anda dicabut staf, jadi Anda tidak dapat memutuskan kelanjutan lomba ini. Jika ada pemilik atau staf lain di institusi ini, mereka dapat memutuskannya.",
        competition_invalid_payload:
          "Permintaan tidak dapat diproses. Muat ulang halaman lalu coba lagi.",
        competition_participation_decision_unavailable:
          "Keputusan kelanjutan belum tersedia atau sudah diambil. Muat ulang halaman lalu coba lagi.",
        competition_participation_not_configured:
          "Lomba ini tidak memiliki syarat minimum peserta, jadi tidak perlu keputusan kelanjutan.",
      },
      failed: "Keputusan gagal disimpan. Coba lagi.",
      branchProceeded: "Cabang dikonfirmasi tetap berjalan.",
      branchCanceled: "Cabang dibatalkan.",
      lastBranchCanceled:
        "Cabang dibatalkan. Semua cabang sudah dibatalkan, jadi lomba ikut dibatalkan.",
      competitionProceeded: "Lomba dikonfirmasi tetap berjalan.",
      competitionCanceled: "Lomba dibatalkan.",
      proceedDialog: {
        title: "Tetap jalankan lomba ini?",
        body: "Lomba ini dikonfirmasi tetap berjalan meskipun minimum peserta belum tercapai. Setelah dikonfirmasi, lomba ini tidak dapat dibatalkan karena kekurangan peserta.",
      },
      cancelDialog: {
        title: "Batalkan lomba ini?",
        body: "Minimum peserta lomba ini belum tercapai. Semua pendaftaran aktif dibatalkan dan peserta diberi tahu. Semua tim dibubarkan. Dana yang sudah ditransfer peserta tidak dikembalikan otomatis oleh Lombakita. Tindakan ini tidak dapat dibatalkan.",
      },
      proceedBranchDialog: {
        title: "Tetap jalankan cabang ini?",
        body: (branchTitle) =>
          `Cabang ${branchTitle} dikonfirmasi tetap berjalan meskipun minimum peserta belum tercapai. Setelah dikonfirmasi, cabang ini tidak dapat dibatalkan karena kekurangan peserta.`,
      },
      cancelBranchDialog: {
        title: "Batalkan cabang ini?",
        body: (branchTitle) =>
          `Minimum peserta cabang ${branchTitle} belum tercapai. Semua pendaftaran aktif di cabang ini dibatalkan dan peserta diberi tahu. Cabang lain tidak terpengaruh. Jika tidak ada cabang lain yang tersisa, seluruh lomba dibatalkan. Semua tim di cabang ini dibubarkan. Dana yang sudah ditransfer peserta tidak dikembalikan otomatis oleh Lombakita. Tindakan ini tidak dapat dibatalkan.`,
      },
    },
    results: {
      categoryNotFound: REGISTRATION_PAGE_WORDS.id.refusals.registration_category_not_found,
      publishFailed: "Hasil gagal diterbitkan. Coba lagi.",
      actorIsEntrant: (routeSentence) => routeSentence,
      nothingToPublish: "Belum ada hasil draf untuk diterbitkan.",
      published: (count) => `${count} hasil diterbitkan.`,
      skipped: (count) => `${count} draf tanpa hasil dilewati.`,
      publishAllTitle: "Terbitkan semua hasil?",
      publishAllBody:
        "Semua hasil berstatus draf diterbitkan dan setiap peserta diberi tahu. Draf tanpa hasil dilewati.",
      publishBranchTitle: "Terbitkan semua hasil cabang ini?",
      publishBranchBody: (branchTitle) =>
        `Semua hasil berstatus draf di cabang ${branchTitle} diterbitkan dan setiap peserta diberi tahu. Draf tanpa hasil dilewati.`,
      publishButton: "Terbitkan",
      publishAllButton: "Terbitkan semua hasil",
    },
    guidelines: {
      heading: "Pedoman lomba",
      shortLine:
        "Wajib dipenuhi setiap lomba. Staf memakainya saat memeriksa lomba pertama Anda dan saat menindaklanjuti laporan.",
      guideLink: "Baca panduan lengkap",
    },
  },
  en: {
    networkFailed: COMPETITION_REFUSAL_WORDS.en.requestNotSent,
    goBack: "Go back",
    cancel: "Cancel",
    page: {
      loadingName: "Loading competition",
      notFoundTitle: "Competition not found",
      notFoundDescription: "The competition details could not be loaded.",
      backToList: "Back to the list",
      listName: INSTITUTION_FRAME_WORDS.en.sections.competitions.label,
      canceledPill: "Canceled",
      underReviewPill: COMPETITION_PAGE_WORDS.en.underReviewTitle,
      publicLinkLabel: "Public link",
      copyLinkName: "Copy link",
      linkCopied: COMPETITION_ACTION_WORDS.en.share.linkCopied,
      linkCopyFailed: COMPETITION_ACTION_WORDS.en.share.linkCopyFailed,
      viewPageLink: "View page",
      publishedLead: "Published",
      timelineHeading: COMPETITION_TIMELINE_WORDS.en.heading,
      editName: "Edit competition details",
      noDates: "No dates filled in yet.",
      branchesHeading: COMPETITION_PAGE_WORDS.en.cabangHeading,
      canceled: "Competition canceled.",
      statusActionsHeading: "Status actions",
      deleteButton: "Delete",
      deleting: "Deleting the draft…",
      deleteDialog: {
        title: "Delete this draft competition?",
        body: (competitionTitle) => `“${competitionTitle}” will be deleted and cannot be restored.`,
      },
      proceedDialog: {
        title: "Go ahead with the competition?",
        body: "You confirm that the competition goes ahead although the minimum number of participants has not been reached. After that, it cannot be canceled for having too few participants.",
      },
      cancelDialog: {
        title: "Cancel the competition?",
        body: "The minimum number of participants has not been reached. The competition stays visible with the status Canceled, all active registrations are canceled and the participants are notified. All teams are disbanded. Lombakita does not automatically return money that participants have already transferred. This cannot be undone.",
      },
      loadRefusals: {
        competition_not_found: COMPETITION_ACTION_WORDS.en.save.competitionNotFound,
        forbidden: "You do not have access to the competitions of this institution.",
      },
      loadFailed: "Could not load the competition details. Reload the page, then try again.",
      deleteRefusals: {
        competition_not_found: COMPETITION_ACTION_WORDS.en.save.competitionNotFound,
        forbidden: "You do not have access to the competitions of this institution.",
        competition_delete_not_allowed: "Only a draft competition can be deleted.",
      },
      deleteFailed: "Could not delete the draft. Try again.",
    },
    entries: {
      count: (entries) => entries.toLocaleString("en-GB"),
      ofMinimum: (minimum) =>
        minimum === 1 ? "of 1 registration" : `of ${minimum.toLocaleString("en-GB")} registrations`,
      countingRule: "One individual participant or one team counts as one registration.",
      proceedButton: "Go ahead",
      cancelCompetitionButton: "Cancel competition",
      cancelBranchButton: "Cancel branch",
    },
    branchCard: {
      onlyBranchName: "Participants",
      paymentsLink: PROOF_CHECK_WORDS.en.title,
      paymentsName: (branchTitle) => `${PROOF_CHECK_WORDS.en.title} ${branchTitle}`,
      manageBranchLink: "Manage branch",
      manageLink: "Manage",
      closeTerm: COMPETITION_PAGE_WORDS.en.registrationCloses,
      entrantsTerm: "Registered participants",
      unpaidTerm: "Not paid",
      missingDocumentsTerm: "Missing documents",
      publishedResultsTerm: "Published results",
    },
    decision: {
      refusals: {
        competition_not_found: COMPETITION_ACTION_WORDS.en.save.competitionNotFound,
        forbidden:
          "Only an owner or staff member of the institution can decide whether the competition goes ahead.",
        competition_already_cancelled:
          PUBLISH_WORDS.en.unpublishRefusals.competition_already_cancelled,
        competition_frozen: PUBLISH_WORDS.en.frozenMessage,
        competition_participation_decision_blocked_trust_removed:
          "Staff removed the trusted status of your account, so you cannot decide whether this competition goes ahead. If this institution has another owner or staff member, they can decide it.",
        competition_invalid_payload:
          "The request cannot be processed. Reload the page, then try again.",
        competition_participation_decision_unavailable:
          "The decision about going ahead is not available yet or has already been made. Reload the page, then try again.",
        competition_participation_not_configured:
          "This competition has no minimum participant requirement, so no decision about going ahead is needed.",
      },
      failed: "Could not save the decision. Try again.",
      branchProceeded: "Branch confirmed to go ahead.",
      branchCanceled: "Branch canceled.",
      lastBranchCanceled:
        "Branch canceled. All branches are canceled, so the competition is canceled too.",
      competitionProceeded: "Competition confirmed to go ahead.",
      competitionCanceled: "Competition canceled.",
      proceedDialog: {
        title: "Go ahead with this competition?",
        body: "You confirm that this competition goes ahead although the minimum number of participants has not been reached. After that, it cannot be canceled for having too few participants.",
      },
      cancelDialog: {
        title: "Cancel this competition?",
        body: "The minimum number of participants of this competition has not been reached. All active registrations are canceled and the participants are notified. All teams are disbanded. Lombakita does not automatically return money that participants have already transferred. This cannot be undone.",
      },
      proceedBranchDialog: {
        title: "Go ahead with this branch?",
        body: (branchTitle) =>
          `You confirm that the branch ${branchTitle} goes ahead although the minimum number of participants has not been reached. After that, this branch cannot be canceled for having too few participants.`,
      },
      cancelBranchDialog: {
        title: "Cancel this branch?",
        body: (branchTitle) =>
          `The minimum number of participants of the branch ${branchTitle} has not been reached. All active registrations in this branch are canceled and the participants are notified. Other branches are not affected. If no other branch is left, the whole competition is canceled. All teams in this branch are disbanded. Lombakita does not automatically return money that participants have already transferred. This cannot be undone.`,
      },
    },
    results: {
      categoryNotFound: REGISTRATION_PAGE_WORDS.en.refusals.registration_category_not_found,
      publishFailed: "Could not publish the results. Try again.",
      actorIsEntrant: () => RESULT_FORM_WORDS.en.result.refusals.result_actor_is_entrant,
      nothingToPublish: "There are no draft results to publish yet.",
      published: (count) => (count === 1 ? "1 result published." : `${count} results published.`),
      skipped: (count) =>
        count === 1
          ? "1 draft without a result was skipped."
          : `${count} drafts without a result were skipped.`,
      publishAllTitle: "Publish all results?",
      publishAllBody:
        "All draft results are published and every participant is notified. Drafts without a result are skipped.",
      publishBranchTitle: "Publish all results of this branch?",
      publishBranchBody: (branchTitle) =>
        `All draft results in the branch ${branchTitle} are published and every participant is notified. Drafts without a result are skipped.`,
      publishButton: "Publish",
      publishAllButton: "Publish all results",
    },
    guidelines: {
      heading: "Competition guidelines",
      shortLine:
        "Every competition must meet them. Staff use them when they check your first competition and when they follow up on reports.",
      guideLink: "Read the full guide",
    },
  },
};
