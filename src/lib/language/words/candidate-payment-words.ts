import { PAYMENT_PAUSED_FOR_REVIEW_MESSAGE } from "@/lib/competitions/competition-freeze-copy";
import { EMPTY_FILE_MESSAGE, RELOAD_THEN_UPLOAD_MESSAGE } from "@/lib/errors/error-copy";
import type { PaymentDisplayStatus } from "@/lib/finance/payment-display";
import { teamProofAlreadySentMessage } from "@/lib/finance/team-payment-copy";
import type { WordsByLanguage } from "../words";

// The refusals that read the same whether the upload address or the record was refused.
type PaymentProofRefusalCode =
  | "forbidden"
  | "manual_proof_payment_not_found"
  | "manual_proof_resubmission_barred"
  | "manual_proof_not_manual_lane"
  | "manual_proof_object_missing"
  | "manual_proof_registration_cancelled"
  | "manual_proof_lane_closed"
  | "manual_proof_already_submitted"
  | "manual_proof_not_found"
  | "manual_proof_upload_unavailable"
  | "manual_proof_file_size_invalid"
  | "manual_proof_file_too_large";

export type CandidatePaymentWords = {
  cardTitle: string;
  transferInstruction: string;
  amountLabel: string;
  nextPriceLabel: string;
  // The date of the rise follows in an element of its own.
  nextPriceBeforeDate: (amount: string) => string;
  deadlineLabel: string;
  deadlineNotes: { settled: string; suspended: string; passed: string };
  timeLeft: {
    days: (count: number) => string;
    hours: (count: number) => string;
    minutes: (count: number) => string;
    underAMinute: string;
  };
  statuses: Record<PaymentDisplayStatus, string>;
  destinationTitle: string;
  bankLabel: string;
  accountNumberLabel: string;
  accountHolderLabel: string;
  copyAccountNumber: string;
  accountNumberCopied: string;
  accountNumberNotCopied: string;
  accountDetailsMissing: string;
  qrisImageName: string;
  qrisScan: string;
  doNotTransferAgain: string;
  qrisUnavailableUseAccount: string;
  qrisUnavailableContactOrganizer: string;
  uploadLabel: string;
  uploadNewLabel: string;
  formatsAndSizeLimit: (formats: string) => string;
  noFileChosen: string;
  chooseFile: string;
  send: string;
  sendName: string;
  proofSent: string;
  storageUploadFailed: string;
  connectionFailed: string;
  uploadAddressFailed: string;
  recordFailed: string;
  transferOnHold: string;
  proofUnderReview: string;
  registrationWithdrawn: string;
  expired: string;
  verified: string;
  rejected: string;
  rejectedForGood: string;
  rejectionReasonThenUpload: (reason: string) => string;
  rejectionReasonThenContact: (reason: string) => string;
  teamOneTransfer: string;
  teamProofSentBy: (name: string) => string;
  // The refusal of a second proof for the team's one payment.
  teamProofRefused: (senderName: string) => string;
  // The same refusal from an answer without the sender's name.
  teamProofRefusedUnnamed: (serverSentence: string) => string;
  refusals: Record<PaymentProofRefusalCode, string>;
  // The size is one the page cannot send, where the same code on a sent file is about the file.
  uploadAddressRefusals: { rate_limited: string; manual_proof_file_size_invalid: string };
  recordRefusals: { manual_proof_object_key_invalid: string; manual_proof_file_too_old: string };
  // The browser's check of a chosen file says the upload address's object key sentence too.
  refusalsNamingFormats: {
    manual_proof_object_key_invalid: (formats: string) => string;
    manual_proof_file_content_invalid: (formats: string) => string;
  };
  fileTooLarge: (size: string) => string;
  emptyFile: string;
};

const englishCount = (count: number, unit: string): string =>
  count === 1 ? `1 ${unit}` : `${count} ${unit}s`;

export const CANDIDATE_PAYMENT_WORDS: WordsByLanguage<CandidatePaymentWords> = {
  id: {
    cardTitle: "Pembayaran",
    transferInstruction:
      "Transfer langsung ke rekening penyelenggara, lalu unggah bukti transfernya di sini.",
    amountLabel: "Jumlah",
    nextPriceLabel: "Harga berikutnya",
    nextPriceBeforeDate: (amount) => `Naik jadi ${amount} pada`,
    deadlineLabel: "Batas waktu",
    deadlineNotes: {
      settled: "Tidak berlaku lagi, pembayaran ini sudah selesai.",
      suspended:
        "Tidak berlaku selama bukti transfer Anda ditinjau. Pendaftaran Anda tidak akan dibatalkan karena batas waktu ini.",
      passed: "Batas waktu sudah lewat.",
    },
    timeLeft: {
      days: (count) => `${count} hari lagi`,
      hours: (count) => `${count} jam lagi`,
      minutes: (count) => `${count} menit lagi`,
      underAMinute: "kurang dari semenit lagi",
    },
    // Single-word values capitalized, multi-word sentence case, per the form and control standards.
    statuses: {
      awaiting_transfer: "Menunggu pembayaran",
      awaiting_review: "Menunggu verifikasi",
      rejected_resubmittable: "Perlu bukti baru",
      rejected_final: "Ditolak",
      paid: "Lunas",
      expired: "Kedaluwarsa",
      refunded: "Dikembalikan",
    },
    destinationTitle: "Tujuan transfer",
    bankLabel: "Bank",
    accountNumberLabel: "Nomor rekening",
    accountHolderLabel: "Atas nama",
    copyAccountNumber: "Salin nomor rekening",
    accountNumberCopied: "Nomor rekening disalin.",
    accountNumberNotCopied: "Nomor rekening gagal disalin. Salin dengan tangan.",
    accountDetailsMissing:
      "Informasi rekening belum tersedia untuk pembayaran ini. Hubungi penyelenggara sebelum melakukan transfer.",
    qrisImageName: "Kode QRIS penyelenggara",
    qrisScan: "Pindai kode QRIS di atas, lalu unggah bukti transaksinya di sini.",
    doNotTransferAgain:
      "Jika jumlah yang benar sudah ditransfer ke penyelenggara, jangan mentransfer lagi. Cukup unggah bukti yang baru.",
    qrisUnavailableUseAccount:
      "Kode QRIS tidak dapat ditampilkan. Silakan transfer ke rekening di atas atau hubungi penyelenggara.",
    qrisUnavailableContactOrganizer:
      "Kode QRIS tidak dapat ditampilkan. Silakan hubungi penyelenggara.",
    uploadLabel: "Unggah bukti transfer",
    uploadNewLabel: "Unggah bukti transfer baru",
    formatsAndSizeLimit: (formats) => `${formats} (maks. 10 MB).`,
    noFileChosen: "Belum ada berkas yang dipilih",
    chooseFile: "Unggah",
    send: "Kirim",
    sendName: "Kirim bukti transfer",
    proofSent: "Bukti transfer terkirim. Menunggu verifikasi penyelenggara.",
    storageUploadFailed: "Unggahan ke penyimpanan gagal. Coba lagi.",
    connectionFailed: "Pengiriman gagal karena gangguan koneksi.",
    uploadAddressFailed: "Gagal menyiapkan unggahan. Coba lagi.",
    recordFailed: "Gagal mengirim bukti transfer. Coba lagi.",
    transferOnHold: PAYMENT_PAUSED_FOR_REVIEW_MESSAGE,
    proofUnderReview:
      "Bukti transfer Anda sedang ditinjau penyelenggara. Anda tidak perlu melakukan apa pun.",
    registrationWithdrawn:
      "Anda telah membatalkan pendaftaran ini. Pembayarannya tidak perlu dilanjutkan.",
    // "secara otomatis" is load-bearing: nobody decided this, and a cancellation with no visible
    // author reads as a rejection by the organizer or a withdrawal by the candidate.
    expired:
      "Batas waktu pembayaran telah lewat, sehingga pendaftaran ini dibatalkan secara otomatis. Jika Anda sudah melakukan transfer, hubungi penyelenggara.",
    verified: "Pembayaran Anda sudah diverifikasi penyelenggara.",
    rejected: "Bukti transfer ditolak.",
    rejectedForGood: "Bukti transfer ditolak dan tidak dapat dikirim ulang.",
    rejectionReasonThenUpload: (reason) =>
      `Alasan: ${reason} Unggah bukti yang baru sebelum batas waktu.`,
    rejectionReasonThenContact: (reason) =>
      `Alasan: ${reason} Hubungi penyelenggara sebelum batas waktu di atas. Jika terlewat, pendaftaran ini dibatalkan secara otomatis.`,
    teamOneTransfer:
      "Satu kali transfer untuk seluruh tim. Pastikan hanya satu anggota yang mentransfer.",
    teamProofSentBy: (name) => `Bukti transfer sudah dikirim oleh ${name}.`,
    teamProofRefused: teamProofAlreadySentMessage,
    teamProofRefusedUnnamed: (serverSentence) => serverSentence,
    refusals: {
      forbidden: "Akun Anda bukan akun kandidat. Masuk dengan akun kandidat untuk melanjutkan.",
      manual_proof_payment_not_found: "Pembayaran tidak ditemukan. Muat ulang halaman.",
      manual_proof_resubmission_barred: "Bukti transfer ini tidak dapat dikirim ulang.",
      manual_proof_not_manual_lane:
        "Hanya pembayaran transfer manual yang menerima bukti transfer.",
      manual_proof_object_missing:
        "Berkas bukti transfer belum selesai diunggah. Silakan unggah ulang.",
      manual_proof_registration_cancelled:
        "Pendaftaran ini sudah dibatalkan, sehingga bukti transfer tidak dapat diproses.",
      manual_proof_lane_closed:
        "Pembayaran ini sudah selesai, sehingga bukti transfer tidak dapat diproses.",
      manual_proof_already_submitted:
        "Pembayaran ini sudah memiliki bukti transfer. Muat ulang halaman untuk mengirim ulang.",
      manual_proof_not_found: "Belum ada bukti transfer untuk dikirim ulang.",
      manual_proof_upload_unavailable: "Unggahan berkas sedang tidak tersedia. Coba lagi nanti.",
      manual_proof_file_size_invalid:
        "Ukuran berkas bukti transfer tidak valid. Pilih berkas lain lalu unggah ulang.",
      manual_proof_file_too_large: "Ukuran berkas melebihi 10 MB.",
    },
    uploadAddressRefusals: {
      rate_limited: "Terlalu banyak permintaan unggah. Coba lagi dalam beberapa menit.",
      manual_proof_file_size_invalid: RELOAD_THEN_UPLOAD_MESSAGE,
    },
    recordRefusals: {
      manual_proof_object_key_invalid:
        "Berkas bukti transfer tidak valid. Pilih berkas lain lalu unggah ulang.",
      manual_proof_file_too_old:
        "Bukti transfer ini diunggah lebih dari 6 hari yang lalu. Unggah sekali lagi.",
    },
    refusalsNamingFormats: {
      manual_proof_object_key_invalid: (formats) =>
        `Format tidak didukung. Unggah bukti transfer dalam format ${formats}.`,
      manual_proof_file_content_invalid: (formats) =>
        `Isi berkas bukan ${formats}. Coba unggah tangkapan layar (screenshot) bukti transfer.`,
    },
    fileTooLarge: (size) => `Ukuran berkas melebihi ${size}.`,
    emptyFile: EMPTY_FILE_MESSAGE,
  },
  en: {
    cardTitle: "Payment",
    transferInstruction:
      "Transfer directly to the organizer's account, then upload the proof of transfer here.",
    amountLabel: "Amount",
    nextPriceLabel: "Next price",
    nextPriceBeforeDate: (amount) => `Goes up to ${amount} on`,
    deadlineLabel: "Deadline",
    deadlineNotes: {
      settled: "No longer applies, because this payment is finished.",
      suspended:
        "Does not apply while your proof of transfer is being reviewed. Your registration will not be canceled because of this deadline.",
      passed: "The deadline has passed.",
    },
    timeLeft: {
      days: (count) => `${englishCount(count, "day")} left`,
      hours: (count) => `${englishCount(count, "hour")} left`,
      minutes: (count) => `${englishCount(count, "minute")} left`,
      underAMinute: "less than a minute left",
    },
    statuses: {
      awaiting_transfer: "Waiting for payment",
      awaiting_review: "Waiting for verification",
      rejected_resubmittable: "New proof needed",
      rejected_final: "Rejected",
      paid: "Paid",
      expired: "Expired",
      refunded: "Refunded",
    },
    destinationTitle: "Transfer to",
    bankLabel: "Bank",
    accountNumberLabel: "Account number",
    accountHolderLabel: "Account holder",
    copyAccountNumber: "Copy account number",
    accountNumberCopied: "Account number copied.",
    accountNumberNotCopied: "The account number could not be copied. Copy it by hand.",
    accountDetailsMissing:
      "The account details for this payment are not available yet. Contact the organizer before you make a transfer.",
    qrisImageName: "The organizer's QRIS code",
    qrisScan: "Scan the QRIS code above, then upload the proof of the transaction here.",
    doNotTransferAgain:
      "If the correct amount has already been transferred to the organizer, do not transfer it again. Just upload a new proof.",
    qrisUnavailableUseAccount:
      "The QRIS code cannot be shown. Transfer to the account above or contact the organizer.",
    qrisUnavailableContactOrganizer: "The QRIS code cannot be shown. Contact the organizer.",
    uploadLabel: "Upload proof of transfer",
    uploadNewLabel: "Upload new proof of transfer",
    formatsAndSizeLimit: (formats) => `${formats} (max. 10 MB).`,
    noFileChosen: "No file chosen",
    chooseFile: "Choose file",
    send: "Send",
    sendName: "Send proof of transfer",
    proofSent: "Proof of transfer sent. Waiting for the organizer to verify it.",
    storageUploadFailed: "The upload failed. Try again.",
    connectionFailed: "Sending failed because of a connection problem.",
    uploadAddressFailed: "Could not prepare the upload. Try again.",
    recordFailed: "Could not send the proof of transfer. Try again.",
    transferOnHold:
      "Do not transfer money yet. Lombakita staff are checking this competition. We will let you know when the check is finished.",
    proofUnderReview:
      "The organizer is reviewing your proof of transfer. You do not need to do anything.",
    registrationWithdrawn:
      "You canceled this registration. You do not need to continue the payment.",
    expired:
      "The payment deadline has passed, so this registration was canceled automatically. If you already made the transfer, contact the organizer.",
    verified: "The organizer has verified your payment.",
    rejected: "Proof of transfer rejected.",
    rejectedForGood: "Proof of transfer rejected, and it cannot be sent again.",
    rejectionReasonThenUpload: (reason) =>
      `Reason: ${reason} Upload the new proof before the deadline.`,
    rejectionReasonThenContact: (reason) =>
      `Reason: ${reason} Contact the organizer before the deadline above. If it passes, this registration is canceled automatically.`,
    teamOneTransfer:
      "One transfer for the whole team. Make sure that only one member makes the transfer.",
    teamProofSentBy: (name) => `${name} already sent the proof of transfer.`,
    teamProofRefused: (senderName) =>
      `${senderName} has already sent the proof of transfer for your team. If you have also made a transfer, contact the organizer.`,
    teamProofRefusedUnnamed: () =>
      "Another member of your team has already sent the proof of transfer. If you have also made a transfer, contact the organizer.",
    refusals: {
      forbidden:
        "Your account is not a candidate account. Sign in with a candidate account to continue.",
      manual_proof_payment_not_found: "The payment was not found. Reload the page.",
      manual_proof_resubmission_barred: "This proof of transfer cannot be sent again.",
      manual_proof_not_manual_lane: "Only payments by manual transfer take a proof of transfer.",
      manual_proof_object_missing:
        "The proof of transfer has not finished uploading. Upload it again.",
      manual_proof_registration_cancelled:
        "This registration has been canceled, so the proof of transfer cannot be processed.",
      manual_proof_lane_closed:
        "This payment is closed, so the proof of transfer cannot be processed.",
      manual_proof_already_submitted:
        "This payment already has a proof of transfer. Reload the page to send a new one.",
      manual_proof_not_found: "There is no proof of transfer to replace yet.",
      manual_proof_upload_unavailable: "File uploads are not available right now. Try again later.",
      manual_proof_file_size_invalid:
        "The size of the proof of transfer file is not valid. Choose another file, then send it.",
      manual_proof_file_too_large: "The file is larger than 10 MB.",
    },
    uploadAddressRefusals: {
      rate_limited: "Too many upload requests. Try again in a few minutes.",
      manual_proof_file_size_invalid: "Reload the page, then upload the file again.",
    },
    recordRefusals: {
      manual_proof_object_key_invalid:
        "The proof of transfer file is not valid. Choose another file, then send it.",
      manual_proof_file_too_old:
        "This proof of transfer was uploaded more than 6 days ago. Upload it again.",
    },
    refusalsNamingFormats: {
      manual_proof_object_key_invalid: (formats) =>
        `This format is not supported. Upload the proof of transfer in one of these formats: ${formats}.`,
      manual_proof_file_content_invalid: (formats) =>
        `The file is not in one of these formats: ${formats}. Try uploading a screenshot of the proof of transfer.`,
    },
    fileTooLarge: (size) => `The file is larger than ${size}.`,
    emptyFile: "The file is empty. Choose another file.",
  },
};
