import { RELOAD_THEN_UPLOAD_MESSAGE } from "@/lib/errors/error-copy";
import type { WordsByLanguage } from "../words";

// What the picture picker and its crop pop-up say. The names and messages of one picture come
// from its caller.
type ImageUploadWords = {
  cancelButton: string;
  zoomLabel: string;
  cropAreaName: string;
  cropHint: string;
  uploadFailed: string;
  deleteFailed: string;
  connectionFailed: string;
  invalidUploadAnswer: string;
  storageUploadFailed: string;
  // Keyed by the code the server refuses with, or the browser's own check before the request.
  refusals: Record<
    | "profile_file_invalid_payload"
    | "profile_file_type_not_allowed"
    | "profile_file_too_large"
    | "profile_file_invalid_key"
    | "profile_file_unavailable"
    | "institution_profile_invalid_value"
    | "institution_profile_storage_unavailable"
    | "forbidden"
    | "rate_limited",
    string
  >;
};

export const IMAGE_UPLOAD_WORDS: WordsByLanguage<ImageUploadWords> = {
  id: {
    cancelButton: "Batal",
    zoomLabel: "Perbesar",
    cropAreaName: "Area pemotongan gambar",
    cropHint:
      "Seret gambar atau pakai tombol panah untuk mengatur posisi. Hanya bagian di dalam bingkai yang akan disimpan.",
    uploadFailed: "Gagal mengunggah gambar. Coba lagi.",
    deleteFailed: "Gagal menghapus gambar. Coba lagi.",
    connectionFailed: "Gagal terhubung ke server.",
    invalidUploadAnswer: "Respons unggahan tidak valid.",
    storageUploadFailed: "Gagal mengunggah berkas ke penyimpanan.",
    refusals: {
      profile_file_invalid_payload: RELOAD_THEN_UPLOAD_MESSAGE,
      profile_file_type_not_allowed: "Tipe berkas tidak didukung.",
      profile_file_too_large: "Ukuran berkas melebihi batas.",
      profile_file_invalid_key: "Unggahan tidak cocok dengan akun ini. Unggah ulang berkas Anda.",
      profile_file_unavailable: "Unggahan berkas sedang tidak tersedia. Coba lagi nanti.",
      institution_profile_invalid_value: RELOAD_THEN_UPLOAD_MESSAGE,
      institution_profile_storage_unavailable:
        "Unggahan berkas sedang tidak tersedia. Coba lagi nanti.",
      forbidden: "Hanya pemilik institusi yang dapat mengubah gambar institusi.",
      rate_limited: "Terlalu banyak permintaan unggah. Coba lagi dalam beberapa menit.",
    },
  },
  en: {
    cancelButton: "Cancel",
    zoomLabel: "Zoom",
    cropAreaName: "Crop area of the picture",
    cropHint:
      "Drag the picture or use the arrow keys to set its position. Only the part inside the frame is saved.",
    uploadFailed: "Could not upload the picture. Try again.",
    deleteFailed: "Could not delete the picture. Try again.",
    connectionFailed: "Could not reach the server.",
    invalidUploadAnswer: "The upload failed because the server sent an invalid response.",
    storageUploadFailed: "Could not upload the file to storage.",
    refusals: {
      profile_file_invalid_payload: "Reload the page, then upload the file again.",
      profile_file_type_not_allowed: "This file type is not supported.",
      profile_file_too_large: "The file is larger than the limit.",
      profile_file_invalid_key: "The upload does not match this account. Upload your file again.",
      profile_file_unavailable: "File uploads are not available right now. Try again later.",
      institution_profile_invalid_value: "Reload the page, then upload the file again.",
      institution_profile_storage_unavailable:
        "File uploads are not available right now. Try again later.",
      forbidden: "Only an owner of the institution can change its pictures.",
      rate_limited: "Too many upload requests. Try again in a few minutes.",
    },
  },
};
