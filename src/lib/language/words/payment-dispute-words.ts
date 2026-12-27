import type { PaymentDerivedStatus } from "@/lib/finance/payment-state";
import type { ManualPaymentProofStatus } from "@/lib/finance/payment-model";
import type { WordsByLanguage } from "../words";
import { CANDIDATE_PAYMENT_WORDS } from "./candidate-payment-words";
import { PROOF_CHECK_WORDS } from "./proof-check-words";
import { REPOST_REFUSAL_WORDS } from "./repost-refusal-words";
import { STAFF_INSTITUTION_WORDS } from "./staff-institution-words";

type ProofFileRefusalCode =
  | "manual_proof_upload_unavailable"
  | "manual_proof_not_found"
  | "operator_actor_is_target"
  | "operator_actor_conflicted"
  | "operator_actor_not_found"
  | "operator_actor_not_platform_ops"
  | "operator_actor_suspended";

// The finance pages of payment disputes: the list, one payment and the button that opens its proof.
type PaymentDisputeWords = {
  proofStatuses: Record<ManualPaymentProofStatus, string>;
  // What the ledger says about the money, named for staff and not for the person who pays.
  ledgerStatuses: Record<PaymentDerivedStatus, string>;
  proofCount: (count: number) => string;
  list: {
    title: string;
    metadataDescription: string;
    description: string;
    columns: {
      payer: string;
      competition: string;
      institution: string;
      amount: string;
      status: string;
      sentAt: string;
    };
    organizerDecides: string;
    emptyTitle: string;
    emptyDescription: string;
    tableName: string;
    pagingName: string;
  };
  detail: {
    title: string;
    metadataDescription: string;
    moneyGoesToOrganizer: string;
    paymentHeading: string;
    amountLabel: string;
    recordedLabel: string;
    ledgerStatusLabel: string;
    institutionLabel: string;
    deadlineLabel: string;
    sentByLabel: string;
    noProof: string;
    currentProofHeading: string;
    attempt: (attemptNumber: number) => string;
    sentAtLabel: string;
    recordedReason: (reason: string) => string;
    historyHeading: string;
    noClosedAttempt: string;
    decidedLabel: string;
    reasonLabel: string;
  };
  proofFile: {
    viewButton: string;
    refusals: Record<ProofFileRefusalCode, string>;
    fallback: string;
    connectionFailed: string;
  };
};

export const PAYMENT_DISPUTE_WORDS: WordsByLanguage<PaymentDisputeWords> = {
  id: {
    proofStatuses: PROOF_CHECK_WORDS.id.statuses,
    ledgerStatuses: {
      pending: "Menunggu",
      succeeded: "Berhasil",
      failed: "Gagal",
      expired: CANDIDATE_PAYMENT_WORDS.id.statuses.expired,
      refunded: CANDIDATE_PAYMENT_WORDS.id.statuses.refunded,
    },
    proofCount: (count) => `${count} bukti transfer`,
    list: {
      title: "Sengketa pembayaran",
      metadataDescription: "Riwayat bukti transfer lintas lembaga untuk penanganan sengketa.",
      description: "Riwayat bukti transfer lintas lembaga. Hanya untuk dibaca.",
      columns: {
        payer: PROOF_CHECK_WORDS.id.participantLabel,
        competition: "Lomba",
        institution: "Lembaga",
        amount: CANDIDATE_PAYMENT_WORDS.id.amountLabel,
        status: "Status",
        sentAt: PROOF_CHECK_WORDS.id.sentAtLabel,
      },
      organizerDecides:
        "Keputusan atas bukti transfer dibuat oleh penyelenggara, yang menerima dananya langsung di rekening mereka. Halaman ini tidak dapat memverifikasi atau menolak pembayaran mana pun. Bukti yang tertahan dapat dibatalkan di halaman Pembayaran Tertahan.",
      emptyTitle: PROOF_CHECK_WORDS.id.emptyTitle,
      emptyDescription: PROOF_CHECK_WORDS.id.emptyDescription,
      tableName: "Bukti transfer",
      pagingName: PROOF_CHECK_WORDS.id.pagingName,
    },
    detail: {
      title: "Rincian pembayaran",
      metadataDescription: "Riwayat lengkap satu bukti transfer untuk penanganan sengketa.",
      moneyGoesToOrganizer:
        "Dana pembayaran ini masuk ke rekening lembaga penyelenggara, bukan ke Lombakita. Keputusan atas bukti transfer sepenuhnya milik penyelenggara.",
      paymentHeading: CANDIDATE_PAYMENT_WORDS.id.cardTitle,
      amountLabel: CANDIDATE_PAYMENT_WORDS.id.amountLabel,
      recordedLabel: "Tercatat diterima",
      ledgerStatusLabel: "Status pencatatan",
      institutionLabel: "Lembaga",
      deadlineLabel: CANDIDATE_PAYMENT_WORDS.id.deadlineLabel,
      sentByLabel: PROOF_CHECK_WORDS.id.sentByLabel,
      noProof: "Peserta ini belum pernah mengirim bukti transfer untuk pembayaran tersebut.",
      currentProofHeading: "Bukti transfer terkini",
      attempt: (attemptNumber) => `Percobaan ke-${attemptNumber}`,
      sentAtLabel: PROOF_CHECK_WORDS.id.sentAtLabel,
      recordedReason: (reason) => `Alasan tercatat: ${reason}`,
      historyHeading: "Riwayat percobaan",
      noClosedAttempt:
        "Belum ada percobaan yang ditutup. Bukti transfer di atas masih percobaan pertama.",
      decidedLabel: "Diputus",
      reasonLabel: PROOF_CHECK_WORDS.id.reasonLabel,
    },
    proofFile: {
      viewButton: "Lihat bukti transfer",
      refusals: {
        manual_proof_upload_unavailable:
          PROOF_CHECK_WORDS.id.refusals.manual_proof_upload_unavailable,
        manual_proof_not_found:
          "Bukti transfer tidak ditemukan. Muat ulang halaman lalu coba lagi.",
        operator_actor_is_target:
          "Anda tidak dapat membuka bukti transfer dari pembayaran Anda sendiri.",
        operator_actor_conflicted:
          STAFF_INSTITUTION_WORDS.id.list.rename.refusals.operator_actor_conflicted,
        operator_actor_not_found: REPOST_REFUSAL_WORDS.id.refusals.operator_actor_not_found,
        operator_actor_not_platform_ops:
          REPOST_REFUSAL_WORDS.id.refusals.operator_actor_not_platform_ops,
        operator_actor_suspended: REPOST_REFUSAL_WORDS.id.refusals.operator_actor_suspended,
      },
      fallback: PROOF_CHECK_WORDS.id.fallbacks.open,
      connectionFailed: PROOF_CHECK_WORDS.id.proofNotOpened,
    },
  },
  en: {
    proofStatuses: PROOF_CHECK_WORDS.en.statuses,
    ledgerStatuses: {
      pending: "Pending",
      succeeded: "Succeeded",
      failed: "Failed",
      expired: CANDIDATE_PAYMENT_WORDS.en.statuses.expired,
      refunded: CANDIDATE_PAYMENT_WORDS.en.statuses.refunded,
    },
    proofCount: (count) => (count === 1 ? "1 proof of transfer" : `${count} proofs of transfer`),
    list: {
      title: "Payment disputes",
      metadataDescription:
        "The history of proofs of transfer across institutions, for handling disputes.",
      description: "The history of proofs of transfer across institutions. For reading only.",
      columns: {
        payer: PROOF_CHECK_WORDS.en.participantLabel,
        competition: "Competition",
        institution: "Institution",
        amount: CANDIDATE_PAYMENT_WORDS.en.amountLabel,
        status: "Status",
        sentAt: PROOF_CHECK_WORDS.en.sentAtLabel,
      },
      organizerDecides:
        "The organizer decides on a proof of transfer, and receives the money directly in their own account. This page cannot verify or reject any payment. A proof that is on hold can be voided on the Payments on hold page.",
      emptyTitle: PROOF_CHECK_WORDS.en.emptyTitle,
      emptyDescription: PROOF_CHECK_WORDS.en.emptyDescription,
      tableName: "Proofs of transfer",
      pagingName: PROOF_CHECK_WORDS.en.pagingName,
    },
    detail: {
      title: "Payment details",
      metadataDescription: "The full history of one proof of transfer, for handling disputes.",
      moneyGoesToOrganizer:
        "The money of this payment goes to the account of the organizing institution, not to Lombakita. The decision on a proof of transfer belongs entirely to the organizer.",
      paymentHeading: CANDIDATE_PAYMENT_WORDS.en.cardTitle,
      amountLabel: CANDIDATE_PAYMENT_WORDS.en.amountLabel,
      recordedLabel: "Recorded as received",
      ledgerStatusLabel: "Recording status",
      institutionLabel: "Institution",
      deadlineLabel: CANDIDATE_PAYMENT_WORDS.en.deadlineLabel,
      sentByLabel: PROOF_CHECK_WORDS.en.sentByLabel,
      noProof: "This participant has never sent a proof of transfer for this payment.",
      currentProofHeading: "Current proof of transfer",
      attempt: (attemptNumber) => `Attempt ${attemptNumber}`,
      sentAtLabel: PROOF_CHECK_WORDS.en.sentAtLabel,
      recordedReason: (reason) => `Recorded reason: ${reason}`,
      historyHeading: "Attempt history",
      noClosedAttempt:
        "No attempt has been closed yet. The proof of transfer above is still the first attempt.",
      decidedLabel: "Decided",
      reasonLabel: PROOF_CHECK_WORDS.en.reasonLabel,
    },
    proofFile: {
      viewButton: "View proof of transfer",
      refusals: {
        manual_proof_upload_unavailable:
          PROOF_CHECK_WORDS.en.refusals.manual_proof_upload_unavailable,
        manual_proof_not_found:
          "The proof of transfer was not found. Reload the page, then try again.",
        operator_actor_is_target: "You cannot open the proof of transfer of your own payment.",
        operator_actor_conflicted:
          STAFF_INSTITUTION_WORDS.en.list.rename.refusals.operator_actor_conflicted,
        operator_actor_not_found: REPOST_REFUSAL_WORDS.en.refusals.operator_actor_not_found,
        operator_actor_not_platform_ops:
          REPOST_REFUSAL_WORDS.en.refusals.operator_actor_not_platform_ops,
        operator_actor_suspended: REPOST_REFUSAL_WORDS.en.refusals.operator_actor_suspended,
      },
      fallback: PROOF_CHECK_WORDS.en.fallbacks.open,
      connectionFailed: PROOF_CHECK_WORDS.en.proofNotOpened,
    },
  },
};
