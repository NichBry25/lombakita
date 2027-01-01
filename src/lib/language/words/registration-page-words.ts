import type { WordsByLanguage } from "../words";

type RegistrationRefusalCode =
  | "competition_not_published"
  | "competition_wrong_mode"
  | "registration_deadline_passed"
  | "registration_category_required"
  | "registration_category_not_found"
  | "cabang_cancelled"
  | "registration_already_exists"
  | "registration_not_found"
  | "registration_not_owner"
  | "registration_wrong_status"
  | "registration_team_row_use_team_flow"
  | "cancellation_reason_required"
  | "cancellation_reason_too_long"
  | "registration_payment_unavailable"
  | "cancellation_not_supported_for_paid"
  | "cancellation_disabled_by_institution"
  | "cancellation_window_closed"
  | "registration_removed_by_host";

type RegistrationPageWords = {
  chooseBranchTitle: string;
  onlyCandidatesTitle: string;
  candidateAccountNeeded: string;
  notCandidateAccount: string;
  removedByOrganizer: (reason: string) => string;
  notOpenYet: string;
  alreadyClosed: string;
  paymentUnavailable: string;
  minimumParticipantsWarning: string;
  organizerReceivesFree: string;
  organizerReceivesPaid: string;
  chooseBranch: string;
  chooseBranchName: (branchTitle: string) => string;
  // The whole line of a branch that states no close date.
  closeDateNotStated: string;
  registrationCanceled: string;
  cancelRegistration: string;
  cancellationPolicy: string;
  cancelClosedByProof: string;
  individualWithheld: string;
  registerAgainClosedByProof: string;
  registerAgainOnlyWhileOpen: string;
  registerAgainWaitsForPayment: string;
  registerAgainAvailable: string;
  cancelDialogTitle: string;
  cancelDialogSummary: (competitionTitle: string) => string;
  cancelReasonLabel: string;
  cancelReasonPlaceholder: string;
  cancelReasonMissing: string;
  keepRegistration: string;
  canceledMessage: string;
  refusals: Record<RegistrationRefusalCode, string>;
};

export const REGISTRATION_PAGE_WORDS: WordsByLanguage<RegistrationPageWords> = {
  id: {
    chooseBranchTitle: "Pilih cabang lomba",
    onlyCandidatesTitle: "Hanya kandidat yang dapat mendaftar",
    candidateAccountNeeded:
      "Akun kandidat yang terverifikasi diperlukan untuk memulai pendaftaran lomba.",
    notCandidateAccount:
      "Akun Anda bukan akun kandidat. Masuk dengan akun kandidat untuk mendaftar ke lomba ini.",
    removedByOrganizer: (reason) =>
      `Anda dihapus dari lomba ini oleh penyelenggara. Alasan: ${reason}`,
    notOpenYet: "Pendaftaran belum dibuka.",
    alreadyClosed: "Pendaftaran sudah ditutup.",
    paymentUnavailable:
      "Lomba ini berbayar, tetapi penyelenggaranya belum dapat menerima pembayaran. Anda belum dapat mendaftar sekarang. Hubungi penyelenggara atau periksa kembali nanti.",
    minimumParticipantsWarning:
      "Lomba ini hanya dipastikan berjalan jika jumlah peserta minimum tercapai saat pendaftaran ditutup.",
    organizerReceivesFree:
      "Jika Anda mendaftar, penyelenggara menerima nama, username, dan email Anda, serta karya dan berkas yang Anda kirim.",
    organizerReceivesPaid:
      "Jika Anda mendaftar, penyelenggara menerima nama lengkap, username, dan email Anda, serta karya dan berkas yang Anda kirim.",
    chooseBranch: "Pilih cabang",
    chooseBranchName: (branchTitle) => `Pilih cabang ${branchTitle}`,
    closeDateNotStated: "Pendaftaran ditutup Tidak disebut",
    registrationCanceled: "Pendaftaran dibatalkan",
    cancelRegistration: "Batalkan pendaftaran",
    cancellationPolicy: "Pembatalan tunduk pada kebijakan penyelenggara.",
    cancelClosedByProof:
      "Pendaftaran tidak dapat dibatalkan sendiri setelah bukti transfer dikirim. Hubungi penyelenggara jika ada kekeliruan.",
    individualWithheld:
      "Pendaftaran individu belum dapat dibuka selama penyelenggara belum bisa menerima pembayaran.",
    registerAgainClosedByProof:
      "Pendaftaran ulang tidak tersedia karena bukti transfer sudah dikirim untuk pendaftaran ini.",
    registerAgainOnlyWhileOpen: "Pendaftaran ulang hanya bisa dilakukan selama pendaftaran dibuka.",
    registerAgainWaitsForPayment:
      "Pendaftaran ulang belum dapat dibuka selama penyelenggara belum bisa menerima pembayaran.",
    registerAgainAvailable: "Anda dapat mendaftar lagi selama pendaftaran masih dibuka.",
    cancelDialogTitle: "Batalkan pendaftaran Anda?",
    cancelDialogSummary: (competitionTitle) =>
      `Pendaftaran Anda di ${competitionTitle} akan dibatalkan.`,
    cancelReasonLabel: "Alasan pembatalan",
    cancelReasonPlaceholder: "Contoh: jadwal saya bertabrakan",
    cancelReasonMissing: "Alasan belum diisi. Tulis alasan pembatalan Anda.",
    keepRegistration: "Batal",
    canceledMessage: "Pendaftaran dibatalkan.",
    refusals: {
      competition_not_published: "Lomba tidak tersedia untuk pendaftaran.",
      competition_wrong_mode: "Lomba ini hanya menerima pendaftaran tim.",
      registration_deadline_passed: "Batas waktu pendaftaran telah terlewat.",
      registration_category_required: "Pilih cabang lomba yang ingin diikuti.",
      registration_category_not_found: "Cabang tidak ditemukan di lomba ini.",
      cabang_cancelled: "Cabang ini dibatalkan penyelenggara.",
      registration_already_exists:
        "Anda sudah pernah mendaftar untuk lomba ini. Pendaftaran ulang tidak tersedia.",
      registration_not_found: "Pendaftaran tidak ditemukan.",
      registration_not_owner: "Anda tidak dapat membatalkan pendaftaran orang lain.",
      registration_wrong_status: "Pendaftaran ini sudah dibatalkan.",
      registration_team_row_use_team_flow:
        "Pendaftaran ini terdaftar sebagai tim. Hanya ketua tim yang dapat membatalkan pendaftaran tim, lewat bagian Tim di halaman ini.",
      cancellation_reason_required: "Alasan pembatalan wajib diisi.",
      cancellation_reason_too_long: "Alasan pembatalan terlalu panjang (maksimal 500 karakter).",
      // The organiser cannot take payment right now: unverified, no published account, or no fee
      // rule in force. All three collapse to one code server-side so none of them leaks, and none
      // of them is the candidate's to fix. A generic "coba lagi" message would invite a retry that
      // cannot succeed.
      registration_payment_unavailable:
        "Penyelenggara lomba ini belum dapat menerima pembayaran, jadi pendaftaran berbayar belum bisa diproses. Hubungi penyelenggara.",
      cancellation_not_supported_for_paid:
        "Pendaftaran tidak dapat dibatalkan setelah bukti transfer dikirim.",
      cancellation_disabled_by_institution:
        "Penyelenggara tidak mengizinkan pembatalan untuk lomba ini.",
      cancellation_window_closed: "Batas waktu pembatalan telah terlewat.",
      registration_removed_by_host:
        "Anda telah dihapus dari lomba ini oleh penyelenggara dan tidak dapat mendaftar lagi.",
    },
  },
  en: {
    chooseBranchTitle: "Choose a competition branch",
    onlyCandidatesTitle: "Only candidates can register",
    candidateAccountNeeded: "You need a verified candidate account to register for a competition.",
    notCandidateAccount:
      "Your account is not a candidate account. Sign in with a candidate account to register for this competition.",
    removedByOrganizer: (reason) =>
      `You were removed from this competition by the organizer. Reason: ${reason}`,
    notOpenYet: "Registration has not opened yet.",
    alreadyClosed: "Registration has closed.",
    paymentUnavailable:
      "This competition has a fee, but its organizer cannot receive payments yet. You cannot register right now. Contact the organizer or check back later.",
    minimumParticipantsWarning:
      "This competition is only certain to go ahead if the minimum number of participants is reached when registration closes.",
    organizerReceivesFree:
      "If you register, the organizer receives your name, username and email, and the submission and files you send.",
    organizerReceivesPaid:
      "If you register, the organizer receives your full name, username and email, and the submission and files you send.",
    chooseBranch: "Choose branch",
    chooseBranchName: (branchTitle) => `Choose branch ${branchTitle}`,
    closeDateNotStated: "Registration close date not stated",
    registrationCanceled: "Registration canceled",
    cancelRegistration: "Cancel registration",
    cancellationPolicy: "Cancellation is subject to the organizer's policy.",
    cancelClosedByProof:
      "You cannot cancel a registration yourself after the proof of transfer is sent. Contact the organizer if something is wrong.",
    individualWithheld:
      "Individual registration cannot open until the organizer can receive payments.",
    registerAgainClosedByProof:
      "You cannot register again because a proof of transfer was already sent for this registration.",
    registerAgainOnlyWhileOpen: "You can register again only while registration is open.",
    registerAgainWaitsForPayment:
      "You cannot register again until the organizer can receive payments.",
    registerAgainAvailable: "You can register again while registration is still open.",
    cancelDialogTitle: "Cancel your registration?",
    cancelDialogSummary: (competitionTitle) =>
      `Your registration for ${competitionTitle} will be canceled.`,
    cancelReasonLabel: "Reason for canceling",
    cancelReasonPlaceholder: "Example: I have a schedule conflict",
    cancelReasonMissing: "The reason is empty. Write your reason for canceling.",
    keepRegistration: "Go back",
    canceledMessage: "Registration canceled.",
    refusals: {
      competition_not_published: "This competition is not available for registration.",
      competition_wrong_mode: "This competition only accepts team registrations.",
      registration_deadline_passed: "The registration deadline has passed.",
      registration_category_required: "Choose the competition branch you want to enter.",
      registration_category_not_found: "The branch was not found in this competition.",
      cabang_cancelled: "This branch was canceled by the organizer.",
      registration_already_exists:
        "You have registered for this competition before. You cannot register again.",
      registration_not_found: "The registration was not found.",
      registration_not_owner: "You cannot cancel someone else's registration.",
      registration_wrong_status: "This registration has already been canceled.",
      registration_team_row_use_team_flow:
        "This registration belongs to a team. Only the team captain can cancel a team registration, in the Team section of this page.",
      cancellation_reason_required: "A reason for canceling is required.",
      cancellation_reason_too_long:
        "The reason for canceling is too long (500 characters at most).",
      registration_payment_unavailable:
        "The organizer of this competition cannot receive payments yet, so paid registrations cannot be processed. Contact the organizer.",
      cancellation_not_supported_for_paid:
        "A registration cannot be canceled after the proof of transfer is sent.",
      cancellation_disabled_by_institution:
        "The organizer does not allow cancellations for this competition.",
      cancellation_window_closed: "The cancellation deadline has passed.",
      registration_removed_by_host:
        "The organizer removed you from this competition, so you cannot register again.",
    },
  },
};
