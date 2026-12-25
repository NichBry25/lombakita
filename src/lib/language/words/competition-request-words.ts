import type { CompetitionReportReason } from "@/server/competitions/competition-report-core";
import type { WordsByLanguage } from "../words";

export type ReportWords = {
  openButton: string;
  reportedName: string;
  dialogTitle: string;
  lead: string;
  guidelinesLink: string;
  reasonGroupLabel: string;
  reasons: Record<CompetitionReportReason, string>;
  noteLabel: string;
  noteHelp: string;
  cancel: string;
  send: string;
  sent: string;
  sendFailed: string;
  reasonMissing: string;
  noteRequired: string;
  noteTooLong: string;
  alreadyReported: string;
  reportedByHost: string;
  competitionNotReportable: string;
};

export type TakedownWords = {
  requestAction: string;
  lead: string;
  emailLabel: string;
  reasonLabel: string;
  scopeGroupLabel: string;
  wholeListingChoice: string;
  ownContactChoice: string;
  contactGroupLabel: string;
  cancel: string;
  send: string;
  sent: string;
  sendFailed: string;
  rateLimited: string;
  emailMissing: string;
  reasonMissing: string;
  scopeMissing: string;
  contactMissing: string;
  repostGone: string;
  invalidValue: string;
  contactMismatch: string;
};

type CompetitionRequestWords = {
  report: ReportWords;
  takedown: TakedownWords;
};

export const COMPETITION_REQUEST_WORDS: WordsByLanguage<CompetitionRequestWords> = {
  id: {
    report: {
      openButton: "Laporkan",
      reportedName: "Sudah dilaporkan",
      dialogTitle: "Laporkan lomba ini",
      lead: "Laporan dibaca staf Lombakita. Penyelenggara tidak melihat siapa yang melapor.",
      guidelinesLink: "Baca pedoman lomba",
      reasonGroupLabel: "Alasan",
      reasons: {
        penipuan: "Penipuan",
        informasi_palsu: "Informasi palsu",
        konten_tidak_pantas: "Konten tidak pantas",
        lainnya: "Lainnya",
      },
      noteLabel: "Catatan",
      noteHelp: "Wajib diisi jika memilih Lainnya. Maksimal 1000 karakter.",
      cancel: "Batal",
      send: "Kirim",
      sent: "Laporan terkirim. Staf Lombakita akan memeriksanya.",
      sendFailed: "Laporan gagal dikirim. Coba lagi.",
      reasonMissing: "Pilih alasan laporan.",
      noteRequired: "Tulis catatan untuk alasan Lainnya.",
      noteTooLong: "Catatan terlalu panjang. Maksimal 1000 karakter.",
      alreadyReported: "Anda sudah melaporkan lomba ini.",
      reportedByHost: "Penyelenggara tidak dapat melaporkan lombanya sendiri.",
      competitionNotReportable: "Lomba ini tidak dapat dilaporkan.",
    },
    takedown: {
      requestAction: "Minta penurunan",
      lead: "Permintaan dibaca tim Lombakita. Kami membalas lewat email dan tidak menampilkan email Anda di halaman lomba.",
      emailLabel: "Email Anda",
      reasonLabel: "Alasan",
      scopeGroupLabel: "Yang diminta",
      wholeListingChoice: "Turunkan seluruh repost",
      ownContactChoice: "Hapus kontak saya saja",
      contactGroupLabel: "Kontak yang dihapus",
      cancel: "Batal",
      send: "Kirim permintaan",
      sent: "Permintaan terkirim. Tim Lombakita akan memeriksa dan membalas lewat email.",
      sendFailed: "Permintaan gagal dikirim. Coba lagi.",
      rateLimited: "Terlalu banyak permintaan. Coba lagi nanti.",
      emailMissing: "Isi email yang bisa kami hubungi.",
      reasonMissing: "Isi alasan, maksimal 1000 karakter.",
      scopeMissing: "Pilih apa yang ingin diturunkan.",
      contactMissing: "Pilih kontak yang ingin dihapus.",
      repostGone: "Repost ini sudah tidak tayang.",
      invalidValue: "Periksa lagi isian Anda.",
      contactMismatch: "Kontak tidak ditemukan di lomba ini.",
    },
  },
  en: {
    report: {
      openButton: "Report",
      reportedName: "Already reported",
      dialogTitle: "Report this competition",
      lead: "Lombakita staff read the report. The organizer does not see who reported.",
      guidelinesLink: "Read the competition guidelines",
      reasonGroupLabel: "Reason",
      reasons: {
        penipuan: "Fraud",
        informasi_palsu: "False information",
        konten_tidak_pantas: "Inappropriate content",
        lainnya: "Other",
      },
      noteLabel: "Note",
      noteHelp: "Required if you choose Other. Maximum 1000 characters.",
      cancel: "Cancel",
      send: "Send",
      sent: "Report sent. Lombakita staff will check it.",
      sendFailed: "Could not send the report. Try again.",
      reasonMissing: "Choose a reason for the report.",
      noteRequired: "Write a note for the reason Other.",
      noteTooLong: "The note is too long. Maximum 1000 characters.",
      alreadyReported: "You have already reported this competition.",
      reportedByHost: "An organizer cannot report their own competition.",
      competitionNotReportable: "This competition cannot be reported.",
    },
    takedown: {
      requestAction: "Request takedown",
      lead: "The Lombakita team reads the request. We reply by email and do not show your email on the competition page.",
      emailLabel: "Your email",
      reasonLabel: "Reason",
      scopeGroupLabel: "Your request",
      wholeListingChoice: "Take down the whole repost",
      ownContactChoice: "Remove only my contact details",
      contactGroupLabel: "Contact to remove",
      cancel: "Cancel",
      send: "Send request",
      sent: "Request sent. The Lombakita team will check it and reply by email.",
      sendFailed: "Could not send the request. Try again.",
      rateLimited: "Too many requests. Try again later.",
      emailMissing: "Enter an email we can reach you at.",
      reasonMissing: "Enter a reason, maximum 1000 characters.",
      scopeMissing: "Choose what you want taken down.",
      contactMissing: "Choose the contact you want removed.",
      repostGone: "This repost is no longer shown.",
      invalidValue: "Check your entries again.",
      contactMismatch: "The contact details were not found in this competition.",
    },
  },
};
