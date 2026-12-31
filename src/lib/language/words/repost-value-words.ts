import {
  REPOST_GROUP_LINK_FIELD_LABELS,
  REPOST_GUIDEBOOK_FIELD_LABELS,
  REPOST_PRIZE_ROW_FIELD_LABELS,
  REPOST_STAGE_FIELD_LABELS,
} from "@/lib/reposts/repost-field-labels";
import type { WordsByLanguage } from "../words";
import { AI_FILL_WORDS } from "./ai-fill-words";
import { BRANCH_EDITOR_WORDS } from "./branch-editor-words";
import { COMPETITION_FIELD_WORDS } from "./competition-field-words";
import { COMPETITION_REQUEST_WORDS } from "./competition-request-words";
import { COMPETITION_SECTION_WORDS } from "./competition-section-words";
import { PUBLISH_LOCK_WORDS } from "./publish-lock-words";
import { REPOST_CLAIM_WORDS } from "./repost-claim-words";
import { REPOST_FORM_WORDS } from "./repost-form-words";

// The reasons whose sentence holds nothing that differs between two requests.
type FixedReason =
  | "contact_name_missing"
  | "contact_phone_not_valid"
  | "platform_name_missing"
  | "event_ends_before_start"
  | "results_before_event_end"
  | "wave_end_date_missing"
  | "wave_end_dates_not_rising"
  | "wave_end_after_close"
  | "wave_end_date_on_last_price"
  | "fee_missing"
  | "fee_wave_repeated"
  | "fee_wave_needs_name"
  | "place_holds_contact"
  | "online_has_no_place"
  | "stage_title_missing"
  | "stage_holds_contact"
  | "stage_start_missing"
  | "stage_ends_before_start"
  | "audience_and_not_stated"
  | "prize_holds_contact"
  | "prize_title_missing"
  | "prize_description_missing"
  | "guidebook_wrong_type"
  | "guidebook_size_not_valid"
  | "guidebook_too_large"
  | "guidebook_not_uploaded"
  | "guidebook_upload_expired"
  | "guidebook_already_attached"
  | "guidebook_not_found"
  | "guidebook_entry_not_found"
  | "guidebook_link_or_file"
  | "guidebook_repeated"
  | "guidebook_name_link"
  | "title_missing"
  | "title_address_taken"
  | "website_social_media"
  | "website_not_public"
  | "post_as_fixed"
  | "address_just_taken"
  | "address_taken_in_institution"
  | "field_staff_only"
  | "field_locked_by_claim"
  | "image_wrong_type"
  | "image_size_not_valid"
  | "image_too_large"
  | "image_not_uploaded"
  | "image_upload_expired"
  | "image_already_attached"
  | "image_order_mismatch"
  | "reading_document_wrong_type"
  | "claim_document_wrong_type"
  | "document_size_not_valid"
  | "document_too_large"
  | "document_not_uploaded"
  | "document_upload_expired"
  | "document_already_attached"
  | "proof_type_missing"
  | "claim_action_missing"
  | "claim_target_missing"
  | "email_missing"
  | "email_not_valid"
  | "request_reason_missing"
  | "takedown_scope_missing"
  | "takedown_reason_missing"
  | "note_missing"
  | "takedown_only_dismiss";

// The reasons whose sentence names the field it refuses.
type NamedReason =
  | "not_a_web_link"
  | "not_a_date"
  | "not_a_time"
  | "not_a_whole_number"
  | "not_above_zero"
  | "below_one"
  | "min_members_above_max"
  | "first_prize_above_total"
  | "fee_amount_missing";

// The reasons whose sentence holds a limit.
type LimitedReason =
  | "too_long"
  | "over_character_limit"
  | "too_many_contacts"
  | "too_many_branches"
  | "too_many_topics"
  | "too_many_fee_waves"
  | "too_many_prize_rows"
  | "too_many_guidebooks"
  | "too_many_stages";

/** Why a value was refused, as the details of the refusal carry it. */
export type RepostValueReason =
  | { reason: FixedReason | NamedReason }
  | { reason: LimitedReason; limit: number };

// The request keys a refusal can name that no field of the form is labelled by in
// COMPETITION_FIELD_WORDS.
type UnlabelledField =
  | "caption"
  | "websiteUrl"
  | "reason"
  | "requesterEmail"
  | "note"
  | "categoryDescriptions"
  | "categoryRegistrationInstructions"
  | "categoryRegistrationUrls"
  | "categoryPlaces"
  | "categoryFeeWaveNames"
  | "stages"
  | "guidebooks";

type RepostValueWords = {
  fixed: Record<FixedReason, string>;
  named: Record<NamedReason, (fieldName: string) => string>;
  limited: Record<LimitedReason, (fieldName: string, limit: number) => string>;
  fieldNames: Record<UnlabelledField, string>;
  // The fields of one group link, whose request keys also carry the place of the link.
  groupLinkNames: Record<"url" | "description", string>;
  // The fields of one prize row, whose request keys also carry the place of the row.
  prizeRowNames: Record<"title" | "description", string>;
  // The fields of one stage, whose request keys also carry its place.
  stageNames: Record<"title" | "startDate" | "endDate", string>;
  // The fields of one guidebook of the list, whose request keys also carry its place.
  guidebookNames: Record<"name" | "url" | "fileId", string>;
  // A refused value whose answer gives no reason, with and without a name for its field.
  notValid: (fieldName: string) => string;
  notValidUnnamed: string;
};

const notStatedChoiceOf = (language: "id" | "en"): string =>
  BRANCH_EDITOR_WORDS[language].notStatedChoice;

const maxTeamSizeLabelId = COMPETITION_FIELD_WORDS.id.branch.maxTeamSize.toLowerCase();

const charactersEn = (limit: number): string =>
  limit === 1 ? "1 character" : `${limit} characters`;

const tooLongEn = (fieldName: string, limit: number): string =>
  `${fieldName} is too long. Max. ${charactersEn(limit)}.`;

// The server writes its Indonesian sentence from the Indonesian side, so an Indonesian page shows
// the server's sentence. An English page words the reason from the English side.
export const REPOST_VALUE_WORDS: WordsByLanguage<RepostValueWords> = {
  id: {
    fixed: {
      contact_name_missing: COMPETITION_SECTION_WORDS.id.contacts.nameRequired,
      contact_phone_not_valid: "Nomor telepon kontak tidak valid.",
      platform_name_missing: "Isi nama platform lainnya.",
      event_ends_before_start: PUBLISH_LOCK_WORDS.id.timeline.eventEndNotAfterStart,
      results_before_event_end: PUBLISH_LOCK_WORDS.id.timeline.resultBeforeEventEnd,
      wave_end_date_missing: "Hanya gelombang terakhir yang boleh tanpa tanggal akhir.",
      wave_end_dates_not_rising: "Tanggal akhir gelombang harus makin lambat.",
      wave_end_after_close: "Tanggal akhir gelombang tidak boleh setelah penutupan pendaftaran.",
      wave_end_date_on_last_price:
        "Harga terakhir tanpa nama berlaku sampai pendaftaran tutup. Kosongkan tanggalnya atau beri harga ini nama.",
      fee_missing: "Isi minimal satu biaya.",
      fee_wave_repeated: "Dua harga dengan nama dan batas tanggal yang sama tidak bisa disimpan.",
      fee_wave_needs_name: "Harga ini perlu nama. Ketik nama lain.",
      place_holds_contact: "Tempat tidak boleh memuat tautan atau nomor telepon.",
      online_has_no_place: "Lomba daring tidak punya tempat. Kosongkan Tempat atau ubah formatnya.",
      stage_title_missing: "Isi nama jadwal.",
      stage_holds_contact: "Nama jadwal tidak boleh memuat tautan atau nomor telepon.",
      stage_start_missing: "Isi tanggal mulai jadwal ini.",
      stage_ends_before_start: "Tanggal selesai tidak boleh sebelum tanggal mulai.",
      audience_and_not_stated: `Pilih audiens atau ${notStatedChoiceOf("id")}, bukan keduanya.`,
      prize_holds_contact: "Baris hadiah tidak boleh berisi tautan, nama akun, atau nomor telepon.",
      prize_title_missing: "Isi nama hadiah.",
      prize_description_missing: "Isi keterangan hadiah.",
      guidebook_wrong_type: "Berkas harus berupa PDF atau DOCX.",
      guidebook_size_not_valid: "Ukuran berkas tidak valid.",
      guidebook_too_large: "Ukuran berkas melebihi 10 MB.",
      guidebook_not_uploaded: "Berkas belum selesai diunggah.",
      guidebook_upload_expired: "Berkas ini sudah terlalu lama diunggah. Unggah berkasnya lagi.",
      guidebook_already_attached: "Berkas ini sudah dilampirkan.",
      guidebook_not_found: "Berkas dokumen lomba tidak ditemukan pada repost ini.",
      guidebook_entry_not_found:
        "Dokumen lomba tidak ditemukan di repost ini. Muat ulang halaman lalu coba lagi.",
      guidebook_link_or_file: "Setiap dokumen lomba diisi tautan atau berkas, salah satu saja.",
      guidebook_repeated: "Dokumen lomba yang sama tidak boleh dicantumkan dua kali.",
      guidebook_name_link: "Nama dokumen lomba tidak boleh berisi tautan.",
      title_missing: REPOST_FORM_WORDS.id.form.titleNeeded,
      title_address_taken: "Judul ini sudah dipakai. Ubah judul lalu coba lagi.",
      website_social_media:
        "Tautan media sosial tidak bisa dibaca di sini. Pakai tautan situs lomba.",
      website_not_public:
        "Tautan situs harus berupa alamat web publik yang diawali http:// atau https://.",
      post_as_fixed: "Posting sebagai tidak bisa diubah setelah repost tayang.",
      address_just_taken: "Alamat repost ini baru saja dipakai. Coba simpan lagi.",
      address_taken_in_institution: "Alamat lomba tidak tersedia di institusi ini.",
      field_staff_only: "Kolom ini hanya bisa diubah oleh tim Lombakita.",
      field_locked_by_claim: REPOST_FORM_WORDS.id.fields.lockedByClaim,
      image_wrong_type: COMPETITION_SECTION_WORDS.id.images.wrongType,
      image_size_not_valid: "Ukuran gambar tidak valid.",
      image_too_large: COMPETITION_SECTION_WORDS.id.images.tooLarge,
      image_not_uploaded: "Gambar belum selesai diunggah.",
      image_upload_expired: "Gambar ini sudah terlalu lama diunggah. Unggah gambarnya lagi.",
      image_already_attached: "Gambar ini sudah dilampirkan.",
      image_order_mismatch: "Urutan gambar tidak cocok dengan gambar yang ada.",
      reading_document_wrong_type: AI_FILL_WORDS.id.documentWrongType,
      claim_document_wrong_type: REPOST_CLAIM_WORDS.id.documents.wrongType,
      document_size_not_valid: "Ukuran dokumen tidak valid.",
      document_too_large: AI_FILL_WORDS.id.documentTooLarge,
      document_not_uploaded: "Dokumen belum selesai diunggah.",
      document_upload_expired:
        "Dokumen ini diunggah lebih dari 6 hari yang lalu. Unggah sekali lagi.",
      document_already_attached: "Dokumen ini sudah dilampirkan.",
      proof_type_missing: "Pilih cara bukti.",
      claim_action_missing: "Pilih tindakan.",
      claim_target_missing: REPOST_CLAIM_WORDS.id.missing.target,
      email_missing: "Email wajib diisi.",
      email_not_valid: "Email tidak valid.",
      request_reason_missing: "Alasan wajib diisi.",
      takedown_scope_missing: COMPETITION_REQUEST_WORDS.id.takedown.scopeMissing,
      takedown_reason_missing: "Alasan penurunan wajib diisi.",
      note_missing: "Catatan wajib diisi.",
      takedown_only_dismiss: "Repost ini sudah diturunkan. Permintaan ini hanya bisa ditolak.",
    },
    named: {
      not_a_web_link: (fieldName) => `${fieldName} harus diawali http:// atau https://.`,
      not_a_date: (fieldName) => `${fieldName} bukan tanggal valid.`,
      not_a_time: (fieldName) => `Jam pada ${fieldName} tidak valid.`,
      not_a_whole_number: (fieldName) => `${fieldName} harus berupa bilangan bulat yang valid.`,
      not_above_zero: (fieldName) => `${fieldName} harus lebih dari nol.`,
      below_one: (fieldName) => `${fieldName} minimal 1.`,
      min_members_above_max: (fieldName) =>
        `${fieldName} tidak boleh melebihi ${maxTeamSizeLabelId}.`,
      first_prize_above_total: (fieldName) => `${fieldName} tidak boleh melebihi total hadiah.`,
      fee_amount_missing: (fieldName) => `${fieldName} wajib diisi.`,
    },
    limited: {
      too_long: (fieldName, limit) => `${fieldName} terlalu panjang. Maksimal ${limit} karakter.`,
      over_character_limit: (fieldName, limit) => `${fieldName} maksimal ${limit} karakter.`,
      too_many_contacts: (_fieldName, limit) => `Maksimal ${limit} kontak.`,
      too_many_branches: (_fieldName, limit) => `Maksimal ${limit} cabang lomba.`,
      too_many_topics: (fieldName, limit) => `${fieldName} maksimal ${limit}.`,
      too_many_fee_waves: (fieldName, limit) => `${fieldName} maksimal ${limit}.`,
      too_many_prize_rows: (fieldName, limit) => `${fieldName} maksimal ${limit} baris.`,
      too_many_guidebooks: (_fieldName, limit) => `Maksimal ${limit} dokumen lomba.`,
      too_many_stages: (_fieldName, limit) => `Jadwal lain paling banyak ${limit} baris.`,
    },
    fieldNames: {
      caption: "Teks postingan",
      websiteUrl: "Tautan situs",
      reason: "Alasan",
      requesterEmail: "Email",
      note: "Catatan",
      categoryDescriptions: "Deskripsi",
      categoryRegistrationInstructions: "Cara/ketentuan mendaftar",
      categoryRegistrationUrls: "Tautan pendaftaran",
      categoryPlaces: "Tempat",
      categoryFeeWaveNames: "Nama harga",
      stages: "Jadwal lain",
      guidebooks: "Dokumen lomba",
    },
    groupLinkNames: REPOST_GROUP_LINK_FIELD_LABELS,
    prizeRowNames: REPOST_PRIZE_ROW_FIELD_LABELS,
    stageNames: REPOST_STAGE_FIELD_LABELS,
    guidebookNames: REPOST_GUIDEBOOK_FIELD_LABELS,
    notValid: (fieldName) => `${fieldName} tidak valid.`,
    notValidUnnamed: "Isi permintaan tidak valid.",
  },
  en: {
    fixed: {
      contact_name_missing: COMPETITION_SECTION_WORDS.en.contacts.nameRequired,
      contact_phone_not_valid: "The phone number of the contact is not valid.",
      platform_name_missing: "Enter the name of the other platform.",
      event_ends_before_start: PUBLISH_LOCK_WORDS.en.timeline.eventEndNotAfterStart,
      results_before_event_end: PUBLISH_LOCK_WORDS.en.timeline.resultBeforeEventEnd,
      wave_end_date_missing: "Only the last fee period can have no end date.",
      wave_end_dates_not_rising:
        "The end date of a fee period must be later than the one before it.",
      wave_end_after_close: "The end date of a fee period cannot be after registration closes.",
      wave_end_date_on_last_price:
        "The last price without a name holds until registration closes. Empty its date or give this price a name.",
      fee_missing: "Enter at least one fee.",
      fee_wave_repeated: "Two prices cannot share one name and one last day.",
      fee_wave_needs_name: "This price needs a name. Type another one.",
      place_holds_contact: "The venue cannot hold a link or a phone number.",
      online_has_no_place:
        "An online competition has no venue. Empty the venue or change the format.",
      stage_title_missing: "Enter a name for this date.",
      stage_holds_contact: "The name of a date cannot hold a link or a phone number.",
      stage_start_missing: "Enter the first day of this date.",
      stage_ends_before_start: "The last day cannot be before the first day.",
      audience_and_not_stated: `Choose an audience or "${notStatedChoiceOf("en")}", not both.`,
      prize_holds_contact: "A prize row cannot hold a link, an account name or a phone number.",
      prize_title_missing: "Enter the name of the prize.",
      prize_description_missing: "Enter what the winner gets.",
      guidebook_wrong_type: "The file must be a PDF or DOCX.",
      guidebook_size_not_valid: "The size of the file is not valid.",
      guidebook_too_large: "The file is larger than 10 MB.",
      guidebook_not_uploaded: "The file has not finished uploading.",
      guidebook_upload_expired: "This file was uploaded too long ago. Upload the file again.",
      guidebook_already_attached: "This file is already attached.",
      guidebook_not_found: "The competition document file was not found on this repost.",
      guidebook_entry_not_found:
        "The competition document was not found on this repost. Reload the page, then try again.",
      guidebook_link_or_file: "Give each competition document either a link or a file.",
      guidebook_repeated: "The same competition document cannot be listed twice.",
      guidebook_name_link: "A competition document name cannot hold a link.",
      title_missing: REPOST_FORM_WORDS.en.form.titleNeeded,
      title_address_taken: "This title is already in use. Change the title, then try again.",
      website_social_media:
        "A social media link cannot be read here. Use the link of the competition website.",
      website_not_public:
        "The website link must be a public web address that starts with http:// or https://.",
      post_as_fixed: `"${REPOST_FORM_WORDS.en.fields.postAsLabel}" cannot be changed after the repost is live.`,
      address_just_taken: "The address of this repost was just taken. Try saving again.",
      address_taken_in_institution:
        "The address of the competition is not available in this institution.",
      field_staff_only: "Only Lombakita staff can change this field.",
      field_locked_by_claim: REPOST_FORM_WORDS.en.fields.lockedByClaim,
      image_wrong_type: COMPETITION_SECTION_WORDS.en.images.wrongType,
      image_size_not_valid: "The size of the image is not valid.",
      image_too_large: COMPETITION_SECTION_WORDS.en.images.tooLarge,
      image_not_uploaded: "The image has not finished uploading.",
      image_upload_expired: "This image was uploaded too long ago. Upload the image again.",
      image_already_attached: "This image is already attached.",
      image_order_mismatch: "The order of the images does not match the images that are there.",
      reading_document_wrong_type: AI_FILL_WORDS.en.documentWrongType,
      claim_document_wrong_type: REPOST_CLAIM_WORDS.en.documents.wrongType,
      document_size_not_valid: "The size of the document is not valid.",
      document_too_large: AI_FILL_WORDS.en.documentTooLarge,
      document_not_uploaded: "The document has not finished uploading.",
      document_upload_expired: "This document was uploaded more than 6 days ago. Upload it again.",
      document_already_attached: "This document is already attached.",
      proof_type_missing: REPOST_CLAIM_WORDS.en.missing.method,
      claim_action_missing: "Choose an action.",
      claim_target_missing: REPOST_CLAIM_WORDS.en.missing.target,
      email_missing: "Enter an email address.",
      email_not_valid: "The email address is not valid.",
      request_reason_missing: "A reason is required.",
      takedown_scope_missing: COMPETITION_REQUEST_WORDS.en.takedown.scopeMissing,
      takedown_reason_missing: "A reason for the takedown is required.",
      note_missing: "A note is required.",
      takedown_only_dismiss:
        "This repost has already been taken down. This request can only be rejected.",
    },
    named: {
      not_a_web_link: (fieldName) => `${fieldName} must start with http:// or https://.`,
      not_a_date: (fieldName) => `${fieldName} is not a valid date.`,
      not_a_time: (fieldName) => `The time in ${fieldName} is not valid.`,
      not_a_whole_number: (fieldName) => `${fieldName} must be a valid whole number.`,
      not_above_zero: (fieldName) => `${fieldName} must be more than zero.`,
      below_one: (fieldName) => `${fieldName} must be at least 1.`,
      min_members_above_max: (fieldName) =>
        `${fieldName} cannot be more than the maximum team members.`,
      first_prize_above_total: (fieldName) => `${fieldName} cannot be more than the total prizes.`,
      fee_amount_missing: (fieldName) => `${fieldName} is required.`,
    },
    limited: {
      too_long: tooLongEn,
      over_character_limit: tooLongEn,
      too_many_contacts: (_fieldName, limit) =>
        limit === 1 ? "Max. 1 contact." : `Max. ${limit} contacts.`,
      too_many_branches: (_fieldName, limit) =>
        limit === 1 ? "Max. 1 competition branch." : `Max. ${limit} competition branches.`,
      too_many_topics: (_fieldName, limit) =>
        limit === 1 ? "Max. 1 topic." : `Max. ${limit} topics.`,
      too_many_fee_waves: (_fieldName, limit) =>
        limit === 1 ? "Max. 1 fee period." : `Max. ${limit} fee periods.`,
      too_many_prize_rows: (_fieldName, limit) =>
        limit === 1 ? "Max. 1 prize row." : `Max. ${limit} prize rows.`,
      too_many_guidebooks: (_fieldName, limit) =>
        limit === 1 ? "Max. 1 competition document." : `Max. ${limit} competition documents.`,
      too_many_stages: (_fieldName, limit) => `Other dates can hold at most ${limit} rows.`,
    },
    fieldNames: {
      caption: "Post caption",
      websiteUrl: "Competition website link",
      reason: "Reason",
      requesterEmail: "Email",
      note: "Note",
      categoryDescriptions: "Branch description",
      categoryRegistrationInstructions: "Registration steps and terms",
      categoryRegistrationUrls: "Registration link",
      categoryPlaces: "Venue",
      categoryFeeWaveNames: "Price names",
      stages: "Other dates",
      guidebooks: "Competition documents",
    },
    groupLinkNames: { url: "Group link", description: "Group link description" },
    prizeRowNames: { title: "Prize name", description: "Prize" },
    stageNames: { title: "Date name", startDate: "Start date", endDate: "End date" },
    guidebookNames: {
      name: "Competition document name",
      url: "Competition document link",
      fileId: "Competition document file",
    },
    notValid: (fieldName) => `The value of ${fieldName} is not valid.`,
    notValidUnnamed: "One of the values is not valid.",
  },
};
