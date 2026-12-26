import {
  RESUME_DOC_UNSUPPORTED_MESSAGE,
  RESUME_SIGNATURE_MISMATCH_MESSAGE,
} from "@/server/user-profile/profile-files-core";
import { RELOAD_THEN_UPLOAD_MESSAGE } from "@/lib/errors/error-copy";
import type { ImageFrame } from "@/lib/media/image-frames";
import type { WordsByLanguage } from "../words";

type ProfileFileWords = {
  // Keyed by the code the server refuses with, or the browser's own check before the request.
  refusals: Record<
    | "profile_resume_doc_unsupported"
    | "profile_resume_signature_mismatch"
    | "profile_resume_not_found"
    | "profile_file_invalid_payload"
    | "profile_file_type_not_allowed"
    | "profile_file_too_large"
    | "profile_file_unavailable"
    | "profile_file_invalid_key"
    | "profile_file_not_found"
    | "profile_collection_limit_reached"
    | "rate_limited",
    string
  >;
  uploadFailed: string;
  removeFailed: string;
  visibilityFailed: string;
  cvReadFailed: string;
  cvImportFailed: string;
  connectionFailed: string;
  invalidUploadAnswer: string;
  storageUploadFailed: string;
  media: {
    saveButton: string;
    avatarHint: string;
    avatarCropTitle: string;
    avatarChangeButton: string;
    avatarRemoveName: string;
    avatarUploaded: string;
    avatarRemoved: string;
    bannerHint: (frame: ImageFrame) => string;
    bannerCropTitle: string;
    bannerChangeButton: string;
    bannerRemoveName: string;
    bannerUploaded: string;
    bannerRemoved: string;
  };
  resume: {
    heading: string;
    overwriteHintName: string;
    overwriteNote: string;
    privacyHintName: string;
    privacyNote: string;
    publicCheckbox: string;
    viewLink: string;
    pickButton: string;
    removeName: string;
    fileRule: string;
    uploaded: string;
    removed: string;
    replaceTitle: string;
    replaceBody: (oldName: string, newName: string) => string;
    cancelButton: string;
    replaceButton: string;
  };
  cvReading: {
    pending: string;
    heading: string;
    intro: string;
    keptCertificateFiles: string;
    dismissButton: string;
    saveButton: string;
    nothingChecked: string;
    nothingFound: string;
    formStillOpen: string;
    imported: string;
    bioSection: string;
    experiencesSection: (entryCount: number) => string;
    educationsSection: (entryCount: number) => string;
    skillsSection: (entryCount: number) => string;
    certificationsSection: (entryCount: number) => string;
    socialLinksSection: (entryCount: number) => string;
  };
};

export const PROFILE_FILE_WORDS: WordsByLanguage<ProfileFileWords> = {
  id: {
    refusals: {
      profile_resume_doc_unsupported: RESUME_DOC_UNSUPPORTED_MESSAGE,
      profile_resume_signature_mismatch: RESUME_SIGNATURE_MISMATCH_MESSAGE,
      profile_resume_not_found: "CV tidak ditemukan. Unggah ulang CV Anda.",
      profile_file_invalid_payload: RELOAD_THEN_UPLOAD_MESSAGE,
      profile_file_type_not_allowed: "Tipe berkas tidak didukung.",
      profile_file_too_large: "Ukuran berkas melebihi batas.",
      profile_file_unavailable: "Unggahan berkas sedang tidak tersedia. Coba lagi nanti.",
      profile_file_invalid_key: "Unggahan tidak cocok dengan akun ini. Unggah ulang berkas Anda.",
      profile_file_not_found: "Sertifikat ini sudah tidak ada. Muat ulang halaman.",
      profile_collection_limit_reached: "Satu bagian paling banyak berisi 50 entri.",
      rate_limited: "Terlalu banyak permintaan unggah. Coba lagi dalam beberapa menit.",
    },
    uploadFailed: "Gagal mengunggah berkas. Coba lagi.",
    removeFailed: "Gagal menghapus berkas. Coba lagi.",
    visibilityFailed: "Gagal mengubah visibilitas resume. Coba lagi.",
    cvReadFailed: "Gagal membaca CV. Isi profil secara manual.",
    cvImportFailed: "Gagal menyimpan hasil baca CV. Coba lagi.",
    connectionFailed: "Gagal terhubung ke server.",
    invalidUploadAnswer: "Respons unggahan tidak valid.",
    storageUploadFailed: "Gagal mengunggah berkas ke penyimpanan.",
    media: {
      saveButton: "Simpan",
      avatarHint: "JPG, PNG, atau WebP · maks 5 MB",
      avatarCropTitle: "Sesuaikan foto profil",
      avatarChangeButton: "Ganti foto",
      avatarRemoveName: "Hapus foto profil",
      avatarUploaded: "Foto profil diperbarui.",
      avatarRemoved: "Foto profil dihapus.",
      bannerHint: ({ outputWidth, outputHeight }) =>
        `JPG, PNG, atau WebP · maks 8 MB · dipotong ke ${outputWidth}×${outputHeight}`,
      bannerCropTitle: "Sesuaikan sampul profil",
      bannerChangeButton: "Ganti sampul",
      bannerRemoveName: "Hapus sampul profil",
      bannerUploaded: "Sampul profil diperbarui.",
      bannerRemoved: "Sampul profil dihapus.",
    },
    resume: {
      heading: "Resume",
      overwriteHintName: "Peringatan tentang membaca CV",
      overwriteNote:
        "Membaca CV mengganti bagian profil yang ditemukan di dalamnya: pendidikan, pengalaman, keahlian, sertifikasi, ringkasan diri, dan tautan. Unggah CV lebih dulu, lalu sunting profil Anda.",
      privacyHintName: "Info tentang resume publik",
      privacyNote:
        "CV akan tampil publik di profil Anda. Hapus nomor telepon dan alamat jika tidak ingin terlihat.",
      publicCheckbox: "Tampilkan resume di profil publik",
      viewLink: "Lihat",
      pickButton: "Resume",
      removeName: "Hapus resume",
      fileRule: "PDF atau .docx · maks 10 MB",
      uploaded: "Resume diunggah.",
      removed: "Resume dihapus.",
      replaceTitle: "Ganti resume?",
      replaceBody: (oldName, newName) =>
        `${oldName} akan diganti dengan ${newName}. Resume lama tidak bisa dikembalikan.`,
      cancelButton: "Batal",
      replaceButton: "Ganti",
    },
    cvReading: {
      pending: "Membaca CV...",
      heading: "CV",
      intro:
        "Bagian di bawah ini akan menggantikan isi profil Anda. Hapus centang pada bagian yang tidak ingin diganti.",
      keptCertificateFiles: "Sertifikasi yang sudah memiliki berkas tetap disimpan.",
      dismissButton: "Abaikan",
      saveButton: "Simpan",
      nothingChecked: "Centang setidaknya satu bagian untuk menyimpan.",
      nothingFound: "CV ini tidak bisa dibaca otomatis. Isi profil secara manual.",
      formStillOpen:
        "Simpan atau tutup isian yang sedang terbuka dulu, supaya isinya tidak hilang.",
      imported: "Profil diperbarui dari CV.",
      bioSection: "Ringkasan diri",
      experiencesSection: (entryCount) => `Pengalaman (${entryCount})`,
      educationsSection: (entryCount) => `Pendidikan (${entryCount})`,
      skillsSection: (entryCount) => `Keahlian (${entryCount})`,
      certificationsSection: (entryCount) => `Sertifikasi (${entryCount})`,
      socialLinksSection: (entryCount) => `Tautan (${entryCount})`,
    },
  },
  en: {
    refusals: {
      profile_resume_doc_unsupported:
        "This file type is not supported. Save the file as .docx or PDF, then upload it.",
      profile_resume_signature_mismatch: "The content of the CV file does not match its file type.",
      profile_resume_not_found: "The CV was not found. Upload your CV again.",
      profile_file_invalid_payload: "Reload the page, then upload the file again.",
      profile_file_type_not_allowed: "This file type is not supported.",
      profile_file_too_large: "The file is larger than the limit.",
      profile_file_unavailable: "File uploads are not available right now. Try again later.",
      profile_file_invalid_key: "The upload does not match this account. Upload your file again.",
      profile_file_not_found: "This certificate no longer exists. Reload the page.",
      profile_collection_limit_reached: "One section holds 50 entries at most.",
      rate_limited: "Too many upload requests. Try again in a few minutes.",
    },
    uploadFailed: "Could not upload the file. Try again.",
    removeFailed: "Could not delete the file. Try again.",
    visibilityFailed: "Could not change who can see the resume. Try again.",
    cvReadFailed: "Could not read the CV. Fill in your profile yourself.",
    cvImportFailed: "Could not save what was read from the CV. Try again.",
    connectionFailed: "Could not reach the server.",
    invalidUploadAnswer: "The upload failed because the server sent an invalid response.",
    storageUploadFailed: "Could not upload the file to storage.",
    media: {
      saveButton: "Save",
      avatarHint: "JPG, PNG or WebP · max. 5 MB",
      avatarCropTitle: "Adjust the profile photo",
      avatarChangeButton: "Change photo",
      avatarRemoveName: "Delete the profile photo",
      avatarUploaded: "Profile photo updated.",
      avatarRemoved: "Profile photo deleted.",
      bannerHint: ({ outputWidth, outputHeight }) =>
        `JPG, PNG or WebP · max. 8 MB · cropped to ${outputWidth}×${outputHeight}`,
      bannerCropTitle: "Adjust the profile cover",
      bannerChangeButton: "Change cover",
      bannerRemoveName: "Delete the profile cover",
      bannerUploaded: "Profile cover updated.",
      bannerRemoved: "Profile cover deleted.",
    },
    resume: {
      heading: "Resume",
      overwriteHintName: "Warning about reading a CV",
      overwriteNote:
        "Reading a CV replaces the profile sections found in it: education, experience, skills, certifications, summary and links. Upload the CV first, then edit your profile.",
      privacyHintName: "About a public resume",
      privacyNote:
        "The CV is shown to everyone on your profile while this box is checked. Remove your phone number and address from it if you do not want them to be seen.",
      publicCheckbox: "Show the resume on the public profile",
      viewLink: "View",
      pickButton: "Resume",
      removeName: "Delete resume",
      fileRule: "PDF or .docx · max. 10 MB",
      uploaded: "Resume uploaded.",
      removed: "Resume deleted.",
      replaceTitle: "Replace the resume?",
      replaceBody: (oldName, newName) =>
        `${oldName} will be replaced with ${newName}. The old resume cannot be restored.`,
      cancelButton: "Cancel",
      replaceButton: "Replace",
    },
    cvReading: {
      pending: "Reading the CV...",
      heading: "CV",
      intro:
        "The sections below will replace what is on your profile. Uncheck a section that you do not want to replace.",
      keptCertificateFiles: "Certifications that already have a file are kept.",
      dismissButton: "Dismiss",
      saveButton: "Save",
      nothingChecked: "Check at least one section to save.",
      nothingFound: "This CV cannot be read automatically. Fill in your profile yourself.",
      formStillOpen:
        "Save or close the form that is still open first, so nothing you typed is lost.",
      imported: "Profile updated from the CV.",
      bioSection: "Summary",
      experiencesSection: (entryCount) => `Experience (${entryCount})`,
      educationsSection: (entryCount) => `Education (${entryCount})`,
      skillsSection: (entryCount) => `Skills (${entryCount})`,
      certificationsSection: (entryCount) => `Certifications (${entryCount})`,
      socialLinksSection: (entryCount) => `Links (${entryCount})`,
    },
  },
};
