import { OWN_PROOF_VERDICT_MESSAGE } from "@/lib/errors/error-copy";
import type { ManualPaymentProofStatus } from "@/lib/finance/payment-model";
import type { WordsByLanguage } from "../words";
import { CANDIDATE_PAYMENT_WORDS } from "./candidate-payment-words";
import { COMPETITION_LIST_WORDS } from "./competition-list-words";
import { PAYMENT_DETAILS_WORDS } from "./payment-details-words";

type RefusalAction = "open" | "decision";

type ProofRefusalCode =
  | "forbidden"
  | "manual_proof_not_found"
  | "manual_proof_upload_unavailable"
  | "manual_proof_action_unrecognised"
  | "manual_proof_not_pending"
  | "payment_proof_own_place"
  | "manual_proof_payment_not_found"
  | "manual_proof_registration_cancelled"
  | "manual_proof_lane_closed"
  | "manual_proof_reason_required"
  | "manual_proof_first_rejection_cannot_bar";

export type ProofCheckWords = {
  title: string;
  description: string;
  cabangOfCompetition: (cabangTitle: string, competitionTitle: string) => string;
  participantsLink: string;
  summaryName: string;
  // The count stands in its own mark, so the sentence is split after it.
  awaitingTail: (count: number) => string;
  compareBeforeDeciding: string;
  noMatchTitle: string;
  noMatchDescription: string;
  clearFilters: string;
  pagingName: string;
  matchCount: (count: number) => string;
  allStatuses: string;
  searchLabel: string;
  searchPlaceholder: string;
  searchButton: string;
  statusFilterLabel: string;
  statuses: Record<ManualPaymentProofStatus, string>;
  refusals: Record<ProofRefusalCode, string>;
  fallbacks: Record<RefusalAction, string>;
  proofNotOpened: string;
  decisionNotSent: string;
  verifyTitle: string;
  verifyStatement: (amount: string, payerName: string) => string;
  paymentRulesLink: string;
  cancel: string;
  verify: string;
  verified: string;
  rejectTitle: string;
  reject: string;
  rejectName: string;
  rejected: string;
  emptyTitle: string;
  emptyDescription: string;
  priorAttempts: (count: number) => string;
  amountLabel: string;
  sentAtLabel: string;
  late: string;
  deadlineLabel: string;
  sentByLabel: string;
  viewProof: string;
  reasonLabel: string;
  // Both follow the reason, so each starts with its space.
  mayResend: string;
  mayNotResend: string;
  participantLabel: string;
  rejectionReasonLabel: string;
  rejectionReasonPlaceholder: string;
  barTick: string;
  firstProofLabel: string;
  feeIsPriceAtFirstProof: string;
  // What the rejection gives the payer, without and with the tick that forbids a new proof.
  newProofWindow: string;
  barredWindow: string;
};

export const PROOF_CHECK_WORDS: WordsByLanguage<ProofCheckWords> = {
  id: {
    title: "Verifikasi pembayaran",
    description: "Tinjau bukti transfer peserta untuk lomba berbayar.",
    cabangOfCompetition: (cabangTitle, competitionTitle) =>
      `Cabang ${cabangTitle} di ${competitionTitle}`,
    participantsLink: "Peserta",
    summaryName: "Ringkasan bukti transfer",
    awaitingTail: () => " bukti transfer menunggu keputusan Anda.",
    compareBeforeDeciding:
      "Cocokkan setiap bukti transfer dengan mutasi rekening Anda sebelum memberi keputusan.",
    noMatchTitle: "Tidak ada bukti transfer yang cocok",
    noMatchDescription: "Coba nama lain atau pilih status lain.",
    clearFilters: COMPETITION_LIST_WORDS.id.clearFiltersAction,
    pagingName: "Halaman bukti transfer",
    matchCount: (count) => `${count} bukti transfer cocok`,
    allStatuses: "Semua",
    searchLabel: "Cari peserta",
    searchPlaceholder: "Cari nama peserta…",
    searchButton: "Cari",
    statusFilterLabel: "Status",
    // Single-word values capitalized, multi-word sentence case, per the form and control standards.
    statuses: {
      pending_review: "Perlu ditinjau",
      verified: "Diverifikasi",
      rejected: "Ditolak",
      voided: "Dibatalkan platform",
    },
    refusals: {
      forbidden: "Hanya pemilik atau staf institusi yang dapat meninjau bukti transfer.",
      manual_proof_not_found: "Bukti transfer tidak ditemukan.",
      manual_proof_upload_unavailable:
        "Penyimpanan berkas tidak tersedia, jadi bukti transfer belum dapat dibuka. Coba lagi nanti.",
      manual_proof_action_unrecognised:
        "Permintaan tidak dapat diproses. Muat ulang halaman lalu coba lagi.",
      manual_proof_not_pending:
        "Bukti transfer ini tidak sedang menunggu tinjauan, mungkin sudah ditinjau.",
      payment_proof_own_place: OWN_PROOF_VERDICT_MESSAGE,
      manual_proof_payment_not_found: "Pembayaran tidak ditemukan.",
      manual_proof_registration_cancelled:
        CANDIDATE_PAYMENT_WORDS.id.refusals.manual_proof_registration_cancelled,
      manual_proof_lane_closed: CANDIDATE_PAYMENT_WORDS.id.refusals.manual_proof_lane_closed,
      manual_proof_reason_required:
        "Penolakan harus menyertakan alasan agar peserta tahu apa yang perlu diperbaiki.",
      manual_proof_first_rejection_cannot_bar:
        "Penolakan pertama harus mengizinkan bukti baru. Muat ulang halaman, lalu coba lagi.",
    },
    fallbacks: {
      open: "Bukti transfer tidak dapat dibuka. Coba lagi.",
      decision: "Keputusan gagal disimpan. Coba lagi.",
    },
    proofNotOpened: "Gagal membuka bukti transfer karena gangguan koneksi.",
    decisionNotSent: "Keputusan gagal disimpan karena gangguan koneksi.",
    verifyTitle: "Verifikasi bukti transfer?",
    verifyStatement: (amount, payerName) =>
      `Anda menyatakan telah menerima ${amount} dari ${payerName}. Pastikan dana sudah terlihat pada mutasi rekening institusi Anda sebelum memverifikasi. Setelah diverifikasi, koreksi hanya dapat dilakukan oleh tim Lombakita.`,
    paymentRulesLink: PAYMENT_DETAILS_WORDS.id.paymentRulesLink,
    cancel: "Batal",
    verify: "Verifikasi",
    verified: "Pembayaran diverifikasi.",
    rejectTitle: "Tolak bukti transfer?",
    reject: "Tolak",
    rejectName: "Tolak pembayaran",
    rejected: CANDIDATE_PAYMENT_WORDS.id.rejected,
    emptyTitle: "Belum ada bukti transfer",
    emptyDescription: "Bukti transfer akan muncul di sini setelah peserta mengunggahnya.",
    priorAttempts: (count) => `${count} bukti sebelumnya sudah ditinjau untuk pembayaran ini.`,
    amountLabel: CANDIDATE_PAYMENT_WORDS.id.amountLabel,
    sentAtLabel: "Dikirim",
    late: "Terlambat",
    deadlineLabel: CANDIDATE_PAYMENT_WORDS.id.deadlineLabel,
    sentByLabel: "Dikirim oleh",
    viewProof: "Lihat bukti",
    reasonLabel: "Alasan",
    mayResend: " Peserta masih dapat mengirim bukti baru.",
    mayNotResend: " Peserta tidak dapat mengirim ulang.",
    participantLabel: "Peserta",
    rejectionReasonLabel: "Alasan penolakan",
    rejectionReasonPlaceholder: "Contoh: nominal transfer tidak sesuai dengan biaya pendaftaran.",
    barTick: "Peserta tidak boleh mengirim bukti baru",
    firstProofLabel: "Bukti pertama",
    feeIsPriceAtFirstProof: "Biayanya adalah harga saat bukti pertama dikirim.",
    newProofWindow:
      "Selama pendaftarannya masih aktif, peserta mendapat waktu 24 jam untuk mengirim bukti baru dengan biaya yang sama, paling lambat sampai acara dimulai. Jika tidak ada bukti baru sampai saat itu, pendaftaran dibatalkan secara otomatis. Jika acara sudah dimulai, pendaftaran dibatalkan dalam waktu sekitar satu jam. Selama lomba dibekukan, bukti tidak dapat dikirim dan batas waktu tidak berjalan.",
    barredWindow:
      "Peserta tidak dapat mengirim bukti baru. Setelah 24 jam, atau saat acara dimulai jika lebih cepat, pendaftaran dibatalkan secara otomatis. Jika acara sudah dimulai, pendaftaran dibatalkan dalam waktu sekitar satu jam. Sebelum itu, hanya tim Lombakita yang dapat memberi kesempatan lagi. Selama lomba dibekukan, batas waktu tidak berjalan.",
  },
  en: {
    title: "Payment verification",
    description: "Review the participants' proofs of transfer for a paid competition.",
    cabangOfCompetition: (cabangTitle, competitionTitle) =>
      `Branch ${cabangTitle} in ${competitionTitle}`,
    participantsLink: "Participants",
    summaryName: "Proof of transfer summary",
    awaitingTail: (count) =>
      count === 1
        ? " proof of transfer is waiting for your decision."
        : " proofs of transfer are waiting for your decision.",
    compareBeforeDeciding:
      "Compare each proof of transfer with your account statement before you decide.",
    noMatchTitle: "No matching proofs of transfer",
    noMatchDescription: "Try another name or choose another status.",
    clearFilters: COMPETITION_LIST_WORDS.en.clearFiltersAction,
    pagingName: "Proof of transfer pages",
    matchCount: (count) =>
      count === 1 ? "1 matching proof of transfer" : `${count} matching proofs of transfer`,
    allStatuses: "All",
    searchLabel: "Search participants",
    searchPlaceholder: "Search participant name…",
    searchButton: "Search",
    statusFilterLabel: "Status",
    statuses: {
      pending_review: "Needs review",
      verified: "Verified",
      rejected: "Rejected",
      voided: "Voided by Lombakita staff",
    },
    refusals: {
      forbidden: "Only an owner or staff member of the institution can review proofs of transfer.",
      manual_proof_not_found: "The proof of transfer was not found.",
      manual_proof_upload_unavailable:
        "File storage is not available, so the proof of transfer cannot be opened right now. Try again later.",
      manual_proof_action_unrecognised:
        "The request cannot be processed. Reload the page, then try again.",
      manual_proof_not_pending:
        "This proof of transfer is not waiting for a review. It may have been reviewed already.",
      payment_proof_own_place:
        "You cannot check this proof of transfer because you are part of this registration or sent a proof for it. Ask another owner or staff member to check it.",
      manual_proof_payment_not_found: "The payment was not found.",
      manual_proof_registration_cancelled:
        CANDIDATE_PAYMENT_WORDS.en.refusals.manual_proof_registration_cancelled,
      manual_proof_lane_closed: CANDIDATE_PAYMENT_WORDS.en.refusals.manual_proof_lane_closed,
      manual_proof_reason_required:
        "A rejection must give a reason so that the participant knows what to fix.",
      manual_proof_first_rejection_cannot_bar:
        "The first rejection must allow a new proof. Reload the page, then try again.",
    },
    fallbacks: {
      open: "Could not open the proof of transfer. Try again.",
      decision: "Could not save the decision. Try again.",
    },
    proofNotOpened: "Could not open the proof of transfer because of a connection problem.",
    decisionNotSent: "Could not save the decision because of a connection problem.",
    verifyTitle: "Verify the proof of transfer?",
    verifyStatement: (amount, payerName) =>
      `You confirm that you have received ${amount} from ${payerName}. Make sure the money shows on your institution's account statement before you verify. After that, only Lombakita staff can make a correction.`,
    paymentRulesLink: PAYMENT_DETAILS_WORDS.en.paymentRulesLink,
    cancel: "Cancel",
    verify: "Verify",
    verified: "Payment verified.",
    rejectTitle: "Reject the proof of transfer?",
    reject: "Reject",
    rejectName: "Reject payment",
    rejected: CANDIDATE_PAYMENT_WORDS.en.rejected,
    emptyTitle: "No proofs of transfer yet",
    emptyDescription: "Proofs of transfer appear here after participants upload them.",
    priorAttempts: (count) =>
      count === 1
        ? "1 earlier proof has been reviewed for this payment."
        : `${count} earlier proofs have been reviewed for this payment.`,
    amountLabel: CANDIDATE_PAYMENT_WORDS.en.amountLabel,
    sentAtLabel: "Sent",
    late: "Late",
    deadlineLabel: CANDIDATE_PAYMENT_WORDS.en.deadlineLabel,
    sentByLabel: "Sent by",
    viewProof: "View proof",
    reasonLabel: "Reason",
    mayResend: " The participant can still send a new proof.",
    mayNotResend: " The participant cannot send another one.",
    participantLabel: "Participant",
    rejectionReasonLabel: "Reason for the rejection",
    rejectionReasonPlaceholder:
      "Example: the amount of the transfer does not match the registration fee.",
    barTick: "The participant cannot send a new proof",
    firstProofLabel: "First proof",
    feeIsPriceAtFirstProof: "The fee is the price when the first proof was sent.",
    newProofWindow:
      "As long as the registration is still active, the participant has 24 hours to send a new proof at the same fee, but never past the start of the event. If no new proof is sent by then, the registration is canceled automatically. If the event has already started, the registration is canceled within about an hour. While the competition is frozen, no proof can be sent and the deadline does not run.",
    barredWindow:
      "The participant cannot send a new proof. After 24 hours, or at the start of the event if that is sooner, the registration is canceled automatically. If the event has already started, the registration is canceled within about an hour. Before that, only Lombakita staff can give another chance. While the competition is frozen, the deadline does not run.",
  },
};
