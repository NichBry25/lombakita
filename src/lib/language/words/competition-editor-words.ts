import {
  DOKUMEN_LOMBA_HEADING,
  GUIDEBOOK_LINK_HINT,
  GUIDEBOOK_LINK_SCHEME_MESSAGE,
  HOSTED_POSTER_HEADING,
  HOSTED_POSTER_HELP_TEXT,
} from "@/components/institution/dokumen-lomba-texts";
import type { CompetitionEditorPartBaseKey } from "@/components/institution/competition-editor-parts";
import type { CompetitionStep } from "@/components/institution/competition-steps";
import { CONTACT_REQUIRED_TO_SAVE_MESSAGE } from "@/lib/competitions/competition-contacts";
import {
  HOST_CHECK_PENDING_LOCK_MESSAGE,
  HOST_CHECK_PENDING_LOCK_NOTE,
} from "@/lib/competitions/host-check-copy";
import { NETWORK_ERROR_MESSAGE } from "@/lib/errors/error-copy";
import type { WordsByLanguage } from "../words";
import { COMPETITION_FIELD_WORDS } from "./competition-field-words";
import { COMPETITION_REFUSAL_WORDS } from "./competition-refusal-words";
import { ORGANIZER_COMPETITIONS_WORDS } from "./organizer-competitions-words";
import { PUBLISH_LOCK_WORDS } from "./publish-lock-words";
import { PUBLISH_WORDS } from "./publish-words";

type LoadRefusalCode = "competition_not_found" | "forbidden";

type SaveRefusalCode =
  | "competition_not_found"
  | "forbidden"
  | "competition_invalid_payload"
  | "competition_invalid_value"
  | "competition_field_immutable"
  | "competition_post_publish_blocked"
  | "competition_close_waits_for_transfer_review"
  | "competition_changed_during_edit"
  | "competition_publish_validation_failed"
  | "competition_slug_taken"
  | "competition_public_edit_blocked_trust_removed"
  | "competition_frozen"
  | "competition_organizer_contact_missing"
  | "competition_city_missing";

type CompetitionEditorWords = {
  stepTitles: Record<CompetitionStep, string>;
  frame: {
    missingFieldSentence: string;
    missingFieldDotName: string;
    stepPosition: (step: number, stepCount: number) => string;
    requiredLegend: string;
    stepNavName: string;
    sectionNavName: string;
  };
  partLabels: Record<CompetitionEditorPartBaseKey, string>;
  partLoadFailed: (partLabel: string) => string;
  partSaveFailed: (partLabel: string, reason: string) => string;
  leaveDialog: { title: string; body: string; stay: string; discard: string };
  loadRefusals: Record<LoadRefusalCode, string>;
  saveRefusals: Record<SaveRefusalCode, string>;
  cityTooLong: string;
  loadFailed: string;
  saveFailed: string;
  networkFailed: string;
  statusNotEditable: (statusLabel: string) => string;
  hostCheckLocked: { title: string; body: string; note: string };
  saveHeld: { title: string };
  lockedFields: {
    immutableTitle: string;
    blockedTitle: string;
    immutableLead: string;
    blockedLead: string;
    unpublishHelp: string;
  };
  understoodButton: string;
  saved: string;
  publishUnavailable: string;
  checkEntries: (count: number) => string;
  savingCompetition: string;
  publishingCompetition: string;
  openingPreviousStep: string;
  openingSection: string;
  unsavedPublishReason: string;
  missingFieldsPublishReason: (fieldLabels: string) => string;
  completeLead: string;
  completeToPublish: (fieldLabels: string) => string;
  fixScheduleOrder: (sentence: string) => string;
  readyStatus: string;
  saveBeforePublishing: string;
  loadingName: string;
  notFound: { title: string; description: string; backToList: string };
  slugHint: string;
  guidebookLinkLabel: string;
  guidebookLinkHint: string;
  guidebookLinkScheme: string;
  poster: { heading: string; help: string };
  sections: {
    basics: string;
    documents: string;
    contacts: string;
    location: string;
    cabang: string;
    eligibility: string;
    participantDocuments: string;
    timeline: string;
    cancellation: string;
    fee: string;
    summary: string;
    feeApproval: string;
    guidelines: string;
  };
  locationPlaceholder: string;
  cancellation: {
    heading: string;
    allowLabel: string;
    cutoffUnit: (days: string) => string;
  };
  summary: {
    guidebook: string;
    contacts: string;
    cabang: string;
    allowed: string;
    notAllowed: string;
    cutoffValue: (days: string) => string;
    showLess: string;
    showMore: string;
    notFilledIn: string;
    editStepName: (stepTitle: string) => string;
    otherPartsHeading: string;
    otherPartsLead: string;
    readsRunning: string;
    readsFailed: string;
  };
  requiredLeftAfterCount: (count: number) => string;
  cannotPublishYet: string;
  draftCannotPublishYet: string;
  canceledPill: string;
  leaveButton: string;
  saveAndLeaveButton: string;
  previousButton: string;
  nextButton: string;
  saveButton: string;
  participantsNotified: string;
  autosave: { idle: string; saving: string; saved: string; failed: string };
  // The question a save asks when a colleague changed the same part after the page read it.
  changedByOther: {
    // For a change whose editor the server does not name.
    unnamed: string;
    mainFields: string;
    atTime: (time: string) => string;
    onDateAtTime: (date: string, time: string) => string;
    title: (name: string) => string;
    body: (name: string, partName: string, when: string) => string;
    saveMine: string;
    useLatest: string;
    back: string;
    draftChanged: (name: string) => string;
  };
};

const FIELD_ID = COMPETITION_FIELD_WORDS.id.competition;
const FIELD_EN = COMPETITION_FIELD_WORDS.en.competition;

export const COMPETITION_EDITOR_WORDS: WordsByLanguage<CompetitionEditorWords> = {
  id: {
    stepTitles: {
      1: "Informasi dasar",
      2: "Detail dan peserta",
      3: "Jadwal",
      4: "Pembayaran dan pembatalan",
      5: "Tinjau dan terbitkan",
    },
    frame: {
      missingFieldSentence: "Ada isian wajib yang kosong.",
      missingFieldDotName: "ada isian wajib yang kosong",
      stepPosition: (step, stepCount) => `Langkah ${step} dari ${stepCount} · `,
      requiredLegend: " wajib diisi",
      stepNavName: "Langkah lomba",
      sectionNavName: "Bagian lomba",
    },
    partLabels: {
      cabang: "Cabang lomba",
      topics: FIELD_ID.topics,
      eligibility: "Kelayakan",
      documents: "Dokumen",
      rounds: "Tahapan & linimasa",
      prizes: "Hadiah",
      fee: "Biaya pendaftaran",
      contact: "Kontak panitia",
    },
    partLoadFailed: (partLabel) => `${partLabel} gagal dimuat. Muat ulang halaman lalu coba lagi.`,
    partSaveFailed: (partLabel, reason) => `${partLabel} belum tersimpan. ${reason}`,
    leaveDialog: {
      title: "Keluar tanpa menyimpan?",
      body: "Perubahan di halaman ini belum tersimpan dan akan hilang jika Anda keluar.",
      stay: "Tetap di sini",
      discard: "Buang perubahan",
    },
    loadRefusals: {
      competition_not_found: "Lomba tidak ditemukan.",
      forbidden: ORGANIZER_COMPETITIONS_WORDS.id.list.refusals.forbidden,
    },
    saveRefusals: {
      competition_not_found: "Lomba tidak ditemukan.",
      forbidden: ORGANIZER_COMPETITIONS_WORDS.id.list.refusals.forbidden,
      competition_invalid_payload:
        "Permintaan tidak dapat diproses. Muat ulang halaman lalu coba lagi.",
      competition_invalid_value: "Periksa isian formulir lalu coba lagi.",
      competition_field_immutable: "Beberapa bidang tidak dapat diubah setelah lomba diterbitkan.",
      competition_post_publish_blocked: "Perubahan ini tidak dapat disimpan setelah lomba terbit.",
      competition_close_waits_for_transfer_review:
        PUBLISH_LOCK_WORDS.id.closeWaitsForTransferReview,
      competition_changed_during_edit: PUBLISH_LOCK_WORDS.id.changedDuringEdit,
      competition_publish_validation_failed:
        "Bidang wajib pada lomba yang sudah terbit tidak dapat dikosongkan.",
      competition_slug_taken:
        ORGANIZER_COMPETITIONS_WORDS.id.create.refusals.competition_slug_taken,
      competition_public_edit_blocked_trust_removed:
        PUBLISH_LOCK_WORDS.id.publicEditHeldAfterTrustRemoval,
      competition_frozen: PUBLISH_WORDS.id.frozenMessage,
      competition_organizer_contact_missing: CONTACT_REQUIRED_TO_SAVE_MESSAGE,
      competition_city_missing: "Isi kota lokasi lomba.",
    },
    cityTooLong: "Kota terlalu panjang. Maksimal 200 karakter.",
    loadFailed: "Data lomba gagal dimuat. Muat ulang halaman lalu coba lagi.",
    saveFailed: "Perubahan gagal disimpan. Coba lagi.",
    networkFailed: NETWORK_ERROR_MESSAGE,
    statusNotEditable: (statusLabel) => `Lomba berstatus ${statusLabel} tidak dapat diubah.`,
    hostCheckLocked: {
      title: "Draf terkunci",
      body: HOST_CHECK_PENDING_LOCK_MESSAGE,
      note: HOST_CHECK_PENDING_LOCK_NOTE,
    },
    saveHeld: { title: "Perubahan belum dapat disimpan" },
    lockedFields: {
      immutableTitle: "Bidang tidak dapat diubah",
      blockedTitle: "Perubahan ditolak",
      immutableLead: "Bidang berikut tidak dapat diubah setelah lomba diterbitkan:",
      blockedLead: "Perubahan berikut tidak dapat disimpan setelah lomba terbit:",
      unpublishHelp:
        "Untuk mengubah bidang ini, batalkan publikasi lomba terlebih dahulu (ini akan membatalkan semua pendaftaran yang ada).",
    },
    understoodButton: "Mengerti",
    saved: "Perubahan tersimpan.",
    publishUnavailable: "Lomba belum dapat diterbitkan saat ini.",
    checkEntries: (count) => `Periksa ${count} isian`,
    savingCompetition: "Menyimpan lomba…",
    publishingCompetition: "Menerbitkan lomba…",
    openingPreviousStep: "Membuka langkah sebelumnya…",
    openingSection: "Membuka bagian lomba…",
    unsavedPublishReason: "Simpan perubahan sebelum menerbitkan lomba.",
    missingFieldsPublishReason: (fieldLabels) =>
      `Lengkapi bidang wajib sebelum menerbitkan: ${fieldLabels}.`,
    completeLead: "Lengkapi ",
    completeToPublish: (fieldLabels) => `Lengkapi untuk menerbitkan: ${fieldLabels}`,
    fixScheduleOrder: (sentence) => `Perbaiki urutan jadwal: ${sentence}`,
    readyStatus: "Semua perubahan tersimpan dan siap diterbitkan",
    saveBeforePublishing: "Simpan perubahan sebelum menerbitkan",
    loadingName: "Memuat formulir lomba",
    notFound: {
      title: "Lomba tidak ditemukan",
      description: "Formulir lomba tidak dapat dimuat.",
      backToList: "Kembali ke daftar",
    },
    slugHint: ORGANIZER_COMPETITIONS_WORDS.id.create.slugHelp,
    guidebookLinkLabel: ORGANIZER_COMPETITIONS_WORDS.id.create.guidebookLabel,
    guidebookLinkHint: GUIDEBOOK_LINK_HINT,
    guidebookLinkScheme: GUIDEBOOK_LINK_SCHEME_MESSAGE,
    poster: { heading: HOSTED_POSTER_HEADING, help: HOSTED_POSTER_HELP_TEXT },
    sections: {
      basics: "Informasi utama",
      documents: DOKUMEN_LOMBA_HEADING,
      contacts: "Kontak panitia",
      location: FIELD_ID.location,
      cabang: "Cabang lomba",
      eligibility: "Kelayakan",
      participantDocuments: "Dokumen peserta",
      timeline: "Linimasa",
      cancellation: "Pembatalan",
      fee: "Biaya pendaftaran",
      summary: "Ringkasan",
      feeApproval: "Persetujuan biaya",
      guidelines: "Pedoman lomba",
    },
    locationPlaceholder: "Pilih lokasi",
    cancellation: {
      heading: "Kebijakan pembatalan peserta",
      allowLabel: "Izinkan peserta membatalkan pendaftaran sendiri",
      cutoffUnit: () => "hari sebelum acara mulai",
    },
    summary: {
      guidebook: "Buku panduan",
      contacts: "Kontak panitia",
      cabang: "Cabang lomba",
      allowed: "Diizinkan",
      notAllowed: "Tidak diizinkan",
      cutoffValue: (days) => `${days} hari sebelum acara mulai`,
      showLess: "Tampilkan lebih sedikit",
      showMore: "Lihat selengkapnya",
      notFilledIn: "Belum diisi",
      editStepName: (stepTitle) => `Edit ${stepTitle.toLowerCase()}`,
      otherPartsHeading: "Bagian lain yang ikut tayang",
      otherPartsLead: "Buka setiap bagian untuk memeriksa isinya sebelum menerbitkan.",
      readsRunning: "Isi lomba sedang dimuat. Anda dapat menerbitkannya setelah semuanya tampil.",
      readsFailed:
        "Sebagian isi lomba gagal dimuat, jadi lomba belum dapat diterbitkan. Muat lagi untuk memeriksanya.",
    },
    requiredLeftAfterCount: () => " isian wajib belum diisi",
    cannotPublishYet: "Belum bisa diterbitkan",
    draftCannotPublishYet: "Draf belum bisa diterbitkan.",
    canceledPill: "Dibatalkan",
    leaveButton: "Keluar",
    saveAndLeaveButton: "Simpan dan keluar",
    previousButton: "Kembali",
    nextButton: "Lanjut",
    saveButton: "Simpan",
    participantsNotified: "Perubahan yang memengaruhi peserta akan mengirim notifikasi.",
    autosave: { idle: "", saving: "Menyimpan…", saved: "Tersimpan", failed: "Gagal menyimpan" },
    changedByOther: {
      unnamed: "Seseorang atau aplikasi terhubung",
      mainFields: "Data lomba",
      atTime: (time) => `pukul ${time}`,
      onDateAtTime: (date, time) => `pada ${date} pukul ${time}`,
      title: (name) => `${name} baru saja mengubah bagian ini`,
      body: (name, partName, when) =>
        `${name} mengubah ${partName} ${when}, setelah Anda membuka halaman ini. Isian Anda belum disimpan.`,
      saveMine: "Simpan versi saya",
      useLatest: "Pakai versi terbaru",
      back: "Kembali ke formulir",
      draftChanged: (name) => `${name} baru saja mengubah draf ini. Isian Anda tidak disimpan.`,
    },
  },
  en: {
    stepTitles: {
      1: "Basic information",
      2: "Details and participants",
      3: "Schedule",
      4: "Payment and cancellation",
      5: "Review and publish",
    },
    frame: {
      missingFieldSentence: "A required field is empty.",
      missingFieldDotName: "a required field is empty",
      stepPosition: (step, stepCount) => `Step ${step} of ${stepCount} · `,
      requiredLegend: " required",
      stepNavName: "Competition steps",
      sectionNavName: "Competition sections",
    },
    partLabels: {
      cabang: "Competition branches",
      topics: FIELD_EN.topics,
      eligibility: "Eligibility",
      documents: "Documents",
      rounds: "Stages & timeline",
      prizes: "Prizes",
      fee: "Registration fee",
      contact: "Committee contacts",
    },
    partLoadFailed: (partLabel) =>
      `Could not load the ${partLabel.toLowerCase()}. Reload the page, then try again.`,
    partSaveFailed: (partLabel, reason) => `${partLabel} could not be saved. ${reason}`,
    leaveDialog: {
      title: "Leave without saving?",
      body: "Changes on this page are not saved and will be lost if you leave.",
      stay: "Stay here",
      discard: "Discard changes",
    },
    loadRefusals: {
      competition_not_found: "Competition not found.",
      forbidden: ORGANIZER_COMPETITIONS_WORDS.en.list.refusals.forbidden,
    },
    saveRefusals: {
      competition_not_found: "Competition not found.",
      forbidden: ORGANIZER_COMPETITIONS_WORDS.en.list.refusals.forbidden,
      competition_invalid_payload:
        "The request cannot be processed. Reload the page, then try again.",
      competition_invalid_value: "Check the form entries, then try again.",
      competition_field_immutable:
        "Some fields cannot be changed after the competition is published.",
      competition_post_publish_blocked:
        "This change cannot be saved after the competition is published.",
      competition_close_waits_for_transfer_review:
        PUBLISH_LOCK_WORDS.en.closeWaitsForTransferReview,
      competition_changed_during_edit: PUBLISH_LOCK_WORDS.en.changedDuringEdit,
      competition_publish_validation_failed:
        "Required fields of a published competition cannot be emptied.",
      competition_slug_taken:
        ORGANIZER_COMPETITIONS_WORDS.en.create.refusals.competition_slug_taken,
      competition_public_edit_blocked_trust_removed:
        PUBLISH_LOCK_WORDS.en.publicEditHeldAfterTrustRemoval,
      competition_frozen: PUBLISH_WORDS.en.frozenMessage,
      competition_organizer_contact_missing: "Add at least one committee contact before you save.",
      competition_city_missing: "Fill in the city of the competition location.",
    },
    cityTooLong: "The city is too long. Use 200 characters at most.",
    loadFailed: "Could not load the competition details. Reload the page, then try again.",
    saveFailed: "Could not save the changes. Try again.",
    networkFailed: COMPETITION_REFUSAL_WORDS.en.requestNotSent,
    statusNotEditable: (statusLabel) =>
      `A competition with the status ${statusLabel} cannot be changed.`,
    hostCheckLocked: {
      title: "Draft locked",
      body: "The draft is locked while the check runs. Withdraw the check request to change it.",
      note: "The draft is locked until the check request is withdrawn.",
    },
    saveHeld: { title: "The changes cannot be saved yet" },
    lockedFields: {
      immutableTitle: "Fields cannot be changed",
      blockedTitle: "Changes rejected",
      immutableLead: "These fields cannot be changed after the competition is published:",
      blockedLead: "These changes cannot be saved after the competition is published:",
      unpublishHelp:
        "To change these fields, unpublish the competition first (this will cancel all existing registrations).",
    },
    understoodButton: "Got it",
    saved: "Changes saved.",
    publishUnavailable: "The competition cannot be published right now.",
    checkEntries: (count) => (count === 1 ? "Check 1 entry" : `Check ${count} entries`),
    savingCompetition: "Saving the competition…",
    publishingCompetition: "Publishing the competition…",
    openingPreviousStep: "Opening the previous step…",
    openingSection: "Opening the competition section…",
    unsavedPublishReason: "Save your changes before you publish the competition.",
    missingFieldsPublishReason: (fieldLabels) =>
      `Fill in the required fields before you publish: ${fieldLabels}.`,
    completeLead: "Fill in ",
    completeToPublish: (fieldLabels) => `Fill in to publish: ${fieldLabels}`,
    fixScheduleOrder: (sentence) => `Fix the schedule order: ${sentence}`,
    readyStatus: "All changes are saved and ready to publish",
    saveBeforePublishing: "Save your changes before you publish",
    loadingName: "Loading competition form",
    notFound: {
      title: "Competition not found",
      description: "The competition form could not be loaded.",
      backToList: "Back to the list",
    },
    slugHint: ORGANIZER_COMPETITIONS_WORDS.en.create.slugHelp,
    guidebookLinkLabel: ORGANIZER_COMPETITIONS_WORDS.en.create.guidebookLabel,
    guidebookLinkHint: "A link to the competition guidebook. Lombakita does not store the file.",
    guidebookLinkScheme:
      "The guidebook link must be a full address that starts with http:// or https://, without spaces.",
    poster: {
      heading: "Competition posters",
      help: "Up to 10 images in one of these formats: JPEG, PNG or WebP, each up to 8 MB. The first image becomes the card cover and the link preview image.",
    },
    sections: {
      basics: "Main information",
      documents: "Competition documents",
      contacts: "Committee contacts",
      location: FIELD_EN.location,
      cabang: "Competition branches",
      eligibility: "Eligibility",
      participantDocuments: "Participant documents",
      timeline: "Timeline",
      cancellation: "Cancellation",
      fee: "Registration fee",
      summary: "Summary",
      feeApproval: "Fee approval",
      guidelines: "Competition guidelines",
    },
    locationPlaceholder: "Choose a location",
    cancellation: {
      heading: "Participant cancellation policy",
      allowLabel: "Let participants cancel their own registration",
      cutoffUnit: (days) =>
        days === "1" ? "day before the event starts" : "days before the event starts",
    },
    summary: {
      guidebook: "Guidebook",
      contacts: "Committee contacts",
      cabang: "Competition branches",
      allowed: "Allowed",
      notAllowed: "Not allowed",
      cutoffValue: (days) =>
        days === "1" ? "1 day before the event starts" : `${days} days before the event starts`,
      showLess: "Show less",
      showMore: "Show more",
      notFilledIn: "Not filled in",
      editStepName: (stepTitle) => `Edit ${stepTitle.toLowerCase()}`,
      otherPartsHeading: "Other parts that go live too",
      otherPartsLead: "Open each part to check it before you publish.",
      readsRunning:
        "The competition details are loading. You can publish after everything is shown.",
      readsFailed:
        "Some competition details could not be loaded, so the competition cannot be published yet. Load them again to check them.",
    },
    requiredLeftAfterCount: (count) =>
      count === 1 ? " required field is not filled in" : " required fields are not filled in",
    cannotPublishYet: "Cannot be published yet",
    draftCannotPublishYet: "The draft cannot be published yet.",
    canceledPill: "Canceled",
    leaveButton: "Exit",
    saveAndLeaveButton: "Save and exit",
    previousButton: "Back",
    nextButton: "Continue",
    saveButton: "Save",
    participantsNotified:
      "Participants are notified of most changes, such as a new schedule, location or description.",
    autosave: { idle: "", saving: "Saving…", saved: "Saved", failed: "Could not save" },
    changedByOther: {
      unnamed: "Someone or a connected app",
      mainFields: "Main competition data",
      atTime: (time) => `at ${time}`,
      onDateAtTime: (date, time) => `on ${date} at ${time}`,
      title: (name) => `${name} just changed this part`,
      body: (name, partName, when) =>
        `${name} changed ${partName} ${when}, after you opened this page. What you typed is not saved yet.`,
      saveMine: "Save my version",
      useLatest: "Use the latest version",
      back: "Back to the form",
      draftChanged: (name) => `${name} just changed this draft. What you typed was not saved.`,
    },
  },
};
