import type { ImageFrame } from "@/lib/media/image-frames";
import type { InstitutionType } from "@/server/db/schema";
import type { WordsByLanguage } from "../words";
import { COMPETITION_REFUSAL_WORDS } from "./competition-refusal-words";
import { INSTITUTION_FRAME_WORDS } from "./institution-frame-words";
import { ORGANIZER_PUBLIC_WORDS } from "./organizer-public-words";
import { UI_WORDS } from "./ui-words";

type PictureWords = {
  cropTitle: string;
  saveButton: string;
  pickButton: string;
  removeName: string;
  uploaded: string;
  removed: string;
};

type LoadRefusalCode = "institution_invalid_value" | "forbidden";

type IdentityRefusalCode =
  | "forbidden"
  | "institution_invalid_payload"
  | "institution_protected_fields"
  | "institution_invalid_fields"
  | "institution_invalid_value"
  | "institution_display_name_reserved"
  | "institution_slug_reserved"
  | "institution_slug_conflicts_with_username"
  | "institution_tick_removal_unconfirmed";

type ProfileRefusalCode =
  | "forbidden"
  | "institution_profile_invalid_payload"
  | "institution_profile_invalid_fields"
  | "institution_profile_invalid_value"
  | "institution_tick_removal_unconfirmed";

type InstitutionSettingsWords = {
  title: string;
  institutionTypes: Record<InstitutionType, string>;
  identityHeading: string;
  identityLoadingName: string;
  nameLabel: string;
  slugLabel: string;
  socialBioNote: string;
  profileHeading: string;
  profileLoadingName: string;
  profileShownWhere: string;
  logoLabel: string;
  coverLabel: string;
  aboutLabel: string;
  aboutHelp: string;
  contactNameLabel: string;
  contactEmailLabel: string;
  contactPhoneLabel: string;
  emptyLinkHelp: string;
  backName: string;
  unsavedNote: string;
  saveButton: string;
  nameTooShort: string;
  slugTooShort: string;
  saved: string;
  profileSaved: string;
  movingToNewAddress: string;
  requestNotSent: string;
  profileNotLoaded: string;
  profileNotSavedOffline: string;
  tickRemoval: {
    title: string;
    renameBody: string;
    websiteBody: string;
    keepButton: string;
    renameButton: string;
    websiteButton: string;
  };
  refusals: {
    load: Record<LoadRefusalCode, string>;
    identity: Record<IdentityRefusalCode, string>;
    profile: Record<ProfileRefusalCode, string>;
  };
  // What a refusal without a sentence of its own says, by the action that was refused.
  fallbacks: Record<"load" | "identity" | "profile", string>;
  logo: PictureWords & { hint: string };
  cover: PictureWords & { hint: (frame: ImageFrame) => string };
};

const INVALID_PAYLOAD_ID = "Permintaan tidak dapat diproses. Muat ulang halaman lalu coba lagi.";
const INVALID_PAYLOAD_EN = "The request cannot be processed. Reload the page, then try again.";

const TICK_REMOVAL_UNCONFIRMED_ID = "Perubahan ini mencabut centang. Setujui peringatannya dulu.";
const TICK_REMOVAL_UNCONFIRMED_EN = "This change removes the checkmark. Approve the warning first.";

const TICK_REMOVAL_CONSEQUENCE_ID =
  "Selama itu, lomba berbayar baru tidak dapat diterbitkan dan peserta lomba berbayar yang sedang berjalan tidak dapat membayar.";
const TICK_REMOVAL_CONSEQUENCE_EN =
  "Without the checkmark, new paid competitions cannot be published and running competitions take no new paid registrations. Participants who already have a payment waiting can still pay.";

export const INSTITUTION_SETTINGS_WORDS: WordsByLanguage<InstitutionSettingsWords> = {
  id: {
    title: "Pengaturan institusi",
    institutionTypes: ORGANIZER_PUBLIC_WORDS.id.institutionTypes,
    identityHeading: "Identitas institusi",
    identityLoadingName: "Memuat data institusi",
    nameLabel: INSTITUTION_FRAME_WORDS.id.create.nameLabel,
    slugLabel: INSTITUTION_FRAME_WORDS.id.create.slugLabel,
    socialBioNote: "Perbarui juga tautan di bio media sosial Anda ke alamat baru.",
    profileHeading: "Profil penyelenggara",
    profileLoadingName: "Memuat profil penyelenggara",
    profileShownWhere: "Informasi ini tampil di halaman lomba yang Anda selenggarakan.",
    logoLabel: "Logo",
    coverLabel: "Sampul",
    aboutLabel: "Tentang",
    aboutHelp: "Deskripsi singkat organisasi Anda (maksimal 2000 karakter).",
    contactNameLabel: "Nama Narahubung",
    contactEmailLabel: "Email Narahubung",
    contactPhoneLabel: "Telepon Narahubung",
    emptyLinkHelp: "Kosongkan tautan yang tidak ingin ditampilkan.",
    backName: UI_WORDS.id.backArrow.plainName,
    unsavedNote: "Belum disimpan",
    saveButton: "Simpan",
    nameTooShort: INSTITUTION_FRAME_WORDS.id.create.nameTooShort,
    slugTooShort: "Slug minimal terdiri dari 3 karakter.",
    saved: "Pengaturan institusi berhasil disimpan.",
    profileSaved: "Profil penyelenggara berhasil disimpan.",
    movingToNewAddress: "Memindahkan ke alamat baru…",
    requestNotSent: COMPETITION_REFUSAL_WORDS.id.requestNotSent,
    profileNotLoaded: "Gagal memuat profil penyelenggara.",
    profileNotSavedOffline: "Gagal menyimpan profil karena gangguan koneksi.",
    tickRemoval: {
      title: "Centang akan dicabut",
      renameBody: `Nama baru berbeda dari nama yang sudah diperiksa, jadi institusi ini kehilangan centangnya. ${TICK_REMOVAL_CONSEQUENCE_ID}`,
      websiteBody: `Mengganti situs web institusi yang terverifikasi mencabut centangnya sampai lolos pemeriksaan lagi. ${TICK_REMOVAL_CONSEQUENCE_ID}`,
      keepButton: "Batal",
      renameButton: "Ganti nama dan cabut centang",
      websiteButton: "Simpan dan cabut centang",
    },
    refusals: {
      load: {
        institution_invalid_value: "Institusi tidak ditemukan. Periksa tautan lalu coba lagi.",
        forbidden: "Hanya pemilik institusi yang dapat membuka pengaturan ini.",
      },
      identity: {
        forbidden: "Hanya pemilik institusi yang dapat mengubah pengaturan ini.",
        institution_invalid_payload: INVALID_PAYLOAD_ID,
        institution_protected_fields: INVALID_PAYLOAD_ID,
        institution_invalid_fields: INVALID_PAYLOAD_ID,
        institution_invalid_value:
          INSTITUTION_FRAME_WORDS.id.create.refusals.institution_invalid_value,
        institution_display_name_reserved:
          INSTITUTION_FRAME_WORDS.id.create.refusals.institution_display_name_reserved,
        institution_slug_reserved:
          INSTITUTION_FRAME_WORDS.id.create.refusals.institution_slug_reserved,
        institution_slug_conflicts_with_username:
          "Slug ini sudah dipakai sebagai username. Pilih slug lain.",
        institution_tick_removal_unconfirmed: TICK_REMOVAL_UNCONFIRMED_ID,
      },
      profile: {
        forbidden: "Hanya pemilik institusi yang dapat mengubah profil penyelenggara.",
        institution_profile_invalid_payload: INVALID_PAYLOAD_ID,
        institution_profile_invalid_fields: INVALID_PAYLOAD_ID,
        institution_profile_invalid_value:
          "Periksa kontak, situs web, dan tautan media sosial lalu coba lagi.",
        institution_tick_removal_unconfirmed: TICK_REMOVAL_UNCONFIRMED_ID,
      },
    },
    fallbacks: {
      load: "Pengaturan institusi gagal dimuat. Muat ulang halaman lalu coba lagi.",
      identity: "Pengaturan institusi gagal disimpan. Coba lagi.",
      profile: "Gagal menyimpan profil. Coba lagi.",
    },
    logo: {
      cropTitle: "Sesuaikan logo institusi",
      saveButton: "Simpan logo",
      pickButton: "Logo",
      removeName: "Hapus logo institusi",
      uploaded: "Logo institusi diperbarui.",
      removed: "Logo institusi dihapus.",
      hint: "JPG, PNG, atau WebP · maks 5 MB",
    },
    cover: {
      cropTitle: "Sesuaikan sampul institusi",
      saveButton: "Simpan sampul",
      pickButton: "Sampul",
      removeName: "Hapus sampul institusi",
      uploaded: "Sampul institusi diperbarui.",
      removed: "Sampul institusi dihapus.",
      hint: ({ outputWidth, outputHeight }) =>
        `JPG, PNG, atau WebP · maks 8 MB · dipotong ke ${outputWidth}×${outputHeight}`,
    },
  },
  en: {
    title: "Institution settings",
    institutionTypes: ORGANIZER_PUBLIC_WORDS.en.institutionTypes,
    identityHeading: "Institution identity",
    identityLoadingName: "Loading institution data",
    nameLabel: INSTITUTION_FRAME_WORDS.en.create.nameLabel,
    slugLabel: INSTITUTION_FRAME_WORDS.en.create.slugLabel,
    socialBioNote: "Also update the link in your social media bio to the new address.",
    profileHeading: "Organizer profile",
    profileLoadingName: "Loading organizer profile",
    profileShownWhere: "This information appears on the pages of the competitions you organize.",
    logoLabel: "Logo",
    coverLabel: "Cover",
    aboutLabel: "About",
    aboutHelp: "A short description of your organization (up to 2,000 characters).",
    contactNameLabel: "Contact name",
    contactEmailLabel: "Contact email",
    contactPhoneLabel: "Contact phone",
    emptyLinkHelp: "Leave a link empty if you do not want to show it.",
    backName: UI_WORDS.en.backArrow.plainName,
    unsavedNote: "Not saved yet",
    saveButton: "Save",
    nameTooShort: INSTITUTION_FRAME_WORDS.en.create.nameTooShort,
    slugTooShort: "The slug needs at least 3 characters.",
    saved: "Institution settings saved.",
    profileSaved: "Organizer profile saved.",
    movingToNewAddress: "Moving to the new address…",
    requestNotSent: COMPETITION_REFUSAL_WORDS.en.requestNotSent,
    profileNotLoaded: "Could not load the organizer profile.",
    profileNotSavedOffline: "Could not save the profile because of a connection problem.",
    tickRemoval: {
      title: "The checkmark will be removed",
      renameBody: `The new name differs from the name that was checked, so this institution loses its checkmark. ${TICK_REMOVAL_CONSEQUENCE_EN}`,
      websiteBody: `Changing the website of a verified institution removes its checkmark until it passes a check again. ${TICK_REMOVAL_CONSEQUENCE_EN}`,
      keepButton: "Go back",
      renameButton: "Change the name and remove the checkmark",
      websiteButton: "Save and remove the checkmark",
    },
    refusals: {
      load: {
        institution_invalid_value: "The institution was not found. Check the link, then try again.",
        forbidden: "Only an owner of the institution can open these settings.",
      },
      identity: {
        forbidden: "Only an owner of the institution can change these settings.",
        institution_invalid_payload: INVALID_PAYLOAD_EN,
        institution_protected_fields: INVALID_PAYLOAD_EN,
        institution_invalid_fields: INVALID_PAYLOAD_EN,
        institution_invalid_value:
          INSTITUTION_FRAME_WORDS.en.create.refusals.institution_invalid_value,
        institution_display_name_reserved:
          INSTITUTION_FRAME_WORDS.en.create.refusals.institution_display_name_reserved,
        institution_slug_reserved:
          INSTITUTION_FRAME_WORDS.en.create.refusals.institution_slug_reserved,
        institution_slug_conflicts_with_username:
          "This slug is already used as a username. Choose another slug.",
        institution_tick_removal_unconfirmed: TICK_REMOVAL_UNCONFIRMED_EN,
      },
      profile: {
        forbidden: "Only an owner of the institution can change the organizer profile.",
        institution_profile_invalid_payload: INVALID_PAYLOAD_EN,
        institution_profile_invalid_fields: INVALID_PAYLOAD_EN,
        institution_profile_invalid_value:
          "Check the contact details, the website and the social media links, then try again.",
        institution_tick_removal_unconfirmed: TICK_REMOVAL_UNCONFIRMED_EN,
      },
    },
    fallbacks: {
      load: "Could not load the institution settings. Reload the page, then try again.",
      identity: "Could not save the institution settings. Try again.",
      profile: "Could not save the profile. Try again.",
    },
    logo: {
      cropTitle: "Adjust the institution logo",
      saveButton: "Save logo",
      pickButton: "Logo",
      removeName: "Delete the institution logo",
      uploaded: "Institution logo updated.",
      removed: "Institution logo deleted.",
      hint: "JPG, PNG or WebP · max. 5 MB",
    },
    cover: {
      cropTitle: "Adjust the institution cover",
      saveButton: "Save cover",
      pickButton: "Cover",
      removeName: "Delete the institution cover",
      uploaded: "Institution cover updated.",
      removed: "Institution cover deleted.",
      hint: ({ outputWidth, outputHeight }) =>
        `JPG, PNG or WebP · max. 8 MB · cropped to ${outputWidth}×${outputHeight}`,
    },
  },
};
