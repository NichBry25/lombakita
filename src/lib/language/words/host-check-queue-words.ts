import type { DocumentScope } from "@/lib/competitions/document-scope-labels";
import type { WordsByLanguage } from "../words";
import { COMPETITION_EDITOR_WORDS } from "./competition-editor-words";
import { COMPETITION_FIELD_WORDS } from "./competition-field-words";
import { COMPETITION_PAGE_WORDS } from "./competition-page-words";
import { COMPETITION_REFUSAL_WORDS } from "./competition-refusal-words";
import { COMPETITION_SECTION_WORDS } from "./competition-section-words";
import { INBOX_WORDS } from "./inbox-words";
import { REPOST_REFUSAL_WORDS } from "./repost-refusal-words";
import { STAFF_INSTITUTION_WORDS } from "./staff-institution-words";
import { VERIFICATION_REFUSAL_WORDS } from "./verification-refusal-words";

// The codes of the decision service and the operator actor, named here because those modules load
// the database client and the queue is a client component.
type HostCheckRefusalCode =
  | "invalid_payload"
  | "host_check_not_found"
  | "host_check_already_decided"
  | "host_check_guideline_required"
  | "host_check_guideline_unknown"
  | "host_check_note_required"
  | "host_check_target_not_host"
  | "account_deactivated"
  | "operator_actor_not_found"
  | "operator_actor_not_platform_ops"
  | "operator_actor_suspended"
  | "operator_actor_is_target";

type HostCheckQueueWords = {
  free: string;
  certificate: string;
  // Joins the cash amount of a prize and its certificate.
  prizePartsJoiner: string;
  branchCount: (count: number) => string;
  posterName: (competitionTitle: string, number: number) => string;
  facts: {
    name: string;
    phone: string;
    signInEmail: string;
    contacts: string;
    location: string;
  };
  schedule: {
    registrationOpens: string;
    registrationCloses: string;
    eventStarts: string;
    eventEnds: string;
    results: string;
  };
  documentScopes: Record<DocumentScope, string>;
  // A date stands between the two parts.
  trustRemoved: { beforeDate: string; afterDate: string; reason: (reason: string) => string };
  // A date follows each of these.
  removedHostMatchLead: { emailAndPhone: string; email: string; phone: string };
  turnedDownLead: string;
  earlierTurnDownsHeading: string;
  branchesLabel: string;
  prizesLabel: string;
  documentsLabel: string;
  posterLabel: string;
  slugLabel: string;
  eligibilityLabel: string;
  guidebookLabel: string;
  stagesLabel: string;
  // A date follows this.
  sentLead: string;
  turnDownButton: string;
  approveButton: string;
  approval: {
    title: string;
    body: (competitionTitle: string) => string;
    dismissButton: string;
    confirmButton: string;
  };
  turnDown: {
    title: string;
    consequence: (competitionTitle: string, hostName: string) => string;
    guidelineLabel: string;
    guidelineMissing: string;
    noteLabel: string;
    noteMissing: string;
    dismissButton: string;
    confirmButton: string;
  };
  approvedAndPublished: string;
  approvedNotPublished: string;
  closedDraftGone: string;
  turnedDown: string;
  approveFallback: string;
  turnDownFallback: string;
  requestNotSent: string;
  loadFailed: string;
  loadConnectionFailed: string;
  failedTitle: string;
  failedDescription: string;
  reloadButton: string;
  emptyTitle: string;
  emptyDescription: string;
  pagingName: string;
  refusals: Record<HostCheckRefusalCode, string>;
};

const GUIDELINE_MISSING_ID = "Pilih pedoman yang tidak dipenuhi.";
const GUIDELINE_MISSING_EN = "Choose the guideline that is not met.";

export const HOST_CHECK_QUEUE_WORDS: WordsByLanguage<HostCheckQueueWords> = {
  id: {
    free: COMPETITION_PAGE_WORDS.id.free,
    certificate: COMPETITION_PAGE_WORDS.id.certificate,
    prizePartsJoiner: " dan ",
    branchCount: (count) => `${count} cabang`,
    posterName: (competitionTitle, number) => `Poster ${competitionTitle} ${number}`,
    facts: {
      name: "Nama",
      phone: "Nomor ponsel",
      signInEmail: STAFF_INSTITUTION_WORDS.id.watch.columns.signInEmail,
      contacts: COMPETITION_EDITOR_WORDS.id.sections.contacts,
      location: COMPETITION_PAGE_WORDS.id.location,
    },
    schedule: {
      registrationOpens: COMPETITION_FIELD_WORDS.id.repost.registrationStartDate,
      registrationCloses: COMPETITION_FIELD_WORDS.id.branch.registrationEnd,
      eventStarts: "Pelaksanaan mulai",
      eventEnds: "Pelaksanaan selesai",
      results: COMPETITION_FIELD_WORDS.id.competition.resultAnnouncementAt,
    },
    documentScopes: COMPETITION_SECTION_WORDS.id.documents.scopes,
    trustRemoved: {
      beforeDate: "Status tepercaya akun ini dicabut staf pada",
      afterDate: ". Menyetujui pemeriksaan ini membuat akun ini tepercaya lagi.",
      reason: (reason) => `Alasan pencabutan: ${reason}`,
    },
    removedHostMatchLead: {
      emailAndPhone:
        "Email dan nomor ponsel akun ini sama dengan akun yang status tepercayanya dicabut pada",
      email: "Email akun ini sama dengan akun yang status tepercayanya dicabut pada",
      phone: "Nomor ponsel akun ini sama dengan akun yang status tepercayanya dicabut pada",
    },
    turnedDownLead: "Ditolak ",
    earlierTurnDownsHeading: "Penolakan sebelumnya",
    branchesLabel: COMPETITION_EDITOR_WORDS.id.sections.cabang,
    prizesLabel: COMPETITION_PAGE_WORDS.id.prizes,
    documentsLabel: COMPETITION_SECTION_WORDS.id.documents.heading,
    posterLabel: "Poster",
    slugLabel: COMPETITION_FIELD_WORDS.id.competition.slug,
    eligibilityLabel: COMPETITION_PAGE_WORDS.id.eligibility,
    guidebookLabel: COMPETITION_PAGE_WORDS.id.guidebook,
    stagesLabel: COMPETITION_EDITOR_WORDS.id.partLabels.rounds,
    sentLead: "Dikirim ",
    turnDownButton: "Tolak",
    approveButton: "Setujui dan tayangkan",
    approval: {
      title: "Setujui dan tayangkan?",
      body: (competitionTitle) =>
        `Akun ini menjadi tepercaya dan draf ${competitionTitle} langsung tayang.`,
      dismissButton: "Batal",
      confirmButton: "Setujui",
    },
    turnDown: {
      title: "Tolak pemeriksaan ini?",
      consequence: (competitionTitle, hostName) =>
        `Draf ${competitionTitle} dari ${hostName} tidak tayang. Penyelenggara membaca pedoman dan catatan ini.`,
      guidelineLabel: "Pedoman yang tidak dipenuhi",
      guidelineMissing: GUIDELINE_MISSING_ID,
      noteLabel: "Catatan untuk penyelenggara",
      noteMissing: "Isi catatan untuk penyelenggara.",
      dismissButton: "Batal",
      confirmButton: "Tolak",
    },
    approvedAndPublished: "Disetujui. Akun ini kini tepercaya dan lombanya sudah tayang.",
    approvedNotPublished:
      "Disetujui. Akun ini kini tepercaya, tetapi lombanya belum dapat tayang. Penyelenggara diminta menerbitkannya sendiri.",
    closedDraftGone: "Draf ini sudah tidak tersedia, jadi pemeriksaan ditutup tanpa persetujuan.",
    turnedDown: "Pemeriksaan ditolak dan keluar dari antrean.",
    approveFallback: "Pemeriksaan gagal disetujui. Coba lagi.",
    turnDownFallback: "Pemeriksaan gagal ditolak. Coba lagi.",
    requestNotSent: COMPETITION_REFUSAL_WORDS.id.requestNotSent,
    loadFailed: "Gagal memuat antrean pemeriksaan.",
    loadConnectionFailed: "Gagal memuat antrean karena gangguan koneksi.",
    failedTitle: "Antrean belum dapat dimuat",
    failedDescription: STAFF_INSTITUTION_WORDS.id.list.readFailedDescription,
    reloadButton: STAFF_INSTITUTION_WORDS.id.list.reloadButton,
    emptyTitle: "Antrean sudah bersih",
    emptyDescription: "Tidak ada lomba yang menunggu pemeriksaan.",
    pagingName: "Halaman pemeriksaan penyelenggara",
    refusals: {
      invalid_payload: VERIFICATION_REFUSAL_WORDS.id.refusals.invalid_payload,
      host_check_not_found: "Pemeriksaan tidak ditemukan. Muat ulang halaman lalu coba lagi.",
      host_check_already_decided:
        "Pemeriksaan ini sudah diputuskan. Muat ulang halaman untuk melihat antrean terbaru.",
      host_check_guideline_required: GUIDELINE_MISSING_ID,
      host_check_guideline_unknown:
        "Pedoman itu tidak ada dalam daftar. Muat ulang halaman lalu pilih lagi.",
      host_check_note_required: "Isi catatan untuk penyelenggara, maksimal 1000 karakter.",
      host_check_target_not_host:
        "Akun ini tidak memegang peran penyelenggara, jadi tidak dapat disetujui. Tolak pemeriksaan ini untuk menutupnya.",
      account_deactivated: INBOX_WORDS.id.refusals.account_deactivated,
      operator_actor_not_found: REPOST_REFUSAL_WORDS.id.refusals.operator_actor_not_found,
      operator_actor_not_platform_ops:
        REPOST_REFUSAL_WORDS.id.refusals.operator_actor_not_platform_ops,
      operator_actor_suspended: REPOST_REFUSAL_WORDS.id.refusals.operator_actor_suspended,
      operator_actor_is_target: "Anda tidak dapat memeriksa lomba akun Anda sendiri.",
    },
  },
  en: {
    free: COMPETITION_PAGE_WORDS.en.free,
    certificate: COMPETITION_PAGE_WORDS.en.certificate,
    prizePartsJoiner: " and ",
    branchCount: (count) => (count === 1 ? "1 branch" : `${count} branches`),
    posterName: (competitionTitle, number) => `Poster ${competitionTitle} ${number}`,
    facts: {
      name: "Name",
      phone: "Phone number",
      signInEmail: STAFF_INSTITUTION_WORDS.en.watch.columns.signInEmail,
      contacts: COMPETITION_EDITOR_WORDS.en.sections.contacts,
      location: COMPETITION_PAGE_WORDS.en.location,
    },
    schedule: {
      registrationOpens: COMPETITION_FIELD_WORDS.en.repost.registrationStartDate,
      registrationCloses: COMPETITION_FIELD_WORDS.en.branch.registrationEnd,
      eventStarts: "Event starts",
      eventEnds: "Event ends",
      results: COMPETITION_FIELD_WORDS.en.competition.resultAnnouncementAt,
    },
    documentScopes: COMPETITION_SECTION_WORDS.en.documents.scopes,
    trustRemoved: {
      beforeDate: "Staff removed the trusted status of this account on",
      afterDate: ". Approving this check makes the account trusted again.",
      reason: (reason) => `Reason for removal: ${reason}`,
    },
    removedHostMatchLead: {
      emailAndPhone:
        "The email and phone number of this account are the same as those of an account whose trusted status was removed on",
      email:
        "The email of this account is the same as that of an account whose trusted status was removed on",
      phone:
        "The phone number of this account is the same as that of an account whose trusted status was removed on",
    },
    turnedDownLead: "Rejected ",
    earlierTurnDownsHeading: "Earlier rejections",
    branchesLabel: COMPETITION_EDITOR_WORDS.en.sections.cabang,
    prizesLabel: COMPETITION_PAGE_WORDS.en.prizes,
    documentsLabel: COMPETITION_SECTION_WORDS.en.documents.heading,
    posterLabel: "Poster",
    slugLabel: COMPETITION_FIELD_WORDS.en.competition.slug,
    eligibilityLabel: COMPETITION_PAGE_WORDS.en.eligibility,
    guidebookLabel: COMPETITION_PAGE_WORDS.en.guidebook,
    stagesLabel: COMPETITION_EDITOR_WORDS.en.partLabels.rounds,
    sentLead: "Sent ",
    turnDownButton: "Reject",
    approveButton: "Approve and publish",
    approval: {
      title: "Approve and publish?",
      body: (competitionTitle) =>
        `This account becomes trusted. The draft ${competitionTitle} goes live, unless something keeps it from being published. In that case the organizer is notified.`,
      dismissButton: "Go back",
      confirmButton: "Approve",
    },
    turnDown: {
      title: "Reject this check?",
      consequence: (competitionTitle, hostName) =>
        `The draft ${competitionTitle} of ${hostName} does not go live. The organizer reads the guideline and this note.`,
      guidelineLabel: "Guideline not met",
      guidelineMissing: GUIDELINE_MISSING_EN,
      noteLabel: "Note for the organizer",
      noteMissing: "Write a note for the organizer.",
      dismissButton: "Go back",
      confirmButton: "Reject",
    },
    approvedAndPublished: "Approved. This account is now trusted and its competition is live.",
    approvedNotPublished:
      "Approved. This account is now trusted, but its competition did not go live. The organizer has been notified.",
    closedDraftGone: "This draft is no longer available, so the check is closed without approval.",
    turnedDown: "Check rejected. It has left the queue.",
    approveFallback: "Could not approve the check. Try again.",
    turnDownFallback: "Could not reject the check. Try again.",
    requestNotSent: COMPETITION_REFUSAL_WORDS.en.requestNotSent,
    loadFailed: "Could not load the check queue.",
    loadConnectionFailed: "Could not load the queue because of a connection problem.",
    failedTitle: "The queue cannot be loaded yet",
    failedDescription: STAFF_INSTITUTION_WORDS.en.list.readFailedDescription,
    reloadButton: STAFF_INSTITUTION_WORDS.en.list.reloadButton,
    emptyTitle: "The queue is empty",
    emptyDescription: "No competitions are waiting for a check.",
    pagingName: "Organizer check pages",
    refusals: {
      invalid_payload: VERIFICATION_REFUSAL_WORDS.en.refusals.invalid_payload,
      host_check_not_found: "The check was not found. Reload the page, then try again.",
      host_check_already_decided:
        "This check has already been decided. Reload the page to see the latest queue.",
      host_check_guideline_required: GUIDELINE_MISSING_EN,
      host_check_guideline_unknown:
        "That guideline is not in the list. Reload the page, then choose again.",
      host_check_note_required: "Write a note for the organizer, up to 1,000 characters.",
      host_check_target_not_host:
        "This account does not hold the organizer role, so it cannot be approved. Reject this check to close it.",
      account_deactivated: INBOX_WORDS.en.refusals.account_deactivated,
      operator_actor_not_found: REPOST_REFUSAL_WORDS.en.refusals.operator_actor_not_found,
      operator_actor_not_platform_ops:
        REPOST_REFUSAL_WORDS.en.refusals.operator_actor_not_platform_ops,
      operator_actor_suspended: REPOST_REFUSAL_WORDS.en.refusals.operator_actor_suspended,
      operator_actor_is_target: "You cannot check a competition of your own account.",
    },
  },
};
