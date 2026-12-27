import { ORGANIZER_COMPETITION_FROZEN_MESSAGE } from "@/lib/competitions/competition-freeze-copy";
import type { RegistrationDocumentErrorCode } from "@/server/registration-documents/registration-document-core";
import type { WordsByLanguage } from "../words";
import { COMPETITION_SECTION_WORDS } from "./competition-section-words";
import { DOCUMENT_REQUEST_WORDS } from "./document-request-words";
import { HOST_IS_ENTRANT_WORDS } from "./host-is-entrant-words";
import { PUBLISH_WORDS } from "./publish-words";

type OrganizerDocumentRefusalCode = Extract<
  RegistrationDocumentErrorCode,
  | "document_request_invalid_value"
  | "document_request_already_open"
  | "document_due_after_event_start"
  | "document_uploads_closed"
  | "document_request_closed_until_start"
  | "document_request_not_found"
  | "document_request_wrong_status"
  | "competition_frozen"
  | "host_is_entrant"
>;

// Asking one participant or many for a document, and the organizer's verdict on it.
type OrganizerDocumentWords = {
  askHeading: string;
  askButton: string;
  askingPaused: string;
  titleLabel: string;
  titlePlaceholder: string;
  titleMissing: string;
  instructionsLabel: string;
  instructionsPlaceholder: string;
  deadlineLabel: string;
  deadlineHint: string;
  sendFailed: string;
  sendConnectionFailed: string;
  teamScopes: Record<"this_member" | "each_member" | "once_per_team", string>;
  refusals: Record<OrganizerDocumentRefusalCode, string>;
  batch: {
    sectionName: string;
    open: string;
    close: string;
    intro: string;
    peopleLabel: (selectedCount: number) => string;
    selectAll: (targetCount: number) => string;
    selectPage: (pageCount: number) => string;
    clearSelection: string;
    selectedAcrossPages: (selectedCount: number) => string;
    firstSelected: (selectedCount: number, targetCount: number) => string;
    nobodySelected: string;
    searchName: string;
    searchPlaceholder: string;
    searchButton: string;
    documentsFilterName: string;
    allFilter: string;
    unmetFilter: string;
    noMatch: string;
    pagingName: string;
    teamScopeLabel: string;
    sent: (createdCount: number) => string;
    sentAndSkipped: (createdCount: number, skippedCount: number) => string;
  };
  panel: {
    heading: string;
    intro: string;
    instructionsHint: string;
    teamScopeLabel: string;
    requestSent: string;
    uploadedLate: string;
    rejectionNumber: (revisionCount: number) => string;
    note: (reviewNote: string) => string;
    overdue: string;
    viewButton: string;
    viewFileName: (fileName: string) => string;
    downloadButton: string;
    downloadFileName: (fileName: string) => string;
    uploadedBy: (uploaderName: string) => string;
    acceptButton: string;
    rejectButton: string;
    extendButton: string;
    withdrawButton: string;
    withdrawName: (title: string) => string;
    accepted: string;
    rejected: string;
    extended: string;
    withdrawn: string;
    openFailed: string;
    openConnectionFailed: string;
    actionFailed: string;
    actionConnectionFailed: string;
  };
  rejectDialog: {
    title: string;
    cancel: string;
    confirm: string;
    intro: string;
    reasonLabel: string;
    reasonMissing: string;
    allowReupload: string;
    reuploadHelp: string;
  };
  extendDialog: { title: string; cancel: string; confirm: string };
  withdrawDialog: { title: string; body: (title: string) => string; keep: string };
  newDeadlineLabel: string;
  deadlineMissing: string;
};

export const ORGANIZER_DOCUMENT_WORDS: WordsByLanguage<OrganizerDocumentWords> = {
  id: {
    askHeading: "Minta dokumen",
    askButton: "Minta",
    askingPaused:
      "Pendaftaran sudah ditutup, jadi dokumen baru tidak dapat diminta sampai acara dimulai. Peserta tetap dapat mengunggah dokumen yang sudah diminta sebelumnya.",
    titleLabel: "Dokumen yang diminta",
    titlePlaceholder: "Kartu pelajar",
    titleMissing: "Isi nama dokumen yang diminta.",
    instructionsLabel: "Petunjuk",
    instructionsPlaceholder: "Pastikan nama dan nama sekolah terbaca jelas.",
    deadlineLabel: "Tenggat",
    deadlineHint:
      "Tenggat yang lewat tanpa unggahan ditandai sebagai tidak dipenuhi. Tidak ada tindakan otomatis.",
    sendFailed: "Gagal mengirim permintaan. Coba lagi.",
    sendConnectionFailed: "Gagal mengirim permintaan karena gangguan koneksi.",
    teamScopes: {
      this_member: "Anggota ini saja",
      each_member: COMPETITION_SECTION_WORDS.id.documents.scopes.each_member,
      once_per_team: COMPETITION_SECTION_WORDS.id.documents.scopes.once_per_team,
    },
    refusals: {
      document_request_invalid_value: "Periksa isian formulir lalu coba lagi.",
      document_request_already_open:
        "Peserta ini sudah memiliki permintaan dengan judul yang sama yang masih berjalan. Selesaikan permintaan tersebut sebelum membuat yang baru.",
      document_due_after_event_start: "Batas unggah tidak boleh setelah acara dimulai.",
      document_uploads_closed: DOCUMENT_REQUEST_WORDS.id.uploadsClosedAtStart,
      document_request_closed_until_start:
        "Dokumen baru tidak dapat diminta sejak pendaftaran ditutup sampai acara dimulai.",
      document_request_not_found: DOCUMENT_REQUEST_WORDS.id.refusals.document_request_not_found,
      document_request_wrong_status:
        DOCUMENT_REQUEST_WORDS.id.refusals.document_request_wrong_status,
      competition_frozen: ORGANIZER_COMPETITION_FROZEN_MESSAGE,
      host_is_entrant: HOST_IS_ENTRANT_WORDS.id.notice,
    },
    batch: {
      sectionName: "Minta dokumen dari beberapa peserta",
      open: "Buka",
      close: "Tutup",
      intro:
        "Minta bukti kelayakan dari peserta yang Anda pilih. Permintaan tidak menghentikan pendaftaran atau karya mereka.",
      peopleLabel: (selectedCount) => `Peserta (${selectedCount} dipilih)`,
      selectAll: (targetCount) => `Pilih semua peserta (${targetCount})`,
      selectPage: (pageCount) => `Pilih halaman ini (${pageCount})`,
      clearSelection: "Kosongkan pilihan",
      selectedAcrossPages: (selectedCount) =>
        `${selectedCount} peserta dipilih, termasuk peserta di halaman lain.`,
      firstSelected: (selectedCount, targetCount) =>
        `${selectedCount} peserta pertama dipilih dari ${targetCount}. Kirim batch ini, lalu ulangi untuk sisanya.`,
      nobodySelected: "Pilih setidaknya satu peserta.",
      searchName: "Cari peserta untuk diminta dokumen",
      searchPlaceholder: "Cari nama peserta atau tim…",
      searchButton: "Cari",
      documentsFilterName: "Dokumen",
      allFilter: "Semua",
      unmetFilter: "Belum memenuhi",
      noMatch: "Tidak ada peserta yang cocok.",
      pagingName: "Halaman peserta untuk diminta dokumen",
      teamScopeLabel: "Untuk peserta tim, diminta dari",
      sent: (createdCount) => `${createdCount} permintaan terkirim.`,
      sentAndSkipped: (createdCount, skippedCount) =>
        `${createdCount} permintaan terkirim, ${skippedCount} dilewati.`,
    },
    panel: {
      heading: "Verifikasi dokumen",
      intro:
        "Minta bukti kelayakan dari peserta ini. Permintaan tidak menghentikan pendaftaran, karya, atau hasil mereka.",
      instructionsHint: "Jelaskan apa yang dianggap sah. Peserta melihat teks ini apa adanya.",
      teamScopeLabel: "Diminta dari",
      requestSent: "Permintaan dokumen terkirim.",
      uploadedLate: "Diunggah terlambat",
      rejectionNumber: (revisionCount) => `Penolakan ke-${revisionCount}`,
      note: (reviewNote) => `Catatan: ${reviewNote}`,
      overdue:
        "Tenggat lewat tanpa unggahan. Anda dapat menolak, memperpanjang tenggat, atau membiarkannya.",
      viewButton: DOCUMENT_REQUEST_WORDS.id.viewFile,
      viewFileName: DOCUMENT_REQUEST_WORDS.id.viewFileName,
      downloadButton: "Unduh",
      downloadFileName: (fileName) => `Unduh ${fileName}`,
      uploadedBy: (uploaderName) => `Diunggah oleh ${uploaderName}`,
      acceptButton: "Terima",
      rejectButton: "Tolak",
      extendButton: "Perpanjang",
      withdrawButton: "Tarik Permintaan",
      withdrawName: (title) => `Tarik Permintaan ${title}`,
      accepted: "Dokumen diterima.",
      rejected: "Dokumen ditolak.",
      extended: "Tenggat diperpanjang.",
      withdrawn: "Permintaan ditarik.",
      openFailed: "Gagal membuka dokumen. Coba lagi.",
      openConnectionFailed: "Gagal membuka dokumen karena gangguan koneksi.",
      actionFailed: "Tindakan gagal. Muat ulang halaman lalu coba lagi.",
      actionConnectionFailed: "Tindakan gagal karena gangguan koneksi.",
    },
    rejectDialog: {
      title: "Tolak dokumen ini?",
      cancel: "Batal",
      confirm: "Tolak dokumen",
      intro: "Alasan ini ditampilkan kepada peserta sebagai isi halaman, bukan notifikasi sesaat.",
      reasonLabel: "Alasan penolakan",
      reasonMissing: "Alasan penolakan wajib diisi.",
      allowReupload: "Izinkan unggah ulang",
      reuploadHelp:
        "Sebagian besar penolakan hanya soal foto yang tidak terbaca. Hilangkan centang ini bila permintaan harus ditutup permanen.",
    },
    extendDialog: { title: "Perpanjang tenggat?", cancel: "Batal", confirm: "Perpanjang" },
    withdrawDialog: {
      title: "Tarik permintaan ini?",
      body: (title) =>
        `Permintaan "${title}" akan ditarik. Peserta tidak perlu lagi mengunggah dokumen.`,
      keep: "Batal",
    },
    newDeadlineLabel: "Tenggat baru",
    deadlineMissing: "Tenggat wajib diisi.",
  },
  en: {
    askHeading: "Request documents",
    askButton: "Request",
    askingPaused:
      "Registration has closed, so new documents cannot be requested until the event starts. Participants can still upload the documents already requested.",
    titleLabel: "Requested document",
    titlePlaceholder: "Student ID card",
    titleMissing: "Enter the name of the requested document.",
    instructionsLabel: "Instructions",
    instructionsPlaceholder: "Make sure the name and the school name can be read clearly.",
    deadlineLabel: "Deadline",
    deadlineHint:
      "If the deadline passes with no upload, the document is marked as not provided. Nothing happens automatically.",
    sendFailed: "Could not send the request. Try again.",
    sendConnectionFailed: "Could not send the request because of a connection problem.",
    teamScopes: {
      this_member: "This member only",
      each_member: COMPETITION_SECTION_WORDS.en.documents.scopes.each_member,
      once_per_team: COMPETITION_SECTION_WORDS.en.documents.scopes.once_per_team,
    },
    refusals: {
      document_request_invalid_value: "Check the form entries, then try again.",
      document_request_already_open:
        "This participant already has a request with the same title that is still open. Finish that request before you create a new one.",
      document_due_after_event_start: "The upload deadline cannot be after the event starts.",
      document_uploads_closed: DOCUMENT_REQUEST_WORDS.en.uploadsClosedAtStart,
      document_request_closed_until_start:
        "New documents cannot be requested from the time registration closes until the event starts.",
      document_request_not_found: DOCUMENT_REQUEST_WORDS.en.refusals.document_request_not_found,
      document_request_wrong_status:
        DOCUMENT_REQUEST_WORDS.en.refusals.document_request_wrong_status,
      competition_frozen: PUBLISH_WORDS.en.frozenMessage,
      host_is_entrant: HOST_IS_ENTRANT_WORDS.en.notice,
    },
    batch: {
      sectionName: "Request documents from several participants",
      open: "Open",
      close: "Close",
      intro:
        "Ask the participants you choose for proof of eligibility. The request does not stop their registration or submission.",
      peopleLabel: (selectedCount) => `Participants (${selectedCount} selected)`,
      selectAll: (targetCount) => `Select all participants (${targetCount})`,
      selectPage: (pageCount) => `Select this page (${pageCount})`,
      clearSelection: "Clear selection",
      selectedAcrossPages: (selectedCount) =>
        selectedCount === 1
          ? "1 participant selected, not shown on this page."
          : `${selectedCount} participants selected, including participants not shown on this page.`,
      firstSelected: (selectedCount, targetCount) =>
        selectedCount === 1
          ? `The first participant of ${targetCount} is selected. Send this batch, then repeat for the rest.`
          : `The first ${selectedCount} participants of ${targetCount} are selected. Send this batch, then repeat for the rest.`,
      nobodySelected: "Select at least one participant.",
      searchName: "Search participants to request documents from",
      searchPlaceholder: "Search participant or team name…",
      searchButton: "Search",
      documentsFilterName: "Documents",
      allFilter: "All",
      unmetFilter: "Documents not yet accepted",
      noMatch: "No matching participants.",
      pagingName: "Pages of participants to request documents from",
      teamScopeLabel: "For team participants, requested from",
      sent: (createdCount) =>
        createdCount === 1 ? "1 request sent." : `${createdCount} requests sent.`,
      sentAndSkipped: (createdCount, skippedCount) =>
        createdCount === 1
          ? `1 request sent, ${skippedCount} skipped.`
          : `${createdCount} requests sent, ${skippedCount} skipped.`,
    },
    panel: {
      heading: "Document verification",
      intro:
        "Ask this participant for proof of eligibility. The request does not stop their registration, submission or result.",
      instructionsHint: "Explain what counts as valid. The participant sees this text as written.",
      teamScopeLabel: "Requested from",
      requestSent: "Document request sent.",
      uploadedLate: "Uploaded late",
      rejectionNumber: (revisionCount) => `Rejection ${revisionCount}`,
      note: (reviewNote) => `Note: ${reviewNote}`,
      overdue:
        "The deadline passed with no upload. You can reject the request, extend the deadline or leave it.",
      viewButton: DOCUMENT_REQUEST_WORDS.en.viewFile,
      viewFileName: DOCUMENT_REQUEST_WORDS.en.viewFileName,
      downloadButton: "Download",
      downloadFileName: (fileName) => `Download ${fileName}`,
      uploadedBy: (uploaderName) => `Uploaded by ${uploaderName}`,
      acceptButton: "Accept",
      rejectButton: "Reject",
      extendButton: "Extend",
      withdrawButton: "Withdraw request",
      withdrawName: (title) => `Withdraw request ${title}`,
      accepted: "Document accepted.",
      rejected: "Document rejected.",
      extended: "Deadline extended.",
      withdrawn: "Request withdrawn.",
      openFailed: "Could not open the document. Try again.",
      openConnectionFailed: "Could not open the document because of a connection problem.",
      actionFailed: "The action failed. Reload the page, then try again.",
      actionConnectionFailed: "The action failed because of a connection problem.",
    },
    rejectDialog: {
      title: "Reject this document?",
      cancel: "Cancel",
      confirm: "Reject document",
      intro:
        "This reason is shown to the participant as part of the page, not as a passing notification.",
      reasonLabel: "Reason for the rejection",
      reasonMissing: "A reason for the rejection is required.",
      allowReupload: "Allow another upload",
      reuploadHelp:
        "Most rejections are only about a photo that cannot be read. Uncheck this if the request must be closed for good.",
    },
    extendDialog: { title: "Extend the deadline?", cancel: "Cancel", confirm: "Extend" },
    withdrawDialog: {
      title: "Withdraw this request?",
      body: (title) =>
        `The request "${title}" will be withdrawn. The participant no longer needs to upload the document.`,
      keep: "Go back",
    },
    newDeadlineLabel: "New deadline",
    deadlineMissing: "A deadline is required.",
  },
};
