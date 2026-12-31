import {
  repostFeeBasisOptionsOf,
  repostFeeStateOptionsOf,
  repostSourcePlatformOptionsOf,
} from "@/components/reposts/repost-form-options";
import { CONTACT_REQUIRED_TO_SAVE_MESSAGE } from "@/lib/competitions/competition-contacts";
import { PAYMENT_INSTRUCTIONS_MISSING_TEXT } from "@/lib/errors/error-copy";
import type { WordsByLanguage } from "../words";
import { COMPETITION_EDITOR_WORDS } from "./competition-editor-words";
import { PUBLISH_LOCK_WORDS } from "./publish-lock-words";
import { PUBLISH_WORDS } from "./publish-words";
import { REPOST_FORM_WORDS } from "./repost-form-words";

type FeeSaveRefusalCode =
  | "competition_frozen"
  | "competition_organizer_contact_missing"
  | "competition_not_found"
  | "forbidden"
  | "competition_invalid_value"
  | "competition_fee_locked_after_publish"
  | "competition_fee_blocked_active_registrations"
  | "competition_changed_during_edit"
  | "competition_institution_not_verified"
  | "payment_instructions_missing"
  | "fee_rule_not_in_force"
  | "competition_fee_disclosure_required"
  | "competition_fee_not_enabled";

type BranchSaveRefusalCode =
  | "competition_not_found"
  | "competition_frozen"
  | "competition_public_edit_blocked_trust_removed"
  | "competition_invalid_payload"
  | "competition_invalid_value"
  | "competition_not_draft"
  | "competition_field_immutable"
  | "competition_post_publish_blocked"
  | "competition_publish_validation_failed"
  | "competition_changed_during_edit"
  | "competition_close_waits_for_transfer_review"
  | "competition_categories_locked_after_publish"
  | "competition_category_referenced"
  | "competition_category_close_locked"
  | "competition_category_not_found"
  | "competition_fee_locked_after_publish"
  | "competition_fee_blocked_active_registrations"
  | "competition_institution_not_verified"
  | "payment_instructions_missing"
  | "fee_rule_not_in_force";

// The refusals of the files of a hosted competition that no repost raises.
type HostedFileRefusalCode =
  | "competition_not_found"
  | "competition_frozen"
  | "competition_public_edit_blocked_trust_removed";

type BranchFixedReason =
  | "branches_missing"
  | "free_wave_price"
  | "wave_end_not_before_close"
  | "group_link_missing"
  | "group_link_hidden_characters"
  | "group_link_note_not_one_line"
  | "group_link_note_hidden_characters"
  | "group_link_repeated"
  | "submission_outside_event"
  | "close_not_after_today"
  | "registration_end_not_after_start"
  | "event_start_not_after_registration_end"
  | "minimum_only_lowered_before_close"
  | "implausible_year";

type BranchLimitedReason = "team_size_below_minimum" | "too_many_group_links";

/** Why a value of a hosted branch was refused, as the details of the refusal carry it. */
export type BranchRefusalReason =
  | { reason: BranchFixedReason }
  | { reason: BranchLimitedReason; limit: number };

// Only the English side holds these sentences: an Indonesian page shows the server's own.
type BranchSaveRefusals = {
  codes: Partial<Record<BranchSaveRefusalCode, string>>;
  fixedReasons: Partial<Record<BranchFixedReason, string>>;
  limitedReasons: Partial<Record<BranchLimitedReason, (limit: number) => string>>;
};

type CabangWording = {
  saveFallback: string;
  partLabel: string;
  savePrizesFirstLine: string;
  loadingName: string;
};

type Option = { value: string; label: string };

type BranchEditorWords = {
  hint: string;
  // The branch list of a draft also says that publishing locks it.
  draftHint: string;
  timeHint: string;
  minimumHint: string;
  noMinimumPlaceholder: string;
  prizeHint: string;
  groupLinkHintOfSeveral: string;
  groupLinkHintOfOnly: string;
  scheduleRow: string;
  participantsRow: string;
  descriptionRow: string;
  descriptionPlaceholder: string;
  prizesRow: string;
  dateColumn: string;
  timeColumn: string;
  closingTimeName: string;
  submissionTimeName: string;
  resultsLine: string;
  resultsTimeName: string;
  choosePlaceholder: string;
  freeChoice: string;
  paidChoice: string;
  notStatedChoice: string;
  untilRegistrationCloses: string;
  addFeePeriodName: string;
  deleteFeePeriodName: (number: number) => string;
  branchName: (number: number) => string;
  onlyBranchHeading: string;
  branchesHeading: string;
  addBranchName: string;
  branchLimit: (limit: number) => string;
  deleteBranchName: (number: number) => string;
  several: CabangWording;
  only: CabangWording;
  saveRefusals: BranchSaveRefusals;
  hostedFileRefusals: { codes: Partial<Record<HostedFileRefusalCode, string>> };
  feeHeading: string;
  feeSaveRefusals: Record<FeeSaveRefusalCode, string>;
  feeSaveFallback: string;
  feeNetworkFailed: string;
  paymentWindowNoteOfSeveral: string;
  paymentWindowNoteOfOnly: string;
  // The free lines name the step where a branch sets its price, and the name is drawn as a link.
  priceStepName: string;
  allBranchesFreeLine: string;
  onlyBranchFreeLine: string;
  paymentWindowLabel: string;
  paymentWindowHint: string;
  paymentWindowUnit: (days: string) => string;
  loadingFeeName: string;
  feeStateOptions: ReadonlyArray<Option>;
  feeBasisOptions: ReadonlyArray<Option>;
  sourcePlatformOptions: ReadonlyArray<Option>;
};

const EDITOR_ID = COMPETITION_EDITOR_WORDS.id;
const EDITOR_EN = COMPETITION_EDITOR_WORDS.en;

const HINT_ID = "Satu cabang untuk setiap lomba yang diikuti peserta.";
const HINT_EN = "One branch for each competition that participants enter.";

const NOT_VERIFIED_EN =
  "The institution must be verified before it can charge a registration fee. Free competitions can still be published.";
const PAYMENT_DETAILS_MISSING_EN =
  "The payment details of the institution are not filled in yet. The institution owner fills them in under Settings.";
const SERVICE_FEE_RATE_MISSING_EN =
  "The Lombakita service fee rate is not set up yet, so paid registration cannot be turned on yet. Contact Lombakita staff.";

const HOSTED_FILE_REFUSALS_EN = {
  competition_not_found: EDITOR_EN.saveRefusals.competition_not_found,
  competition_frozen: EDITOR_EN.saveRefusals.competition_frozen,
  competition_public_edit_blocked_trust_removed:
    EDITOR_EN.saveRefusals.competition_public_edit_blocked_trust_removed,
};

const SAVE_REFUSALS_EN: BranchSaveRefusals = {
  codes: {
    ...HOSTED_FILE_REFUSALS_EN,
    competition_invalid_payload: EDITOR_EN.saveRefusals.competition_invalid_payload,
    competition_invalid_value: EDITOR_EN.saveRefusals.competition_invalid_value,
    competition_not_draft: "This competition can no longer be changed.",
    competition_field_immutable: EDITOR_EN.saveRefusals.competition_field_immutable,
    competition_post_publish_blocked: EDITOR_EN.saveRefusals.competition_post_publish_blocked,
    competition_publish_validation_failed:
      EDITOR_EN.saveRefusals.competition_publish_validation_failed,
    competition_changed_during_edit: PUBLISH_LOCK_WORDS.en.changedDuringEdit,
    competition_close_waits_for_transfer_review: PUBLISH_LOCK_WORDS.en.closeWaitsForTransferReview,
    competition_categories_locked_after_publish:
      "The list of branches is locked after the competition is published. Branches cannot be added or removed.",
    competition_category_referenced:
      "This branch already has registrants, teams or a fee consent, so it cannot be deleted.",
    competition_category_close_locked:
      "The registration close of this branch cannot be changed because the branch is already canceled or confirmed.",
    competition_category_not_found: "The branch was not found in this competition.",
    competition_fee_locked_after_publish: PUBLISH_LOCK_WORDS.en.lockedField.feeAmount,
    competition_fee_blocked_active_registrations:
      PUBLISH_LOCK_WORDS.en.draftPriceHeldByRegistrations,
    competition_institution_not_verified: NOT_VERIFIED_EN,
    payment_instructions_missing: PAYMENT_DETAILS_MISSING_EN,
    fee_rule_not_in_force: SERVICE_FEE_RATE_MISSING_EN,
  },
  fixedReasons: {
    branches_missing: "A competition needs at least one branch.",
    free_wave_price: "The price of every fee period must be more than Rp0.",
    wave_end_not_before_close:
      "The end date of a fee period must be before the branch's registration closing date.",
    group_link_missing: "Enter the address of the group link.",
    group_link_hidden_characters: "The group link holds hidden characters. Type the link again.",
    group_link_note_not_one_line: "The group link description must be on one line.",
    group_link_note_hidden_characters:
      "The group link description holds hidden characters. Type the description again.",
    group_link_repeated: "This group link is already on this branch.",
    submission_outside_event:
      "The submission deadline must be after the competition starts and no later than when it ends.",
    close_not_after_today: "The registration close date must be after today.",
    registration_end_not_after_start: PUBLISH_LOCK_WORDS.en.timeline.registrationEndNotAfterStart,
    event_start_not_after_registration_end:
      PUBLISH_LOCK_WORDS.en.timeline.eventStartNotAfterRegistrationEnd,
    minimum_only_lowered_before_close: PUBLISH_LOCK_WORDS.en.minimumLowerBeforeClose,
    implausible_year: PUBLISH_LOCK_WORDS.en.timeline.implausibleYear,
  },
  limitedReasons: {
    team_size_below_minimum: (limit) =>
      `In team mode, set the minimum team members to ${limit} or more.`,
    too_many_group_links: (limit) =>
      limit === 1 ? "Max. 1 group link per branch." : `Max. ${limit} group links per branch.`,
  },
};

const OPTION_LABELS_ID = REPOST_FORM_WORDS.id.optionLabels;
const OPTION_LABELS_EN = REPOST_FORM_WORDS.en.optionLabels;

export const BRANCH_EDITOR_WORDS: WordsByLanguage<BranchEditorWords> = {
  id: {
    hint: HINT_ID,
    draftHint: `${HINT_ID} Daftar cabang terkunci setelah lomba tayang.`,
    timeHint: "Kosongkan bila hanya tanggal yang disebutkan. Berlaku pukul\u00a023.59\u00a0WIB.",
    minimumHint:
      "Kosongkan bila tidak ada minimum. Satu individu atau satu tim dihitung satu pendaftaran.",
    noMinimumPlaceholder: "Tanpa minimum",
    prizeHint: "Nominal tunai hanya ditampilkan, karena pembayaran belum aktif.",
    groupLinkHintOfSeveral:
      "Hanya peserta cabang ini yang melihatnya. Untuk cabang berbayar, tautan tampil setelah bukti transfer diterima. Tautan yang sudah terkirim tidak bisa ditarik. Ganti tautan grup jika ada peserta yang dikeluarkan. Peserta mendapat pemberitahuan saat tautan ditambah, diganti atau dihapus, dan tidak saat keterangannya saja yang diubah.",
    groupLinkHintOfOnly:
      "Hanya peserta lomba ini yang melihatnya. Untuk lomba berbayar, tautan tampil setelah bukti transfer diterima. Tautan yang sudah terkirim tidak bisa ditarik. Ganti tautan grup jika ada peserta yang dikeluarkan. Peserta mendapat pemberitahuan saat tautan ditambah, diganti atau dihapus, dan tidak saat keterangannya saja yang diubah.",
    scheduleRow: "Jadwal cabang",
    participantsRow: "Peserta",
    descriptionRow: "Deskripsi",
    descriptionPlaceholder: "Ceritakan isi cabang ini…",
    prizesRow: "Hadiah",
    dateColumn: "Tanggal",
    timeColumn: "Jam",
    closingTimeName: "Jam penutupan",
    submissionTimeName: "Jam pengumpulan",
    resultsLine: "Pengumuman hasil",
    resultsTimeName: "Jam pengumuman",
    choosePlaceholder: "Pilih",
    freeChoice: "Gratis",
    paidChoice: "Berbayar",
    notStatedChoice: "Tidak disebut",
    untilRegistrationCloses: "sampai pendaftaran ditutup",
    addFeePeriodName: "Tambah gelombang",
    deleteFeePeriodName: (number) => `Hapus gelombang ${number}`,
    branchName: (number) => `Cabang ${number}`,
    onlyBranchHeading: "Detail lomba",
    branchesHeading: EDITOR_ID.sections.cabang,
    addBranchName: "Tambah cabang lomba",
    branchLimit: (limit) => `Paling banyak ${limit} cabang`,
    deleteBranchName: (number) => `Hapus cabang ${number}`,
    several: {
      saveFallback: "Cabang lomba gagal disimpan. Coba lagi.",
      partLabel: EDITOR_ID.partLabels.cabang,
      savePrizesFirstLine: "Simpan cabang ini dulu untuk mengisi hadiahnya.",
      loadingName: "Memuat cabang lomba",
    },
    only: {
      saveFallback: "Detail lomba gagal disimpan. Coba lagi.",
      partLabel: "Detail lomba",
      savePrizesFirstLine: "Simpan detail lomba dulu untuk mengisi hadiahnya.",
      loadingName: "Memuat detail lomba",
    },
    saveRefusals: { codes: {}, fixedReasons: {}, limitedReasons: {} },
    hostedFileRefusals: { codes: {} },
    feeHeading: EDITOR_ID.sections.fee,
    feeSaveRefusals: {
      competition_frozen: PUBLISH_WORDS.id.frozenMessage,
      competition_organizer_contact_missing: CONTACT_REQUIRED_TO_SAVE_MESSAGE,
      competition_not_found: "Lomba tidak ditemukan.",
      forbidden: "Anda tidak punya akses untuk mengatur biaya pendaftaran.",
      competition_invalid_value:
        "Periksa biaya, mata uang, dan batas waktu pembayaran lalu coba lagi.",
      competition_fee_locked_after_publish: PUBLISH_LOCK_WORDS.id.lockedField.feeAmount,
      competition_fee_blocked_active_registrations:
        PUBLISH_LOCK_WORDS.id.draftPriceHeldByRegistrations,
      competition_changed_during_edit: PUBLISH_LOCK_WORDS.id.changedDuringEdit,
      competition_institution_not_verified:
        "Institusi harus terverifikasi sebelum dapat memungut biaya pendaftaran. Lomba gratis tetap dapat dipublikasikan.",
      payment_instructions_missing: PAYMENT_INSTRUCTIONS_MISSING_TEXT,
      fee_rule_not_in_force:
        "Tarif layanan Lombakita belum dikonfigurasi, sehingga pendaftaran berbayar belum dapat diaktifkan. Hubungi tim Lombakita.",
      competition_fee_disclosure_required:
        "Setujui rincian biaya layanan Lombakita sebelum mengaktifkan pendaftaran berbayar.",
      competition_fee_not_enabled: "Biaya pendaftaran belum aktif.",
    },
    feeSaveFallback: "Biaya pendaftaran gagal disimpan. Coba lagi.",
    feeNetworkFailed: "Biaya pendaftaran gagal disimpan karena gangguan koneksi.",
    paymentWindowNoteOfSeveral:
      "Harga diatur per gelombang di setiap cabang. Di sini Anda mengatur batas waktu pembayaran.",
    paymentWindowNoteOfOnly:
      "Harga diatur per gelombang di bagian Detail dan peserta. Di sini Anda mengatur batas waktu pembayaran.",
    priceStepName: EDITOR_ID.stepTitles[2],
    allBranchesFreeLine:
      "Semua cabang gratis. Biaya pendaftaran diatur per cabang di bagian Detail dan peserta.",
    onlyBranchFreeLine: "Lomba ini gratis. Biaya pendaftaran diatur di bagian Detail dan peserta.",
    paymentWindowLabel: "Batas waktu pembayaran",
    paymentWindowHint: "Peserta yang belum membayar setelah batas ini kehilangan pendaftarannya.",
    paymentWindowUnit: () => "hari",
    loadingFeeName: "Memuat biaya pendaftaran",
    feeStateOptions: repostFeeStateOptionsOf(OPTION_LABELS_ID),
    feeBasisOptions: repostFeeBasisOptionsOf(OPTION_LABELS_ID),
    sourcePlatformOptions: repostSourcePlatformOptionsOf(OPTION_LABELS_ID),
  },
  en: {
    hint: HINT_EN,
    draftHint: `${HINT_EN} The branch list is locked after the competition goes live.`,
    timeHint: "Leave this empty if only a date is stated. The time is then\u00a023:59\u00a0WIB.",
    minimumHint:
      "Leave this empty if there is no minimum. One individual or one team counts as one registration.",
    noMinimumPlaceholder: "No minimum",
    prizeHint: "Cash amounts are only displayed, because payment is not active yet.",
    groupLinkHintOfSeveral:
      "Only participants of this branch see it. For a paid branch, the link shows after the proof of transfer is accepted. A link that has been sent cannot be taken back. Replace the group link if a participant is removed. Participants are notified when a link is added, replaced or deleted, and not when only its description is changed.",
    groupLinkHintOfOnly:
      "Only participants of this competition see it. For a paid competition, the link shows after the proof of transfer is accepted. A link that has been sent cannot be taken back. Replace the group link if a participant is removed. Participants are notified when a link is added, replaced or deleted, and not when only its description is changed.",
    scheduleRow: "Branch schedule",
    participantsRow: "Participants",
    descriptionRow: "Description",
    descriptionPlaceholder: "Describe what this branch is about…",
    prizesRow: "Prizes",
    dateColumn: "Date",
    timeColumn: "Time",
    closingTimeName: "Closing time",
    submissionTimeName: "Submission time",
    resultsLine: "Results announcement",
    resultsTimeName: "Announcement time",
    choosePlaceholder: "Choose",
    freeChoice: "Free",
    paidChoice: "Paid",
    notStatedChoice: "Not stated",
    untilRegistrationCloses: "until registration closes",
    addFeePeriodName: "Add fee period",
    deleteFeePeriodName: (number) => `Delete fee period ${number}`,
    branchName: (number) => `Branch ${number}`,
    onlyBranchHeading: "Competition details",
    branchesHeading: EDITOR_EN.sections.cabang,
    addBranchName: "Add competition branch",
    branchLimit: (limit) => (limit === 1 ? "Up to 1 branch" : `Up to ${limit} branches`),
    deleteBranchName: (number) => `Delete branch ${number}`,
    several: {
      saveFallback: "Could not save the competition branches. Try again.",
      partLabel: EDITOR_EN.partLabels.cabang,
      savePrizesFirstLine: "Save this branch first to fill in its prizes.",
      loadingName: "Loading competition branches",
    },
    only: {
      saveFallback: "Could not save the competition details. Try again.",
      partLabel: "Competition details",
      savePrizesFirstLine: "Save the competition details first to fill in the prizes.",
      loadingName: "Loading competition details",
    },
    saveRefusals: SAVE_REFUSALS_EN,
    hostedFileRefusals: { codes: HOSTED_FILE_REFUSALS_EN },
    feeHeading: EDITOR_EN.sections.fee,
    feeSaveRefusals: {
      competition_frozen: PUBLISH_WORDS.en.frozenMessage,
      competition_organizer_contact_missing:
        EDITOR_EN.saveRefusals.competition_organizer_contact_missing,
      competition_not_found: "Competition not found.",
      forbidden: "You do not have access to set the registration fee.",
      competition_invalid_value:
        "Check the fee, the currency and the payment deadline, then try again.",
      competition_fee_locked_after_publish: PUBLISH_LOCK_WORDS.en.lockedField.feeAmount,
      competition_fee_blocked_active_registrations:
        PUBLISH_LOCK_WORDS.en.draftPriceHeldByRegistrations,
      competition_changed_during_edit: PUBLISH_LOCK_WORDS.en.changedDuringEdit,
      competition_institution_not_verified: NOT_VERIFIED_EN,
      payment_instructions_missing: PAYMENT_DETAILS_MISSING_EN,
      fee_rule_not_in_force: SERVICE_FEE_RATE_MISSING_EN,
      competition_fee_disclosure_required:
        "Approve the Lombakita service fee details before you turn on paid registration.",
      competition_fee_not_enabled: "The registration fee is not active yet.",
    },
    feeSaveFallback: "Could not save the registration fee. Try again.",
    feeNetworkFailed: "Could not save the registration fee because of a connection problem.",
    paymentWindowNoteOfSeveral:
      "Prices are set per fee period in each branch. Here you set the payment deadline.",
    paymentWindowNoteOfOnly:
      "Prices are set per fee period in the Details and participants section. Here you set the payment deadline.",
    priceStepName: EDITOR_EN.stepTitles[2],
    allBranchesFreeLine:
      "All branches are free. The registration fee is set per branch in the Details and participants section.",
    onlyBranchFreeLine:
      "This competition is free. The registration fee is set in the Details and participants section.",
    paymentWindowLabel: "Payment deadline",
    paymentWindowHint:
      "A participant who has not paid and sent a proof of transfer by this deadline loses their registration.",
    paymentWindowUnit: (days) => (days === "1" ? "day" : "days"),
    loadingFeeName: "Loading the registration fee",
    feeStateOptions: repostFeeStateOptionsOf(OPTION_LABELS_EN),
    feeBasisOptions: repostFeeBasisOptionsOf(OPTION_LABELS_EN),
    sourcePlatformOptions: repostSourcePlatformOptionsOf(OPTION_LABELS_EN),
  },
};
