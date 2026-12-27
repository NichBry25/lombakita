import {
  DOKUMEN_LOMBA_HELP_LINE,
  READER_PART_HEADING,
} from "@/components/institution/dokumen-lomba-texts";
import {
  CONTACT_REQUIRED_TO_SAVE_MESSAGE,
  MAX_COMPETITION_CONTACTS,
  MAX_CONTACT_NAME_LENGTH,
  MAX_CONTACT_ROLE_LENGTH,
} from "@/lib/competitions/competition-contacts";
import {
  DOCUMENT_SCOPE_LABELS,
  type DocumentScope,
} from "@/lib/competitions/document-scope-labels";
import { HOST_CHECK_PENDING_LOCK_MESSAGE } from "@/lib/competitions/host-check-copy";
import type { WordsByLanguage } from "../words";
import { COMPETITION_EDITOR_WORDS } from "./competition-editor-words";
import { COMPETITION_FIELD_WORDS } from "./competition-field-words";
import { COMPETITION_REFUSAL_WORDS } from "./competition-refusal-words";
import { ORGANIZER_COMPETITION_PAGE_WORDS } from "./organizer-competition-page-words";
import { ORGANIZER_COMPETITIONS_WORDS } from "./organizer-competitions-words";
import { PUBLISH_LOCK_WORDS } from "./publish-lock-words";
import { PUBLISH_WORDS } from "./publish-words";

type PrizeSaveRefusalCode =
  | "forbidden"
  | "competition_prizes_invalid_payload"
  | "competition_prizes_invalid_value"
  | "competition_prizes_locked_after_publish"
  | "competition_prizes_held_by_registrations"
  | "competition_organizer_contact_missing"
  | "competition_changed_during_edit"
  | "competition_public_edit_blocked_trust_removed"
  | "competition_category_not_found";

type RoundSaveRefusalCode =
  | "competition_frozen"
  | "competition_organizer_contact_missing"
  | "forbidden"
  | "competition_rounds_invalid_payload"
  | "competition_rounds_invalid_value"
  | "competition_rounds_outside_schedule"
  | "competition_public_edit_blocked_trust_removed";

type TopicSaveRefusalCode =
  | "competition_frozen"
  | "competition_organizer_contact_missing"
  | "forbidden"
  | "competition_topics_invalid"
  | "competition_topics_invalid_value"
  | "competition_topics_duplicate"
  | "competition_topics_too_many"
  | "competition_public_edit_blocked_trust_removed"
  | "competition_topics_required";

type EligibilitySaveRefusalCode =
  | "competition_frozen"
  | "competition_organizer_contact_missing"
  | "forbidden"
  | "competition_eligibility_invalid_payload"
  | "competition_eligibility_invalid_value"
  | "competition_changed_during_edit"
  | "competition_audience_cannot_be_emptied"
  | "competition_public_edit_blocked_trust_removed";

type ContactSaveRefusalCode =
  | "competition_frozen"
  | "competition_host_check_pending"
  | "forbidden"
  | "competition_not_found"
  | "competition_invalid_payload"
  | "competition_contacts_required";

type DocumentSaveRefusalCode =
  | "competition_frozen"
  | "competition_organizer_contact_missing"
  | "forbidden"
  | "competition_documents_invalid_payload"
  | "competition_documents_invalid_value"
  | "competition_document_not_found"
  | "competition_document_locked"
  | "competition_document_list_closed"
  | "competition_document_add_closed_until_start";

type CompetitionSectionWords = {
  loading: string;
  prizes: {
    saveRefusals: Record<PrizeSaveRefusalCode, string>;
    saveFallback: string;
    listChanged: string;
    belowStoredAmount: (storedAmount: string) => string;
    certificate: string;
    loadFailed: string;
    titleMissing: string;
    rewardMissing: string;
    networkFailed: string;
    partLabel: string;
    partLabelOfBranch: (branchTitle: string) => string;
    loadingName: string;
    loadingLine: string;
    empty: string;
    addName: string;
    rankLabel: string;
    nameLabel: string;
    cashLabel: string;
    certificateCheckbox: string;
    descriptionLabel: string;
    deleteName: (number: number) => string;
  };
  rounds: {
    saveRefusals: Record<RoundSaveRefusalCode, string>;
    saveFallback: string;
    titleMissing: string;
    loadFailed: string;
    networkFailed: string;
    loadingLine: string;
  };
  topics: {
    saveRefusals: Record<TopicSaveRefusalCode, string>;
    saveFallback: string;
    networkFailed: string;
    loadFailed: string;
    loadingLine: string;
    heading: string;
    help: string;
    pickOrder: (order: number) => string;
    atLimit: (limit: number) => string;
    removeName: (topicLabel: string) => string;
    searchPlaceholder: string;
    openListName: string;
    closeListName: string;
    noMatch: string;
    pickRange: (limit: number) => string;
    mainLabelHint: string;
  };
  audience: {
    saveRefusals: Record<EligibilitySaveRefusalCode, string>;
    saveFallback: string;
    networkFailed: string;
    loadFailed: string;
    heading: string;
    hint: string;
    noteLabel: string;
    notePlaceholder: string;
  };
  contacts: {
    heading: string;
    hint: string;
    draftNotice: string;
    liveNotice: string;
    saveRefusals: Record<ContactSaveRefusalCode, string>;
    saveFallback: string;
    networkFailed: string;
    tooMany: string;
    nameRequired: string;
    nameTooLong: string;
    roleRequired: string;
    roleTooLong: string;
    phoneInvalid: string;
    phoneRemoved: string;
    nameLabel: string;
    phoneLabel: string;
    roleLabel: string;
    partLabel: string;
    addName: string;
    deleteName: (number: number) => string;
  };
  documents: {
    saveRefusals: Record<DocumentSaveRefusalCode, string>;
    saveFallback: string;
    loadFailed: string;
    nameMissing: string;
    networkFailed: string;
    lockReason: string;
    nameLabel: string;
    scopeName: (number: number) => string;
    scopes: Record<DocumentScope, string>;
    deleteName: (number: number) => string;
    noteLabel: string;
    addNoteName: (number: number) => string;
    heading: string;
    hint: string;
    addName: string;
    limit: (limit: number) => string;
    loadingLine: string;
    listClosed: string;
    addingPaused: string;
    empty: string;
  };
  images: {
    uploadFallback: string;
    removeFallback: string;
    reorderFallback: string;
    wrongType: string;
    tooLarge: string;
    removed: string;
    removeTitle: (number: number) => string;
    removeBody: string;
    cancelButton: string;
    removeButton: string;
    networkFailed: string;
    count: (count: number, limit: number) => string;
    altText: (number: number) => string;
    noPreview: string;
    moveEarlierName: (number: number) => string;
    moveLaterName: (number: number) => string;
    removeName: (number: number) => string;
    empty: string;
    chooseButton: string;
    fileRules: string;
  };
  documentsPart: {
    helpLine: string;
    readerHeading: string;
  };
};

const EDITOR_ID = COMPETITION_EDITOR_WORDS.id;
const EDITOR_EN = COMPETITION_EDITOR_WORDS.en;
const FORBIDDEN_ID = ORGANIZER_COMPETITIONS_WORDS.id.list.refusals.forbidden;
const FORBIDDEN_EN = ORGANIZER_COMPETITIONS_WORDS.en.list.refusals.forbidden;
const TOPIC_REFUSALS_ID = ORGANIZER_COMPETITIONS_WORDS.id.create.refusals;
const TOPIC_REFUSALS_EN = ORGANIZER_COMPETITIONS_WORDS.en.create.refusals;
const BAD_REQUEST_ID = EDITOR_ID.saveRefusals.competition_invalid_payload;
const BAD_REQUEST_EN = EDITOR_EN.saveRefusals.competition_invalid_payload;
const CONTACT_MISSING_EN = EDITOR_EN.saveRefusals.competition_organizer_contact_missing;

const TOPIC_MAIN_LABEL_HINT_ID = "Topik pertama tampil sebagai label utama.";
const TOPIC_MAIN_LABEL_HINT_EN = "The first topic is shown as the main label.";

const DOCUMENTS_CLOSED_ID = "Daftar dokumen tidak dapat diubah setelah acara dimulai.";
const DOCUMENTS_CLOSED_EN = "The document list cannot be changed after the event starts.";

export const COMPETITION_SECTION_WORDS: WordsByLanguage<CompetitionSectionWords> = {
  id: {
    loading: "Memuat…",
    prizes: {
      saveRefusals: {
        forbidden: FORBIDDEN_ID,
        competition_prizes_invalid_payload: BAD_REQUEST_ID,
        competition_prizes_invalid_value: "Periksa data hadiah lalu coba lagi.",
        competition_prizes_locked_after_publish: PUBLISH_LOCK_WORDS.id.lockedField.prizes,
        competition_prizes_held_by_registrations:
          PUBLISH_LOCK_WORDS.id.draftPrizesHeldByRegistrations,
        competition_organizer_contact_missing: CONTACT_REQUIRED_TO_SAVE_MESSAGE,
        competition_changed_during_edit: PUBLISH_LOCK_WORDS.id.changedDuringEdit,
        competition_public_edit_blocked_trust_removed:
          PUBLISH_LOCK_WORDS.id.publicEditHeldAfterTrustRemoval,
        competition_category_not_found:
          ORGANIZER_COMPETITION_PAGE_WORDS.id.results.categoryNotFound,
      },
      saveFallback: "Gagal menyimpan hadiah. Coba lagi.",
      listChanged: "Daftar hadiah sudah berubah. Salin isian Anda, lalu muat ulang halaman.",
      belowStoredAmount: (storedAmount) =>
        `Nominal hadiah tidak bisa lebih kecil dari ${storedAmount}.`,
      certificate: "Sertifikat",
      loadFailed: "Gagal memuat hadiah.",
      titleMissing: "Periksa data hadiah lalu coba lagi. Setiap hadiah wajib memiliki judul.",
      rewardMissing:
        "Periksa data hadiah lalu coba lagi. Setiap hadiah wajib memiliki nominal tunai atau sertifikat.",
      networkFailed: "Gagal menyimpan hadiah karena gangguan koneksi.",
      partLabel: EDITOR_ID.partLabels.prizes,
      partLabelOfBranch: (branchTitle) => `Hadiah cabang ${branchTitle}`,
      loadingName: "Memuat hadiah",
      loadingLine: "Memuat hadiah…",
      empty: "Belum ada hadiah.",
      addName: "Tambah hadiah",
      rankLabel: "Tingkat (mis. Juara 1)",
      nameLabel: "Nama hadiah",
      cashLabel: "Nominal tunai (Rp)",
      certificateCheckbox: "Termasuk sertifikat",
      descriptionLabel: "Deskripsi",
      deleteName: (number) => `Hapus hadiah ${number}`,
    },
    rounds: {
      saveRefusals: {
        competition_frozen: PUBLISH_WORDS.id.frozenMessage,
        competition_organizer_contact_missing: CONTACT_REQUIRED_TO_SAVE_MESSAGE,
        forbidden: FORBIDDEN_ID,
        competition_rounds_invalid_payload: BAD_REQUEST_ID,
        competition_rounds_invalid_value:
          "Periksa data tahapan lalu coba lagi. Tanggal selesai tidak boleh sebelum tanggal mulai.",
        competition_rounds_outside_schedule:
          "Periksa tanggal tahapan. Setiap tahapan harus berada di antara Pendaftaran tutup dan Acara berakhir.",
        competition_public_edit_blocked_trust_removed:
          PUBLISH_LOCK_WORDS.id.publicEditHeldAfterTrustRemoval,
      },
      saveFallback: "Gagal menyimpan tahapan. Coba lagi.",
      titleMissing: "Periksa data tahapan lalu coba lagi. Setiap tahapan wajib memiliki judul.",
      loadFailed: "Gagal memuat tahapan.",
      networkFailed: "Gagal menyimpan tahapan karena gangguan koneksi.",
      loadingLine: "Memuat tahapan…",
    },
    topics: {
      saveRefusals: {
        competition_frozen: PUBLISH_WORDS.id.frozenMessage,
        competition_organizer_contact_missing: CONTACT_REQUIRED_TO_SAVE_MESSAGE,
        forbidden: FORBIDDEN_ID,
        competition_topics_invalid: BAD_REQUEST_ID,
        competition_topics_invalid_value: TOPIC_REFUSALS_ID.competition_topics_invalid_value,
        competition_topics_duplicate: TOPIC_REFUSALS_ID.competition_topics_duplicate,
        competition_topics_too_many: TOPIC_REFUSALS_ID.competition_topics_too_many,
        competition_topics_required: TOPIC_REFUSALS_ID.competition_topics_invalid,
        competition_public_edit_blocked_trust_removed:
          PUBLISH_LOCK_WORDS.id.publicEditHeldAfterTrustRemoval,
      },
      saveFallback: "Gagal menyimpan topik. Coba lagi.",
      networkFailed: "Gagal menyimpan topik karena gangguan koneksi.",
      loadFailed: "Gagal memuat topik.",
      loadingLine: "Memuat topik…",
      heading: COMPETITION_FIELD_WORDS.id.competition.topics,
      help: `Pilih 1 sampai 5 topik. ${TOPIC_MAIN_LABEL_HINT_ID}`,
      pickOrder: (order) => `(topik ke-${order})`,
      atLimit: (limit) => `Maksimal ${limit} topik.`,
      removeName: (topicLabel) => `Hapus topik ${topicLabel}`,
      searchPlaceholder: "Cari topik",
      openListName: "Buka daftar topik",
      closeListName: "Tutup daftar topik",
      noMatch: "Topik tidak ditemukan.",
      pickRange: (limit) => `Pilih 1–${limit}`,
      mainLabelHint: TOPIC_MAIN_LABEL_HINT_ID,
    },
    audience: {
      saveRefusals: {
        competition_frozen: PUBLISH_WORDS.id.frozenMessage,
        competition_organizer_contact_missing: CONTACT_REQUIRED_TO_SAVE_MESSAGE,
        forbidden: FORBIDDEN_ID,
        competition_eligibility_invalid_payload: BAD_REQUEST_ID,
        competition_eligibility_invalid_value:
          "Informasi kelayakan terlalu panjang. Persingkat lalu coba lagi.",
        competition_changed_during_edit: PUBLISH_LOCK_WORDS.id.changedDuringEdit,
        competition_audience_cannot_be_emptied: PUBLISH_LOCK_WORDS.id.audienceCannotBeEmptied,
        competition_public_edit_blocked_trust_removed:
          PUBLISH_LOCK_WORDS.id.publicEditHeldAfterTrustRemoval,
      },
      saveFallback: "Gagal menyimpan informasi. Coba lagi.",
      networkFailed: "Gagal menyimpan informasi karena gangguan koneksi.",
      loadFailed: "Gagal memuat informasi kelayakan.",
      heading: EDITOR_ID.sections.eligibility,
      hint: "Bersifat deskriptif dan tidak membatasi siapa pun untuk mendaftar.",
      noteLabel: "Catatan kelayakan",
      notePlaceholder: "Contoh: diutamakan untuk siswa SMA/SMK.",
    },
    contacts: {
      heading: EDITOR_ID.sections.contacts,
      hint: `Orang yang bisa dihubungi peserta, sebanyak-banyaknya ${MAX_COMPETITION_CONTACTS}. Nomor tampil di halaman lomba dan membuka WhatsApp.`,
      draftNotice:
        "Dengan menerbitkan, Anda menyatakan setiap orang di daftar ini setuju kontaknya tampil untuk umum dan dapat muncul di mesin pencari.",
      liveNotice:
        "Dengan menyimpan, Anda menyatakan setiap orang di daftar ini setuju kontaknya tampil untuk umum dan dapat muncul di mesin pencari.",
      saveRefusals: {
        competition_frozen: PUBLISH_WORDS.id.frozenMessage,
        competition_host_check_pending: HOST_CHECK_PENDING_LOCK_MESSAGE,
        forbidden: FORBIDDEN_ID,
        competition_not_found: "Lomba tidak ditemukan.",
        competition_invalid_payload: BAD_REQUEST_ID,
        competition_contacts_required: "Tambahkan minimal satu kontak panitia.",
      },
      saveFallback: "Kontak gagal disimpan. Coba lagi.",
      networkFailed: COMPETITION_REFUSAL_WORDS.id.requestNotSent,
      tooMany: `Maksimal ${MAX_COMPETITION_CONTACTS} kontak panitia.`,
      nameRequired: "Nama kontak wajib diisi.",
      nameTooLong: `Nama kontak terlalu panjang. Maksimal ${MAX_CONTACT_NAME_LENGTH} karakter.`,
      roleRequired: "Peran kontak wajib diisi.",
      roleTooLong: `Peran kontak terlalu panjang. Maksimal ${MAX_CONTACT_ROLE_LENGTH} karakter.`,
      phoneInvalid:
        "Nomor belum valid. Tulis nomor dengan awalan 0, 62, atau kode negara dengan tanda +, misalnya 0812 3456 7890.",
      phoneRemoved:
        "Nomor ini sudah dihapus atas permintaan pemiliknya dan tidak dapat ditampilkan lagi.",
      nameLabel: "Nama",
      phoneLabel: "WhatsApp atau telepon",
      roleLabel: "Peran",
      partLabel: EDITOR_ID.partLabels.contact,
      addName: "Tambah kontak",
      deleteName: (number) => `Hapus kontak ${number}`,
    },
    documents: {
      saveRefusals: {
        competition_frozen: PUBLISH_WORDS.id.frozenMessage,
        competition_organizer_contact_missing: CONTACT_REQUIRED_TO_SAVE_MESSAGE,
        forbidden: FORBIDDEN_ID,
        competition_documents_invalid_payload: BAD_REQUEST_ID,
        competition_documents_invalid_value:
          "Periksa daftar dokumen lalu coba lagi. Nama dokumen tidak boleh kosong atau kembar.",
        competition_document_not_found:
          "Dokumen tidak ditemukan. Muat ulang halaman lalu coba lagi.",
        competition_document_locked:
          "Dokumen yang sudah diminta ke peserta tidak dapat diubah atau dihapus. Muat ulang halaman lalu coba lagi.",
        competition_document_list_closed: DOCUMENTS_CLOSED_ID,
        competition_document_add_closed_until_start:
          "Dokumen baru tidak dapat ditambahkan sejak pendaftaran ditutup sampai acara dimulai.",
      },
      saveFallback: "Gagal menyimpan daftar dokumen. Coba lagi.",
      loadFailed: "Gagal memuat daftar dokumen.",
      nameMissing: "Periksa daftar dokumen lalu coba lagi. Setiap dokumen wajib memiliki nama.",
      networkFailed: "Gagal menyimpan daftar dokumen karena gangguan koneksi.",
      lockReason: "Sudah diminta ke peserta, jadi dokumen ini tidak dapat diubah atau dihapus.",
      nameLabel: "Nama dokumen",
      scopeName: (number) => `Diminta dari (dokumen ${number})`,
      scopes: DOCUMENT_SCOPE_LABELS,
      deleteName: (number) => `Hapus dokumen ${number}`,
      noteLabel: "Catatan untuk peserta",
      addNoteName: (number) => `Tambah catatan dokumen ${number}`,
      heading: EDITOR_ID.sections.participantDocuments,
      hint: "Dokumen yang sudah diminta ke peserta tidak dapat diubah atau dihapus.",
      addName: "Tambah dokumen",
      limit: (limit) => `Paling banyak ${limit} dokumen`,
      loadingLine: "Memuat daftar dokumen…",
      listClosed: DOCUMENTS_CLOSED_ID,
      addingPaused:
        "Pendaftaran sudah ditutup, jadi dokumen baru tidak dapat ditambahkan. Peserta tetap dapat mengunggah dokumen yang sudah diminta sampai acara dimulai.",
      empty: "Belum ada dokumen yang diminta.",
    },
    images: {
      uploadFallback: "Gambar gagal diunggah. Coba lagi.",
      removeFallback: "Gagal menghapus gambar. Coba lagi.",
      reorderFallback: "Gagal mengubah urutan gambar. Coba lagi.",
      wrongType: "Gambar harus berupa JPEG, PNG, atau WebP.",
      tooLarge: "Ukuran gambar melebihi 8 MB.",
      removed: "Gambar dihapus.",
      removeTitle: (number) => `Hapus gambar ${number}?`,
      removeBody: "Gambar ini dilepas dari lomba dan berkasnya dihapus.",
      cancelButton: "Batal",
      removeButton: "Hapus gambar",
      networkFailed: COMPETITION_REFUSAL_WORDS.id.requestNotSent,
      count: (count, limit) => `${count} dari ${limit} gambar`,
      altText: (number) => `Gambar ${number}`,
      noPreview: "Pratinjau tidak tersedia.",
      moveEarlierName: (number) => `Pindahkan gambar ${number} lebih awal`,
      moveLaterName: (number) => `Pindahkan gambar ${number} lebih akhir`,
      removeName: (number) => `Hapus gambar ${number}`,
      empty: "Belum ada gambar.",
      chooseButton: "Unggah",
      fileRules: "JPEG, PNG, atau WebP, maksimal 8 MB per gambar.",
    },
    documentsPart: {
      helpLine: DOKUMEN_LOMBA_HELP_LINE,
      readerHeading: READER_PART_HEADING,
    },
  },
  en: {
    loading: "Loading…",
    prizes: {
      saveRefusals: {
        forbidden: FORBIDDEN_EN,
        competition_prizes_invalid_payload: BAD_REQUEST_EN,
        competition_prizes_invalid_value: "Check the prize details, then try again.",
        competition_prizes_locked_after_publish: PUBLISH_LOCK_WORDS.en.lockedField.prizes,
        competition_prizes_held_by_registrations:
          PUBLISH_LOCK_WORDS.en.draftPrizesHeldByRegistrations,
        competition_organizer_contact_missing: CONTACT_MISSING_EN,
        competition_changed_during_edit: PUBLISH_LOCK_WORDS.en.changedDuringEdit,
        competition_public_edit_blocked_trust_removed:
          PUBLISH_LOCK_WORDS.en.publicEditHeldAfterTrustRemoval,
        competition_category_not_found:
          ORGANIZER_COMPETITION_PAGE_WORDS.en.results.categoryNotFound,
      },
      saveFallback: "Could not save the prizes. Try again.",
      listChanged: "The prize list has changed. Copy your entries, then reload the page.",
      belowStoredAmount: (storedAmount) => `The prize amount cannot be lower than ${storedAmount}.`,
      certificate: "Certificate",
      loadFailed: "Could not load the prizes.",
      titleMissing: "Check the prize details, then try again. Every prize needs a title.",
      rewardMissing:
        "Check the prize details, then try again. Every prize needs a cash amount or a certificate.",
      networkFailed: "Could not save the prizes because of a connection problem.",
      partLabel: EDITOR_EN.partLabels.prizes,
      partLabelOfBranch: (branchTitle) => `Prizes of branch ${branchTitle}`,
      loadingName: "Loading prizes",
      loadingLine: "Loading prizes…",
      empty: "No prizes yet.",
      addName: "Add prize",
      rankLabel: "Rank (for example First place)",
      nameLabel: "Prize name",
      cashLabel: "Cash amount (Rp)",
      certificateCheckbox: "Includes a certificate",
      descriptionLabel: "Description",
      deleteName: (number) => `Delete prize ${number}`,
    },
    rounds: {
      saveRefusals: {
        competition_frozen: PUBLISH_WORDS.en.frozenMessage,
        competition_organizer_contact_missing: CONTACT_MISSING_EN,
        forbidden: FORBIDDEN_EN,
        competition_rounds_invalid_payload: BAD_REQUEST_EN,
        competition_rounds_invalid_value:
          "Check the stage details, then try again. The end date cannot be before the start date.",
        competition_rounds_outside_schedule:
          "Check the stage dates. Every stage must be between “Registration closes” and “Event end”.",
        competition_public_edit_blocked_trust_removed:
          PUBLISH_LOCK_WORDS.en.publicEditHeldAfterTrustRemoval,
      },
      saveFallback: "Could not save the stages. Try again.",
      titleMissing: "Check the stage details, then try again. Every stage needs a title.",
      loadFailed: "Could not load the stages.",
      networkFailed: "Could not save the stages because of a connection problem.",
      loadingLine: "Loading stages…",
    },
    topics: {
      saveRefusals: {
        competition_frozen: PUBLISH_WORDS.en.frozenMessage,
        competition_organizer_contact_missing: CONTACT_MISSING_EN,
        forbidden: FORBIDDEN_EN,
        competition_topics_invalid: BAD_REQUEST_EN,
        competition_topics_invalid_value: TOPIC_REFUSALS_EN.competition_topics_invalid_value,
        competition_topics_duplicate: TOPIC_REFUSALS_EN.competition_topics_duplicate,
        competition_topics_too_many: TOPIC_REFUSALS_EN.competition_topics_too_many,
        competition_topics_required: TOPIC_REFUSALS_EN.competition_topics_invalid,
        competition_public_edit_blocked_trust_removed:
          PUBLISH_LOCK_WORDS.en.publicEditHeldAfterTrustRemoval,
      },
      saveFallback: "Could not save the topics. Try again.",
      networkFailed: "Could not save the topics because of a connection problem.",
      loadFailed: "Could not load the topics.",
      loadingLine: "Loading topics…",
      heading: COMPETITION_FIELD_WORDS.en.competition.topics,
      help: `Choose 1 to 5 topics. ${TOPIC_MAIN_LABEL_HINT_EN}`,
      pickOrder: (order) => `(topic ${order})`,
      atLimit: (limit) => (limit === 1 ? "At most 1 topic." : `At most ${limit} topics.`),
      removeName: (topicLabel) => `Remove topic ${topicLabel}`,
      searchPlaceholder: "Search topics",
      openListName: "Open the topic list",
      closeListName: "Close the topic list",
      noMatch: "No topics found.",
      pickRange: (limit) => `Choose 1 to ${limit}`,
      mainLabelHint: TOPIC_MAIN_LABEL_HINT_EN,
    },
    audience: {
      saveRefusals: {
        competition_frozen: PUBLISH_WORDS.en.frozenMessage,
        competition_organizer_contact_missing: CONTACT_MISSING_EN,
        forbidden: FORBIDDEN_EN,
        competition_eligibility_invalid_payload: BAD_REQUEST_EN,
        competition_eligibility_invalid_value:
          "The eligibility information is too long. Shorten it, then try again.",
        competition_changed_during_edit: PUBLISH_LOCK_WORDS.en.changedDuringEdit,
        competition_audience_cannot_be_emptied: PUBLISH_LOCK_WORDS.en.audienceCannotBeEmptied,
        competition_public_edit_blocked_trust_removed:
          PUBLISH_LOCK_WORDS.en.publicEditHeldAfterTrustRemoval,
      },
      saveFallback: "Could not save the information. Try again.",
      networkFailed: "Could not save the information because of a connection problem.",
      loadFailed: "Could not load the eligibility information.",
      heading: EDITOR_EN.sections.eligibility,
      hint: "This is descriptive and does not stop anyone from registering.",
      noteLabel: "Eligibility note",
      notePlaceholder: "Example: priority for senior high and vocational school students.",
    },
    contacts: {
      heading: EDITOR_EN.sections.contacts,
      hint: `People that participants can contact, up to ${MAX_COMPETITION_CONTACTS}. The number is shown on the competition page and opens WhatsApp.`,
      draftNotice:
        "By publishing, you state that every person on this list agrees that their contact details are shown to the public and can appear in search engines.",
      liveNotice:
        "By saving, you state that every person on this list agrees that their contact details are shown to the public and can appear in search engines.",
      saveRefusals: {
        competition_frozen: PUBLISH_WORDS.en.frozenMessage,
        competition_host_check_pending: EDITOR_EN.hostCheckLocked.body,
        forbidden: FORBIDDEN_EN,
        competition_not_found: "Competition not found.",
        competition_invalid_payload: BAD_REQUEST_EN,
        competition_contacts_required: "Add at least one committee contact.",
      },
      saveFallback: "Could not save the contacts. Try again.",
      networkFailed: COMPETITION_REFUSAL_WORDS.en.requestNotSent,
      tooMany: `At most ${MAX_COMPETITION_CONTACTS} committee contacts.`,
      nameRequired: "The contact name is required.",
      nameTooLong: `The contact name is too long. Use ${MAX_CONTACT_NAME_LENGTH} characters at most.`,
      roleRequired: "The contact role is required.",
      roleTooLong: `The contact role is too long. Use ${MAX_CONTACT_ROLE_LENGTH} characters at most.`,
      phoneInvalid:
        "The number is not valid yet. Write the number starting with 0, 62 or a country code with a + sign, for example 0812 3456 7890.",
      phoneRemoved: "This number was deleted at its owner's request and cannot be shown again.",
      nameLabel: "Name",
      phoneLabel: "WhatsApp or phone",
      roleLabel: "Role",
      partLabel: EDITOR_EN.partLabels.contact,
      addName: "Add contact",
      deleteName: (number) => `Delete contact ${number}`,
    },
    documents: {
      saveRefusals: {
        competition_frozen: PUBLISH_WORDS.en.frozenMessage,
        competition_organizer_contact_missing: CONTACT_MISSING_EN,
        forbidden: FORBIDDEN_EN,
        competition_documents_invalid_payload: BAD_REQUEST_EN,
        competition_documents_invalid_value:
          "Check the document list, then try again. A document name cannot be empty or used twice.",
        competition_document_not_found: "Document not found. Reload the page, then try again.",
        competition_document_locked:
          "A document already requested from participants cannot be changed or deleted. Reload the page, then try again.",
        competition_document_list_closed: DOCUMENTS_CLOSED_EN,
        competition_document_add_closed_until_start:
          "New documents cannot be added from the time registration closes until the event starts.",
      },
      saveFallback: "Could not save the document list. Try again.",
      loadFailed: "Could not load the document list.",
      nameMissing: "Check the document list, then try again. Every document needs a name.",
      networkFailed: "Could not save the document list because of a connection problem.",
      lockReason:
        "Already requested from participants, so this document cannot be changed or deleted.",
      nameLabel: "Document name",
      scopeName: (number) => `Requested from (document ${number})`,
      scopes: { each_member: "Every team member", once_per_team: "Once per team" },
      deleteName: (number) => `Delete document ${number}`,
      noteLabel: "Note for participants",
      addNoteName: (number) => `Add note to document ${number}`,
      heading: EDITOR_EN.sections.participantDocuments,
      hint: "Documents already requested from participants cannot be changed or deleted.",
      addName: "Add document",
      limit: (limit) => (limit === 1 ? "Up to 1 document" : `Up to ${limit} documents`),
      loadingLine: "Loading the document list…",
      listClosed: DOCUMENTS_CLOSED_EN,
      addingPaused:
        "Registration has closed, so new documents cannot be added. Participants can still upload the requested documents until the event starts.",
      empty: "No documents have been requested yet.",
    },
    images: {
      uploadFallback: "Could not upload the image. Try again.",
      removeFallback: "Could not delete the image. Try again.",
      reorderFallback: "Could not change the image order. Try again.",
      wrongType: "The image must be JPEG, PNG or WebP.",
      tooLarge: "The image is larger than 8 MB.",
      removed: "Image deleted.",
      removeTitle: (number) => `Delete image ${number}?`,
      removeBody: "This image is removed from the competition and its file is deleted.",
      cancelButton: "Go back",
      removeButton: "Delete image",
      networkFailed: COMPETITION_REFUSAL_WORDS.en.requestNotSent,
      count: (count, limit) => `${count} of ${limit} images`,
      altText: (number) => `Image ${number}`,
      noPreview: "Preview not available.",
      moveEarlierName: (number) => `Move image ${number} earlier`,
      moveLaterName: (number) => `Move image ${number} later`,
      removeName: (number) => `Delete image ${number}`,
      empty: "No images yet.",
      chooseButton: "Choose file",
      fileRules: "JPEG, PNG or WebP, max. 8 MB per image.",
    },
    documentsPart: {
      helpLine:
        "Upload a poster, then add a guidebook or a competition website link if there is one. The reading result is only a suggestion and is saved only after you choose it and save it.",
      readerHeading: "Guidebook and competition website",
    },
  },
};
