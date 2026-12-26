import { UPLOADS_PAUSED_FOR_REVIEW_MESSAGE } from "@/lib/competitions/competition-freeze-copy";
import { RELOAD_THEN_UPLOAD_MESSAGE } from "@/lib/errors/error-copy";
import type { RegistrationDocumentDisplayStatus } from "@/lib/registration-documents/request-status";
import type { WordsByLanguage } from "../words";

type DocumentRequestRefusalCode =
  | "document_registration_cancelled"
  | "document_request_invalid_value"
  | "document_request_file_type_not_allowed"
  | "document_request_file_invalid"
  | "document_request_file_too_large"
  | "document_request_not_found"
  | "document_request_wrong_status";

// The documents a candidate is asked for. The submission card reads the sentences it shares with
// them from here.
type DocumentRequestWords = {
  cardTitle: string;
  cardDescription: string;
  documentColumn: string;
  deadlineColumn: string;
  fileColumn: string;
  statusColumn: string;
  // The time follows in an element of its own.
  dueTimeLead: string;
  sentLate: string;
  noFileName: string;
  viewFile: string;
  viewFileName: (fileName: string) => string;
  deleteFileName: (fileName: string) => string;
  teamDocument: string;
  rejectedWithReason: (reason: string) => string;
  uploadAgainWithReason: (reason: string) => string;
  deadlinePassed: string;
  attachLabel: string;
  formatsAndSizeLimit: string;
  uploadsClosedAtStart: string;
  uploadsPaused: string;
  uploaded: string;
  deleted: (fileName: string) => string;
  openFileFailed: string;
  openFileConnectionFailed: string;
  saveFailed: string;
  deleteFailed: string;
  deleteConnectionFailed: string;
  uploadConnectionFailed: string;
  statuses: Record<RegistrationDocumentDisplayStatus, string>;
  refusals: Record<DocumentRequestRefusalCode, string>;
  // The upload address is refused this way only for a payload its own page cannot send.
  uploadAddressRefusals: { document_request_invalid_value: string };
  // One code, two sentences: what a missing file means depends on the request that was refused.
  finalizeRefusals: { document_request_file_not_found: string };
  deleteRefusals: { document_request_file_not_found: string };
  // The browser's check of a chosen file also says the format and the size refusals above.
  typeMismatch: string;
  emptyFile: string;
};

export const DOCUMENT_REQUEST_WORDS: WordsByLanguage<DocumentRequestWords> = {
  id: {
    cardTitle: "Dokumen diminta",
    cardDescription:
      "Penyelenggara meminta dokumen untuk memastikan Anda memenuhi ketentuan lomba. Pendaftaran Anda tetap aktif selama proses ini.",
    documentColumn: "Dokumen",
    deadlineColumn: "Batas waktu",
    fileColumn: "Berkas",
    statusColumn: "Status",
    dueTimeLead: "pukul",
    sentLate: "Dikirim setelah batas waktu",
    noFileName: "Belum ada berkas",
    viewFile: "Lihat",
    viewFileName: (fileName) => `Lihat ${fileName}`,
    deleteFileName: (fileName) => `Hapus ${fileName}`,
    teamDocument:
      "Dokumen untuk seluruh tim. Setiap anggota tim dapat mengunggah, mengganti, atau menghapus berkasnya.",
    rejectedWithReason: (reason) => `Dokumen ditolak. Alasan: ${reason}`,
    uploadAgainWithReason: (reason) => `Perlu diunggah ulang. Alasan: ${reason}`,
    deadlinePassed:
      "Batas waktu sudah lewat. Anda masih dapat mengunggah, tetapi penyelenggara sudah dapat mengambil keputusan.",
    attachLabel: "Lampirkan dokumen",
    formatsAndSizeLimit: "PDF, JPG, PNG, atau WebP (maks. 10 MB).",
    uploadsClosedAtStart: "Unggahan dokumen ditutup saat acara dimulai.",
    uploadsPaused: UPLOADS_PAUSED_FOR_REVIEW_MESSAGE,
    uploaded: "Dokumen berhasil diunggah.",
    deleted: (fileName) => `${fileName} dihapus.`,
    openFileFailed: "Gagal membuka berkas. Coba lagi.",
    openFileConnectionFailed: "Gagal membuka berkas karena gangguan koneksi.",
    saveFailed: "Gagal menyimpan dokumen. Coba lagi.",
    deleteFailed: "Gagal menghapus dokumen. Coba lagi.",
    deleteConnectionFailed: "Gagal menghapus dokumen karena gangguan koneksi.",
    uploadConnectionFailed: "Unggahan gagal karena gangguan koneksi.",
    statuses: {
      requested: "Diminta",
      unfulfilled: "Tidak dipenuhi",
      submitted: "Menunggu peninjauan",
      accepted: "Diterima",
      rejected: "Ditolak",
      cancelled: "Dibatalkan",
    },
    refusals: {
      document_registration_cancelled: "Pendaftaran ini sudah dibatalkan.",
      document_request_invalid_value:
        "Data berkas tidak lengkap. Unggah berkas lagi lalu kirim ulang.",
      document_request_file_type_not_allowed:
        "Format tidak didukung. Unggah PDF, JPG, PNG, atau WebP.",
      document_request_file_invalid: "Berkas ditolak saat verifikasi. Coba berkas lain.",
      document_request_file_too_large: "Ukuran berkas melebihi batas 10 MB.",
      document_request_not_found: "Permintaan tidak ditemukan. Muat ulang halaman lalu coba lagi.",
      document_request_wrong_status:
        "Status permintaan ini sudah berubah. Muat ulang halaman lalu coba lagi.",
    },
    uploadAddressRefusals: {
      document_request_invalid_value: RELOAD_THEN_UPLOAD_MESSAGE,
    },
    finalizeRefusals: {
      document_request_file_not_found: "Berkas belum selesai terunggah. Unggah ulang berkas Anda.",
    },
    deleteRefusals: {
      document_request_file_not_found: "Dokumen tidak ditemukan. Muat ulang halaman.",
    },
    typeMismatch: "Tipe berkas tidak cocok dengan ekstensinya.",
    emptyFile: "Berkas kosong.",
  },
  en: {
    cardTitle: "Requested documents",
    cardDescription:
      "The organizer asks for documents to make sure that you meet the rules of the competition. Your registration stays active during this process.",
    documentColumn: "Document",
    deadlineColumn: "Deadline",
    fileColumn: "File",
    statusColumn: "Status",
    dueTimeLead: "at",
    sentLate: "Sent after the deadline",
    noFileName: "No file yet",
    viewFile: "View",
    viewFileName: (fileName) => `View ${fileName}`,
    deleteFileName: (fileName) => `Delete ${fileName}`,
    teamDocument:
      "A document for the whole team. Every team member can upload, replace or delete its files.",
    rejectedWithReason: (reason) => `Document rejected. Reason: ${reason}`,
    uploadAgainWithReason: (reason) => `Needs to be uploaded again. Reason: ${reason}`,
    deadlinePassed:
      "The deadline has passed. You can still upload, but the organizer can already make a decision.",
    attachLabel: "Attach a document",
    formatsAndSizeLimit: "PDF, JPG, PNG or WebP (max. 10 MB).",
    uploadsClosedAtStart: "Document uploads closed when the event started.",
    uploadsPaused:
      "Uploads are paused during the check. The files you have already sent stay saved.",
    uploaded: "Document uploaded.",
    deleted: (fileName) => `${fileName} deleted.`,
    openFileFailed: "Could not open the file. Try again.",
    openFileConnectionFailed: "Could not open the file because of a connection problem.",
    saveFailed: "Could not save the document. Try again.",
    deleteFailed: "Could not delete the document. Try again.",
    deleteConnectionFailed: "Could not delete the document because of a connection problem.",
    uploadConnectionFailed: "The upload failed because of a connection problem.",
    statuses: {
      requested: "Requested",
      unfulfilled: "Not provided",
      submitted: "Waiting for review",
      accepted: "Accepted",
      rejected: "Rejected",
      cancelled: "Canceled",
    },
    refusals: {
      document_registration_cancelled: "This registration has been canceled.",
      document_request_invalid_value:
        "The file details are incomplete. Choose the file again, then send it.",
      document_request_file_type_not_allowed:
        "This format is not supported. Upload a PDF, JPG, PNG or WebP.",
      document_request_file_invalid: "The file was rejected during the check. Try another file.",
      document_request_file_too_large: "The file is larger than the limit of 10 MB.",
      document_request_not_found: "The request was not found. Reload the page, then try again.",
      document_request_wrong_status:
        "The status of this request has changed. Reload the page, then try again.",
    },
    uploadAddressRefusals: {
      document_request_invalid_value: "Reload the page, then upload the file again.",
    },
    finalizeRefusals: {
      document_request_file_not_found:
        "The file has not finished uploading. Upload your file again.",
    },
    deleteRefusals: {
      document_request_file_not_found: "The document was not found. Reload the page.",
    },
    typeMismatch: "The type of the file does not match its extension.",
    emptyFile: "The file is empty.",
  },
};
