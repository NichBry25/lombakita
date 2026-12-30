import { RELOAD_THEN_UPLOAD_MESSAGE } from "@/lib/errors/error-copy";
import type { WordsByLanguage } from "../words";

type SubmissionRefusalCode =
  | "submission_invalid_file_key"
  | "submission_registration_cancelled"
  | "submission_window_closed"
  | "submission_description_too_long"
  | "submission_not_found"
  | "submission_download_unavailable"
  | "submission_changed_since_seen";

type SubmissionWords = {
  cardTitle: string;
  cardDescription: string;
  fileNameTerm: string;
  viewFileName: (fileName: string) => string;
  versionTerm: string;
  noSubmission: string;
  replaceFile: string;
  uploadSubmission: string;
  formatsAndSizeLimit: (formats: string) => string;
  replacementNote: string;
  descriptionHint: string;
  uploaded: string;
  descriptionSaved: string;
  opensOn: (date: string) => string;
  closedOn: (date: string) => string;
  entryLocked: string;
  saveFileFailed: string;
  saveDescriptionFailed: string;
  connectionFailed: string;
  refusals: Record<SubmissionRefusalCode, string>;
  // One code, two sentences: what a wrong file type means depends on the request that was refused.
  // The browser's check of a chosen file says the upload address's sentence too.
  uploadAddressRefusals: {
    submission_invalid_file_type: (formats: string) => string;
    submission_invalid_payload: string;
  };
  recordRefusals: { submission_invalid_file_type: (megabytes: number) => string };
};

export const SUBMISSION_WORDS: WordsByLanguage<SubmissionWords> = {
  id: {
    cardTitle: "Status karya",
    cardDescription:
      "Unggah karya Anda selama pengumpulan masih dibuka. Karya terakhir yang diunggah adalah yang dinilai.",
    fileNameTerm: "Nama berkas",
    viewFileName: (fileName) => `Lihat berkas ${fileName}`,
    versionTerm: "Versi",
    noSubmission: "Belum ada karya.",
    replaceFile: "Ganti berkas",
    uploadSubmission: "Unggah karya Anda",
    formatsAndSizeLimit: (formats) =>
      `${formats} (maks. 50 MB). Kemas beberapa berkas sebagai ZIP.`,
    replacementNote:
      "Mengunggah berkas baru akan menggantikan berkas sebelumnya sampai pengumpulan karya ditutup.",
    descriptionHint:
      "Jelaskan karya Anda untuk penyelenggara, maks. 2.000 karakter. Tautan http dan https dapat diklik.",
    uploaded: "Berkas terunggah.",
    descriptionSaved: "Deskripsi tersimpan.",
    opensOn: (date) => `Pengumpulan karya dibuka pada ${date}.`,
    closedOn: (date) => `Pengumpulan karya ditutup pada ${date}.`,
    // The card's description already says the last upload is the one judged.
    entryLocked: "Pengumpulan karya sudah ditutup.",
    saveFileFailed: "Gagal menyimpan berkas. Coba lagi.",
    saveDescriptionFailed: "Gagal menyimpan deskripsi. Coba lagi.",
    connectionFailed: "Gangguan koneksi. Coba lagi.",
    refusals: {
      submission_invalid_file_key:
        "Unggahan tidak cocok dengan pendaftaran ini. Muat ulang halaman lalu unggah ulang.",
      submission_registration_cancelled: "Pendaftaran dibatalkan, jadi pengumpulan karya ditutup.",
      submission_window_closed: "Jendela pengumpulan karya belum dibuka atau sudah ditutup.",
      submission_description_too_long: "Deskripsi maksimal 2.000 karakter.",
      submission_not_found: "Berkas karya tidak ditemukan. Muat ulang halaman.",
      submission_download_unavailable: "Berkas sedang tidak dapat dibuka. Coba lagi nanti.",
      submission_changed_since_seen:
        "Karya ini sudah berubah. Salin deskripsi Anda, lalu muat ulang halaman.",
    },
    uploadAddressRefusals: {
      submission_invalid_file_type: (formats) =>
        `Format tidak didukung. Unggah ${formats}, atau kemas berkas Anda sebagai ZIP.`,
      submission_invalid_payload: RELOAD_THEN_UPLOAD_MESSAGE,
    },
    recordRefusals: {
      submission_invalid_file_type: (megabytes) =>
        `Berkas tidak lolos pemeriksaan. Pastikan formatnya didukung, tidak kosong, dan tidak melebihi ${megabytes} MB.`,
    },
  },
  en: {
    cardTitle: "Submission status",
    cardDescription:
      "Upload your submission while submissions are open. The last one uploaded is the one that is judged.",
    fileNameTerm: "File name",
    viewFileName: (fileName) => `View file ${fileName}`,
    versionTerm: "Version",
    noSubmission: "No submission yet.",
    replaceFile: "Replace file",
    uploadSubmission: "Upload your submission",
    formatsAndSizeLimit: (formats) => `${formats} (max. 50 MB). Put several files into one ZIP.`,
    replacementNote: "A new file replaces the previous one until submissions close.",
    descriptionHint:
      "Describe your submission for the organizer, max. 2,000 characters. Links with http and https can be clicked.",
    uploaded: "File uploaded.",
    descriptionSaved: "Description saved.",
    opensOn: (date) => `Submissions open on ${date}.`,
    closedOn: (date) => `Submissions closed on ${date}.`,
    entryLocked: "Submissions have closed.",
    saveFileFailed: "Could not save the file. Try again.",
    saveDescriptionFailed: "Could not save the description. Try again.",
    connectionFailed: "Connection problem. Try again.",
    refusals: {
      submission_invalid_file_key:
        "The upload does not match this registration. Reload the page, then upload again.",
      submission_registration_cancelled:
        "The registration was canceled, so submissions are closed.",
      submission_window_closed: "Submissions have not opened yet or have closed.",
      submission_description_too_long: "A description has 2,000 characters at most.",
      submission_not_found: "The submission file was not found. Reload the page.",
      submission_download_unavailable: "The file cannot be opened right now. Try again later.",
      submission_changed_since_seen:
        "This submission has changed. Copy your description, then reload the page.",
    },
    uploadAddressRefusals: {
      submission_invalid_file_type: (formats) =>
        `This format is not supported. Upload ${formats}, or pack your file as a ZIP.`,
      submission_invalid_payload: "Reload the page, then upload the file again.",
    },
    recordRefusals: {
      submission_invalid_file_type: (megabytes) =>
        `The file did not pass the check. Make sure that its format is supported, that it is not empty and that it is not larger than ${megabytes} MB.`,
    },
  },
};
