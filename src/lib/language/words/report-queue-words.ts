import type { ReportQueueGroup } from "@/components/admin/report-queue";
import type { WordsByLanguage } from "../words";
import { COMPETITION_REFUSAL_WORDS } from "./competition-refusal-words";
import { COMPETITION_SECTION_WORDS } from "./competition-section-words";
import { HOST_CHECK_QUEUE_WORDS } from "./host-check-queue-words";
import { REPOST_FORM_WORDS } from "./repost-form-words";
import { REPOST_REFUSAL_WORDS } from "./repost-refusal-words";
import { STAFF_FRAME_WORDS } from "./staff-frame-words";
import { STAFF_INSTITUTION_WORDS } from "./staff-institution-words";
import { TAKEDOWN_QUEUE_WORDS } from "./takedown-queue-words";

// The refusals of the four decision routes in the operator's words. The operator actor's codes are
// listed because src/server/platform-ops/operator-actor.ts loads the database client and the queue
// is a client component.
type ReportRefusalCode =
  | "report_nothing_open"
  | "report_decision_note_required"
  | "report_guideline_required"
  | "report_guideline_unknown"
  | "report_competition_not_found"
  | "competition_not_found"
  | "competition_not_freezable"
  | "competition_already_frozen"
  | "competition_not_frozen"
  | "competition_already_cancelled"
  | "freeze_lift_workspace_suspended"
  | "fraud_cancel_retry"
  | "repost_invalid_value"
  | "repost_already_taken_down"
  | "repost_not_found"
  | "operator_actor_is_target"
  | "operator_actor_conflicted"
  | "operator_actor_not_found"
  | "operator_actor_not_platform_ops"
  | "operator_actor_suspended";

type ReportQueueWords = {
  loadFailed: string;
  loadConnectionFailed: string;
  failedTitle: string;
  failedDescription: string;
  reloadButton: string;
  emptyTitle: string;
  loadingName: string;
  pagingName: string;
  newHeading: string;
  frozenHeading: string;
  noReports: string;
  noFrozen: string;
  frozenOfInstitution: (institutionSlug: string) => string;
  showAll: string;
  transferInFlight: string;
  nameCheckPending: string;
  frozenAutomatically: string;
  viewerConflicted: string;
  workspaceSuspended: string;
  competitionStates: Record<Exclude<ReportQueueGroup["competitionState"], "live">, string>;
  guidelineLabel: string;
  guidelineMissing: string;
  noteLabel: string;
  noteMissing: string;
  noteToOrganizerHelp: string;
  reportFacts: { reason: string; date: string; reporter: string; note: string };
  reportCount: (count: number) => string;
  reporterLine: (email: string) => string;
  contactsName: string;
  removeContactButton: string;
  removeContactFailed: string;
  closeButton: string;
  editName: (title: string) => string;
  takeDownButton: string;
  freezeButton: string;
  liftButton: string;
  fraudButton: string;
  // A date follows this.
  receivedLead: string;
  staffNoteLabel: string;
  frozenWithFraudOf: (title: string) => string;
  goBackButton: string;
  close: {
    title: (count: number) => string;
    sentence: string;
    done: (count: number) => string;
    fallback: string;
  };
  freeze: { title: string; sentence: string; done: string; fallback: string };
  lift: { title: string; sentence: string; done: string; doneWaiting: string; fallback: string };
  fraud: { title: string; sentence: string; done: string; fallback: string };
  repostTakedown: {
    title: string;
    sentence: string;
    linksHelp: string;
    done: string;
    fallback: string;
  };
  fraudRetry: string;
  networkFailed: string;
  refusals: Record<ReportRefusalCode, string>;
};

const VIEWER_CONFLICTED_ID =
  "Anda tidak bisa menangani laporan ini karena Anda terkait dengan institusi ini. Panggil staf lain.";
const VIEWER_CONFLICTED_EN =
  "You cannot handle this report because you are connected to this institution. Ask another staff member.";
const WORKSPACE_SUSPENDED_ID =
  "Institusi ini ditangguhkan. Pulihkan di Moderasi, atau batalkan lomba ini karena penipuan.";
const WORKSPACE_SUSPENDED_EN =
  "This institution is suspended. Restore it in Moderation, or cancel this competition because of fraud.";
const FRAUD_RETRY_ID =
  "Institusi ini sedang membuat atau mengubah lomba. Coba lagi. Jika tetap gagal, tangguhkan dulu institusi ini di Moderasi.";
const FRAUD_RETRY_EN =
  "This institution is creating or changing a competition. Try again. If it still fails, suspend this institution in Moderation first.";
const GUIDELINE_MISSING_ID = "Pilih pedoman yang dilanggar.";
const GUIDELINE_MISSING_EN = "Choose the guideline that was broken.";
const COMPETITION_NOT_FOUND_ID = "Lomba tidak ditemukan. Muat ulang halaman lalu coba lagi.";
const COMPETITION_NOT_FOUND_EN = "Competition not found. Reload the page, then try again.";

export const REPORT_QUEUE_WORDS: WordsByLanguage<ReportQueueWords> = {
  id: {
    loadFailed: "Gagal memuat antrean laporan.",
    loadConnectionFailed: HOST_CHECK_QUEUE_WORDS.id.loadConnectionFailed,
    failedTitle: HOST_CHECK_QUEUE_WORDS.id.failedTitle,
    failedDescription: HOST_CHECK_QUEUE_WORDS.id.failedDescription,
    reloadButton: HOST_CHECK_QUEUE_WORDS.id.reloadButton,
    emptyTitle: HOST_CHECK_QUEUE_WORDS.id.emptyTitle,
    loadingName: "Memuat antrean laporan",
    pagingName: "Halaman antrean laporan",
    newHeading: STAFF_FRAME_WORDS.id.queue.tabs.reports.newReports,
    frozenHeading: STAFF_FRAME_WORDS.id.queue.tabs.reports.frozen,
    noReports: "Tidak ada laporan yang menunggu.",
    noFrozen: "Tidak ada lomba yang sedang dibekukan.",
    frozenOfInstitution: (institutionSlug) => `Lomba yang dibekukan dari ${institutionSlug}`,
    showAll: STAFF_INSTITUTION_WORDS.id.list.showAll,
    transferInFlight: "Ada bukti transfer yang menunggu atau sudah diverifikasi.",
    nameCheckPending: "Nama belum diperiksa",
    frozenAutomatically: "Dibekukan otomatis",
    viewerConflicted: VIEWER_CONFLICTED_ID,
    workspaceSuspended: WORKSPACE_SUSPENDED_ID,
    competitionStates: {
      frozen: "Lomba ini sudah dibekukan.",
      cancelled: "Lomba ini sudah dibatalkan.",
      unavailable: "Lomba ini tidak lagi terbit.",
    },
    guidelineLabel: "Pedoman",
    guidelineMissing: GUIDELINE_MISSING_ID,
    noteLabel: TAKEDOWN_QUEUE_WORDS.id.noteLabel,
    noteMissing: TAKEDOWN_QUEUE_WORDS.id.noteMissing,
    noteToOrganizerHelp:
      "Catatan ini dikirim ke penyelenggara. Jangan tulis nama atau isi laporan pelapor.",
    reportFacts: { reason: "Alasan", date: "Tanggal", reporter: "Pelapor", note: "Catatan" },
    reportCount: (count) => `${count} laporan`,
    reporterLine: (email) => `Pelapor: ${email}`,
    contactsName: COMPETITION_SECTION_WORDS.id.contacts.heading,
    removeContactButton: TAKEDOWN_QUEUE_WORDS.id.removeContactButton,
    removeContactFailed: TAKEDOWN_QUEUE_WORDS.id.fallbacks.removeContact,
    closeButton: "Tutup laporan",
    editName: (title) => `Ubah ${title}`,
    takeDownButton: TAKEDOWN_QUEUE_WORDS.id.takeDownButton,
    freezeButton: "Bekukan",
    liftButton: "Cabut pembekuan",
    fraudButton: "Batalkan karena penipuan",
    receivedLead: "Masuk ",
    staffNoteLabel: "Catatan staf",
    frozenWithFraudOf: (title) => `Ikut dibekukan karena penipuan pada “${title}”.`,
    goBackButton: "Batal",
    close: {
      title: () => "Tutup laporan ini?",
      sentence: "Laporan yang Anda lihat ditutup tanpa tindakan. Laporan baru tetap terbuka.",
      done: () => "Laporan ditutup.",
      fallback: "Laporan gagal ditutup. Coba lagi.",
    },
    freeze: {
      title: "Bekukan lomba ini?",
      sentence:
        "Lomba keluar dari daftar dan pencarian. Pendaftaran baru dan bukti transfer baru ditolak. Penyelenggara hanya dapat melihat data serta memverifikasi atau menolak bukti transfer. Peserta dan penyelenggara diberi tahu.",
      done: "Lomba dibekukan.",
      fallback: "Lomba gagal dibekukan. Coba lagi.",
    },
    lift: {
      title: "Cabut pembekuan?",
      sentence:
        "Lomba kembali tampil, kecuali batas pendaftaran terlewat selama pemeriksaan. Peserta dan penyelenggara diberi tahu.",
      done: "Pembekuan dicabut. Lomba tampil lagi di daftar.",
      doneWaiting: "Pembekuan dicabut. Lomba menunggu penyelenggara memperbarui jadwal.",
      fallback: "Pembekuan gagal dicabut. Coba lagi.",
    },
    fraud: {
      title: "Batalkan lomba karena penipuan?",
      sentence:
        "Semua pendaftaran dibatalkan, semua tim dibubarkan dan institusi penyelenggara ditangguhkan. Bukti transfer tidak diubah. Lomba lain yang masih berjalan dari institusi ini ikut dibekukan. Tindakan ini tidak dapat diurungkan.",
      done: "Lomba dibatalkan karena penipuan. Institusinya ditangguhkan.",
      fallback: "Lomba gagal dibatalkan. Coba lagi.",
    },
    repostTakedown: {
      title: TAKEDOWN_QUEUE_WORDS.id.takeDown.title,
      sentence:
        "Repost keluar dari daftar, halaman dan pencarian. Semua kontaknya dihapus dan semua laporan yang masih terbuka ditandai sudah ditindak.",
      linksHelp: REPOST_FORM_WORDS.id.takedownDialog.linksHelp,
      done: TAKEDOWN_QUEUE_WORDS.id.done.takenDown,
      fallback: TAKEDOWN_QUEUE_WORDS.id.fallbacks.takeDown,
    },
    fraudRetry: FRAUD_RETRY_ID,
    networkFailed: COMPETITION_REFUSAL_WORDS.id.requestNotSent,
    refusals: {
      report_nothing_open:
        "Laporan ini sudah ditangani. Muat ulang halaman untuk melihat antrean terbaru.",
      report_decision_note_required: TAKEDOWN_QUEUE_WORDS.id.noteMissing,
      report_guideline_required: GUIDELINE_MISSING_ID,
      report_guideline_unknown: HOST_CHECK_QUEUE_WORDS.id.refusals.host_check_guideline_unknown,
      report_competition_not_found: COMPETITION_NOT_FOUND_ID,
      competition_not_found: COMPETITION_NOT_FOUND_ID,
      competition_not_freezable:
        "Lomba ini tidak lagi terbit atau sudah dibatalkan, jadi tidak dapat dibekukan.",
      competition_already_frozen:
        "Lomba ini sudah dibekukan. Muat ulang halaman untuk melihat antrean terbaru.",
      competition_not_frozen:
        "Lomba ini tidak lagi dibekukan. Muat ulang halaman untuk melihat antrean terbaru.",
      competition_already_cancelled:
        "Lomba ini sudah dibatalkan. Muat ulang halaman untuk melihat antrean terbaru.",
      freeze_lift_workspace_suspended: WORKSPACE_SUSPENDED_ID,
      fraud_cancel_retry: FRAUD_RETRY_ID,
      repost_invalid_value: TAKEDOWN_QUEUE_WORDS.id.noteMissing,
      repost_already_taken_down: TAKEDOWN_QUEUE_WORDS.id.refusals.repost_already_taken_down,
      repost_not_found: "Repost tidak ditemukan. Muat ulang halaman lalu coba lagi.",
      operator_actor_is_target: TAKEDOWN_QUEUE_WORDS.id.refusals.operator_actor_is_target,
      operator_actor_conflicted: VIEWER_CONFLICTED_ID,
      operator_actor_not_found: REPOST_REFUSAL_WORDS.id.refusals.operator_actor_not_found,
      operator_actor_not_platform_ops:
        REPOST_REFUSAL_WORDS.id.refusals.operator_actor_not_platform_ops,
      operator_actor_suspended: REPOST_REFUSAL_WORDS.id.refusals.operator_actor_suspended,
    },
  },
  en: {
    loadFailed: "Could not load the report queue.",
    loadConnectionFailed: HOST_CHECK_QUEUE_WORDS.en.loadConnectionFailed,
    failedTitle: HOST_CHECK_QUEUE_WORDS.en.failedTitle,
    failedDescription: HOST_CHECK_QUEUE_WORDS.en.failedDescription,
    reloadButton: HOST_CHECK_QUEUE_WORDS.en.reloadButton,
    emptyTitle: HOST_CHECK_QUEUE_WORDS.en.emptyTitle,
    loadingName: "Loading the report queue",
    pagingName: "Report queue pages",
    newHeading: STAFF_FRAME_WORDS.en.queue.tabs.reports.newReports,
    frozenHeading: STAFF_FRAME_WORDS.en.queue.tabs.reports.frozen,
    noReports: "No reports are waiting.",
    noFrozen: "No competitions are frozen.",
    frozenOfInstitution: (institutionSlug) => `Frozen competitions of ${institutionSlug}`,
    showAll: STAFF_INSTITUTION_WORDS.en.list.showAll,
    transferInFlight: "At least one proof of transfer is waiting or has been verified.",
    nameCheckPending: "Name not checked yet",
    frozenAutomatically: "Frozen automatically",
    viewerConflicted: VIEWER_CONFLICTED_EN,
    workspaceSuspended: WORKSPACE_SUSPENDED_EN,
    competitionStates: {
      frozen: "This competition is already frozen.",
      cancelled: "This competition has already been canceled.",
      unavailable: "This competition is no longer published.",
    },
    guidelineLabel: "Guideline",
    guidelineMissing: GUIDELINE_MISSING_EN,
    noteLabel: TAKEDOWN_QUEUE_WORDS.en.noteLabel,
    noteMissing: TAKEDOWN_QUEUE_WORDS.en.noteMissing,
    noteToOrganizerHelp:
      "This note is sent to the organizer. Do not write the reporter's name or what the report says.",
    reportFacts: { reason: "Reason", date: "Date", reporter: "Reporter", note: "Note" },
    reportCount: (count) => (count === 1 ? "1 report" : `${count} reports`),
    reporterLine: (email) => `Reporter: ${email}`,
    contactsName: COMPETITION_SECTION_WORDS.en.contacts.heading,
    removeContactButton: TAKEDOWN_QUEUE_WORDS.en.removeContactButton,
    removeContactFailed: TAKEDOWN_QUEUE_WORDS.en.fallbacks.removeContact,
    closeButton: "Close report",
    editName: (title) => `Edit ${title}`,
    takeDownButton: TAKEDOWN_QUEUE_WORDS.en.takeDownButton,
    freezeButton: "Freeze",
    liftButton: "Lift freeze",
    fraudButton: "Cancel because of fraud",
    receivedLead: "Received ",
    staffNoteLabel: "Staff note",
    frozenWithFraudOf: (title) => `Also frozen because of fraud in “${title}”.`,
    goBackButton: "Go back",
    close: {
      title: (count) => (count === 1 ? "Close this report?" : "Close these reports?"),
      sentence: "The reports you see are closed without action. New reports stay open.",
      done: (count) => (count === 1 ? "Report closed." : "Reports closed."),
      fallback: "Could not close the report. Try again.",
    },
    freeze: {
      title: "Freeze this competition?",
      sentence:
        "The competition leaves the lists and the search. New registrations and new proofs of transfer are rejected. The organizer can only view the data and verify or reject proofs of transfer. Participants and the organizer are notified.",
      done: "Competition frozen.",
      fallback: "Could not freeze the competition. Try again.",
    },
    lift: {
      title: "Lift the freeze?",
      sentence:
        "The competition is shown again, unless it is waiting for the organizer to update the schedule. Participants and the organizer are notified.",
      done: "Freeze lifted.",
      doneWaiting:
        "Freeze lifted. The competition is waiting for the organizer to update the schedule.",
      fallback: "Could not lift the freeze. Try again.",
    },
    fraud: {
      title: "Cancel the competition because of fraud?",
      sentence:
        "All registrations are canceled, all teams are disbanded and the organizing institution is suspended. Proofs of transfer are not changed. Other competitions of this institution that are still running are frozen as well. This cannot be undone.",
      done: "The competition was canceled because of fraud. Its institution is suspended.",
      fallback: "Could not cancel the competition. Try again.",
    },
    repostTakedown: {
      title: TAKEDOWN_QUEUE_WORDS.en.takeDown.title,
      sentence:
        "The repost leaves the lists, its page and the search. All of its contacts are deleted and all reports that are still open are marked as handled.",
      linksHelp: REPOST_FORM_WORDS.en.takedownDialog.linksHelp,
      done: TAKEDOWN_QUEUE_WORDS.en.done.takenDown,
      fallback: TAKEDOWN_QUEUE_WORDS.en.fallbacks.takeDown,
    },
    fraudRetry: FRAUD_RETRY_EN,
    networkFailed: COMPETITION_REFUSAL_WORDS.en.requestNotSent,
    refusals: {
      report_nothing_open:
        "There is no open report left to handle here. Reload the page to see the latest queue.",
      report_decision_note_required: TAKEDOWN_QUEUE_WORDS.en.noteMissing,
      report_guideline_required: GUIDELINE_MISSING_EN,
      report_guideline_unknown: HOST_CHECK_QUEUE_WORDS.en.refusals.host_check_guideline_unknown,
      report_competition_not_found: COMPETITION_NOT_FOUND_EN,
      competition_not_found: COMPETITION_NOT_FOUND_EN,
      competition_not_freezable:
        "This competition is no longer published or has been canceled, so it cannot be frozen.",
      competition_already_frozen:
        "This competition is already frozen. Reload the page to see the latest queue.",
      competition_not_frozen:
        "This competition is no longer frozen. Reload the page to see the latest queue.",
      competition_already_cancelled:
        "This competition has already been canceled. Reload the page to see the latest queue.",
      freeze_lift_workspace_suspended: WORKSPACE_SUSPENDED_EN,
      fraud_cancel_retry: FRAUD_RETRY_EN,
      repost_invalid_value: TAKEDOWN_QUEUE_WORDS.en.noteMissing,
      repost_already_taken_down: TAKEDOWN_QUEUE_WORDS.en.refusals.repost_already_taken_down,
      repost_not_found: "Repost not found. Reload the page, then try again.",
      operator_actor_is_target: TAKEDOWN_QUEUE_WORDS.en.refusals.operator_actor_is_target,
      operator_actor_conflicted: VIEWER_CONFLICTED_EN,
      operator_actor_not_found: REPOST_REFUSAL_WORDS.en.refusals.operator_actor_not_found,
      operator_actor_not_platform_ops:
        REPOST_REFUSAL_WORDS.en.refusals.operator_actor_not_platform_ops,
      operator_actor_suspended: REPOST_REFUSAL_WORDS.en.refusals.operator_actor_suspended,
    },
  },
};
