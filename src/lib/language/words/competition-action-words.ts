import type { WordsByLanguage } from "../words";

export type RegisterWords = {
  action: string;
  competitionCanceled: string;
  notOpenYet: string;
  notOpenYetName: string;
  closed: string;
  closedName: string;
  closedForReview: string;
  closedForReviewName: string;
};

export type SaveWords = {
  saveAction: string;
  removeAction: string;
  saved: string;
  removed: string;
  saveFailed: string;
  removeFailed: string;
  connectionFailed: string;
  competitionNotFound: string;
  competitionNotSaveable: string;
  notCandidate: string;
};

export type ShareWords = {
  shareAction: string;
  linkCopied: string;
  linkCopyFailed: string;
  addToCalendar: string;
  addedToCalendar: string;
  calendar: string;
  untitledCalendarFileName: string;
};

export type ReviewFormWords = {
  ratingLabel: string;
  reviewLabel: string;
  saveChanges: string;
  send: string;
  updated: string;
  sent: string;
  saveFailed: string;
  connectionFailed: string;
  notCandidate: string;
  invalidStars: string;
  invalidBody: string;
  invalidValue: string;
  notEligible: string;
  notOpen: string;
  competitionCanceled: string;
  languageChangeBody: string;
};

export type HelpfulWords = {
  countName: (count: number) => string;
  buttonName: (count: number) => string;
  saveFailed: string;
  ownReview: string;
  reviewGone: string;
};

type CompetitionActionWords = {
  register: RegisterWords;
  save: SaveWords;
  share: ShareWords;
  reviewForm: ReviewFormWords;
  helpful: HelpfulWords;
};

export const COMPETITION_ACTION_WORDS: WordsByLanguage<CompetitionActionWords> = {
  id: {
    register: {
      action: "Daftar",
      competitionCanceled: "Lomba dibatalkan",
      notOpenYet: "Belum dibuka",
      notOpenYetName: "Pendaftaran belum dibuka",
      closed: "Ditutup",
      closedName: "Pendaftaran ditutup",
      closedForReview: "Ditutup sementara",
      closedForReviewName: "Pendaftaran ditutup sementara",
    },
    save: {
      saveAction: "Simpan lomba",
      removeAction: "Hapus dari tersimpan",
      saved: "Lomba disimpan.",
      removed: "Lomba dihapus dari daftar tersimpan.",
      saveFailed: "Gagal menyimpan lomba. Silakan coba lagi.",
      removeFailed: "Gagal menghapus lomba dari daftar tersimpan. Coba lagi.",
      connectionFailed: "Terjadi kesalahan. Coba lagi.",
      competitionNotFound: "Lomba tidak ditemukan.",
      competitionNotSaveable: "Lomba ini sudah tidak tersedia.",
      notCandidate: "Akun Anda bukan akun kandidat. Masuk dengan akun kandidat untuk melanjutkan.",
    },
    share: {
      shareAction: "Bagikan",
      linkCopied: "Tautan disalin ke papan klip.",
      linkCopyFailed: "Gagal menyalin tautan. Coba lagi.",
      addToCalendar: "Tambahkan ke kalender",
      addedToCalendar: "Sudah ditambahkan ke kalender. Tambahkan lagi",
      calendar: "Kalender",
      untitledCalendarFileName: "kompetisi",
    },
    reviewForm: {
      ratingLabel: "Penilaian",
      reviewLabel: "Ulasan",
      saveChanges: "Simpan",
      send: "Kirim",
      updated: "Ulasan diperbarui.",
      sent: "Ulasan terkirim. Terima kasih!",
      saveFailed: "Gagal menyimpan ulasan. Coba lagi.",
      connectionFailed: "Gagal menyimpan ulasan karena gangguan koneksi.",
      notCandidate: "Akun Anda bukan akun kandidat. Masuk dengan akun kandidat untuk melanjutkan.",
      invalidStars: "Pilih penilaian 0,5 sampai 5 bintang.",
      invalidBody: "Ulasan maksimal 2000 karakter.",
      invalidValue: "Periksa penilaian dan ulasan Anda lalu coba lagi.",
      notEligible: "Hanya peserta dengan pendaftaran terkonfirmasi yang dapat memberi ulasan.",
      notOpen: "Ulasan dibuka setelah hasil diumumkan.",
      competitionCanceled: "Lomba ini dibatalkan, jadi tidak menerima ulasan.",
      languageChangeBody:
        "Halaman ini akan dimuat ulang. Isian ulasan yang belum terkirim akan hilang.",
    },
    helpful: {
      countName: (count) => `${count} orang menilai ulasan ini membantu`,
      buttonName: (count) => `Membantu, ${count} orang`,
      saveFailed: "Gagal menyimpan. Coba lagi.",
      ownReview: "Ulasan Anda sendiri tidak dapat dinilai membantu.",
      reviewGone: "Ulasan ini tidak lagi tampil.",
    },
  },
  en: {
    register: {
      action: "Register",
      competitionCanceled: "Competition canceled",
      notOpenYet: "Not open yet",
      notOpenYetName: "Registration has not opened yet",
      closed: "Closed",
      closedName: "Registration closed",
      closedForReview: "Closed for now",
      closedForReviewName: "Registration is closed for now",
    },
    save: {
      saveAction: "Save competition",
      removeAction: "Remove from saved",
      saved: "Competition saved.",
      removed: "Competition removed from your saved list.",
      saveFailed: "Could not save the competition. Please try again.",
      removeFailed: "Could not remove the competition from your saved list. Try again.",
      connectionFailed: "Something went wrong. Try again.",
      competitionNotFound: "Competition not found.",
      competitionNotSaveable: "This competition is no longer available.",
      notCandidate:
        "Your account is not a candidate account. Sign in with a candidate account to continue.",
    },
    share: {
      shareAction: "Share",
      linkCopied: "Link copied to the clipboard.",
      linkCopyFailed: "Could not copy the link. Try again.",
      addToCalendar: "Add to calendar",
      addedToCalendar: "Already added to the calendar. Add again",
      calendar: "Calendar",
      untitledCalendarFileName: "competition",
    },
    reviewForm: {
      ratingLabel: "Rating",
      reviewLabel: "Review",
      saveChanges: "Save",
      send: "Send",
      updated: "Review updated.",
      sent: "Review sent. Thank you!",
      saveFailed: "Could not save the review. Try again.",
      connectionFailed: "Could not save the review because of a connection problem.",
      notCandidate:
        "Your account is not a candidate account. Sign in with a candidate account to continue.",
      invalidStars: "Choose a rating from 0.5 to 5 stars.",
      invalidBody: "A review can be at most 2000 characters.",
      invalidValue: "Check your rating and review, then try again.",
      notEligible: "Only participants with a confirmed registration can leave a review.",
      notOpen: "Reviews open after the results are announced.",
      competitionCanceled: "This competition was canceled, so it takes no reviews.",
      languageChangeBody:
        "This page will load again. Anything in your review that you have not sent will be lost.",
    },
    helpful: {
      countName: (count) =>
        count === 1
          ? "1 person found this review helpful"
          : `${count} people found this review helpful`,
      buttonName: (count) => (count === 1 ? "Helpful, 1 person" : `Helpful, ${count} people`),
      saveFailed: "Could not save. Try again.",
      ownReview: "You cannot mark your own review as helpful.",
      reviewGone: "This review is no longer shown.",
    },
  },
};
