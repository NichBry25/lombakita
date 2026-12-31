import type { WordsByLanguage } from "../words";
import { PAYMENT_DISPUTE_WORDS } from "./payment-dispute-words";
import { PROOF_CHECK_WORDS } from "./proof-check-words";
import { REPOST_REFUSAL_WORDS } from "./repost-refusal-words";
import { STAFF_INSTITUTION_WORDS } from "./staff-institution-words";

type VoidRefusalCode =
  | "ops_reason_required"
  | "manual_proof_not_voidable"
  | "payment_proof_own_place"
  | "operator_actor_is_target"
  | "operator_actor_conflicted"
  | "operator_actor_not_found"
  | "operator_actor_not_platform_ops"
  | "operator_actor_suspended";

// The finance page of payments on hold: its two lists, its search and the pop-up that voids a proof.
type PaymentHoldWords = {
  page: {
    title: string;
    metadataDescription: string;
    proofCount: (count: number) => string;
    barredCount: (count: number) => string;
    matchLine: (competitionCount: number, participantCount: number, searchedFor: string) => string;
    showAll: string;
    blockedPagingName: string;
    barredPagingName: string;
  };
  search: {
    label: string;
    placeholder: string;
    // Keyed by the kind that the suggestions route answers with.
    suggestionKinds: { Lomba: string; Peserta: string };
  };
  lists: {
    noMatchTitle: string;
    noMatchDescription: (searchedFor: string) => string;
    clearFilters: string;
    queueClearTitle: string;
    queueClearDescription: string;
    barredHeading: string;
    barredIntro: string;
    organizerReason: (reason: string) => string;
    published: string;
    notPublished: string;
    closeGroupName: (competitionTitle: string) => string;
    openGroupName: (competitionTitle: string) => string;
    proofStatuses: (typeof PROOF_CHECK_WORDS)["id"]["statuses"];
    alreadyVerified: string;
    attempt: (attemptNumber: number) => string;
    sentByLabel: string;
    sentAtLabel: string;
    deadlineLabel: string;
  };
  voiding: {
    button: string;
    title: string;
    pendingWarning: string;
    pendingPlaceholder: string;
    barredWarning: string;
    barredPlaceholder: string;
    reasonLabel: string;
    goBack: string;
    voided: string;
    refusals: Record<VoidRefusalCode, string>;
    fallback: string;
    connectionFailed: string;
  };
};

export const PAYMENT_HOLD_WORDS: WordsByLanguage<PaymentHoldWords> = {
  id: {
    page: {
      title: "Pembayaran tertahan",
      metadataDescription:
        "Batalkan bukti transfer yang menahan lomba atau menghalangi pengiriman ulang.",
      proofCount: PAYMENT_DISPUTE_WORDS.id.proofCount,
      barredCount: (count) => `${count} peserta terhalang`,
      matchLine: (competitionCount, participantCount, searchedFor) =>
        `${competitionCount} lomba tertahan dan ${participantCount} peserta terhalang untuk “${searchedFor}”`,
      showAll: "Tampilkan semua",
      blockedPagingName: "Halaman lomba tertahan",
      barredPagingName: "Halaman peserta terhalang",
    },
    search: {
      label: "Cari pembayaran tertahan",
      placeholder: "Lomba, institusi, atau nama peserta",
      suggestionKinds: { Lomba: "Lomba", Peserta: "Peserta" },
    },
    lists: {
      noMatchTitle: "Tidak ada lomba tertahan yang cocok",
      noMatchDescription: (searchedFor) => `Tidak ada pembayaran tertahan untuk “${searchedFor}”.`,
      clearFilters: PROOF_CHECK_WORDS.id.clearFilters,
      queueClearTitle: "Tidak ada pembayaran yang tertahan",
      queueClearDescription: "Pembayaran yang perlu ditinjau akan muncul di sini.",
      barredHeading: "Peserta yang tidak dapat mengirim ulang",
      barredIntro:
        "Penyelenggara menolak bukti transfer ini dan melarang pengiriman ulang. Hanya tim Lombakita yang dapat membuka kembali kesempatan itu sebelum batas waktu terlewat.",
      organizerReason: (reason) => `Alasan penyelenggara: ${reason}`,
      published: "Terbit",
      notPublished: "Tidak terbit",
      closeGroupName: (competitionTitle) => `Tutup ${competitionTitle}`,
      openGroupName: (competitionTitle) => `Buka ${competitionTitle}`,
      proofStatuses: PROOF_CHECK_WORDS.id.statuses,
      alreadyVerified:
        "Sudah diverifikasi penyelenggara. Pembatalan bukti tidak berlaku lagi. Koreksi pembayaran yang sudah diverifikasi ditangani terpisah.",
      attempt: PAYMENT_DISPUTE_WORDS.id.detail.attempt,
      sentByLabel: PROOF_CHECK_WORDS.id.sentByLabel,
      sentAtLabel: PROOF_CHECK_WORDS.id.sentAtLabel,
      deadlineLabel: PROOF_CHECK_WORDS.id.deadlineLabel,
    },
    voiding: {
      button: "Batalkan bukti transfer",
      title: "Batalkan bukti transfer?",
      pendingWarning:
        "Bukti transfer ini akan dibatalkan tanpa keputusan apa pun mengenai dananya. Selama pendaftarannya masih aktif, peserta mendapat waktu 24 jam untuk mengirim bukti baru dengan biaya yang sama, paling lambat sampai acara dimulai. Selama lomba dibekukan, bukti tidak dapat dikirim dan batas waktu pembayaran tidak berjalan. Jika tidak ada bukti baru yang dikirim sampai batas waktu pembayaran, pendaftaran dibatalkan otomatis dalam waktu sekitar satu jam, meskipun peserta sudah membayar. Jika acara sudah dimulai, peserta tidak punya waktu lagi untuk mengirim bukti baru. Tidak ada catatan keuangan yang ditulis. Bukti ini tidak lagi menghalangi penyelenggara menarik lomba.",
      pendingPlaceholder:
        "Contoh: bukti transfer milik peserta lain, diunggah ke pendaftaran yang keliru.",
      barredWarning:
        "Penyelenggara menolak bukti ini dan melarang pengiriman ulang, sehingga peserta tidak dapat berbuat apa pun. Jika bukti ini dibatalkan dan pendaftarannya masih aktif, peserta mendapat waktu 24 jam untuk mengirim bukti baru dengan biaya yang sama, paling lambat sampai acara dimulai. Selama lomba dibekukan, bukti tidak dapat dikirim dan batas waktu pembayaran tidak berjalan. Jika tidak ada bukti baru yang dikirim sampai batas waktu pembayaran, pendaftaran dibatalkan otomatis dalam waktu sekitar satu jam, meskipun peserta sudah membayar. Jika acara sudah dimulai, peserta tidak punya waktu lagi untuk mengirim bukti baru. Tidak ada catatan keuangan yang ditulis dan tidak ada keputusan atas dananya.",
      barredPlaceholder: "Contoh: peserta menghubungi dukungan dengan bukti transfer yang sah.",
      reasonLabel: PROOF_CHECK_WORDS.id.reasonLabel,
      goBack: "Batal",
      voided: "Bukti transfer dibatalkan.",
      refusals: {
        ops_reason_required: "Alasan wajib diisi.",
        manual_proof_not_voidable:
          "Bukti transfer ini tidak dapat dibatalkan lagi. Muat ulang halaman untuk melihat status terbaru.",
        payment_proof_own_place:
          "Anda tidak dapat membatalkan bukti transfer untuk pendaftaran Anda sendiri. Minta staf Lombakita lain untuk melakukannya.",
        operator_actor_is_target:
          "Anda tidak dapat menangani pembayaran yang Anda lakukan sendiri.",
        operator_actor_conflicted:
          STAFF_INSTITUTION_WORDS.id.list.rename.refusals.operator_actor_conflicted,
        operator_actor_not_found: REPOST_REFUSAL_WORDS.id.refusals.operator_actor_not_found,
        operator_actor_not_platform_ops:
          REPOST_REFUSAL_WORDS.id.refusals.operator_actor_not_platform_ops,
        operator_actor_suspended: REPOST_REFUSAL_WORDS.id.refusals.operator_actor_suspended,
      },
      fallback: "Bukti transfer gagal dibatalkan. Coba lagi.",
      connectionFailed: "Tindakan gagal disimpan karena gangguan koneksi.",
    },
  },
  en: {
    page: {
      title: "Payments on hold",
      metadataDescription:
        "Void the proofs of transfer that hold a competition or stop a participant from sending again.",
      proofCount: PAYMENT_DISPUTE_WORDS.en.proofCount,
      barredCount: (count) =>
        count === 1 ? "1 blocked participant" : `${count} blocked participants`,
      matchLine: (competitionCount, participantCount, searchedFor) => {
        const competitions =
          competitionCount === 1
            ? "1 competition on hold"
            : `${competitionCount} competitions on hold`;
        const participants =
          participantCount === 1
            ? "1 blocked participant"
            : `${participantCount} blocked participants`;
        return `${competitions} and ${participants} for “${searchedFor}”`;
      },
      showAll: "Show all",
      blockedPagingName: "Pages of competitions on hold",
      barredPagingName: "Pages of blocked participants",
    },
    search: {
      label: "Search payments on hold",
      placeholder: "Competition, institution or participant name",
      suggestionKinds: { Lomba: "Competition", Peserta: "Participant" },
    },
    lists: {
      noMatchTitle: "No matching competitions on hold",
      noMatchDescription: (searchedFor) => `No competitions on hold for “${searchedFor}”.`,
      clearFilters: PROOF_CHECK_WORDS.en.clearFilters,
      queueClearTitle: "No competitions on hold",
      queueClearDescription: "Payments that need a review appear here.",
      barredHeading: "Participants who cannot send again",
      barredIntro:
        "The organizer rejected these proofs of transfer and does not allow a new one. Only Lombakita staff can reopen that chance, as long as the registration has not been canceled.",
      organizerReason: (reason) => `Organizer's reason: ${reason}`,
      published: "Published",
      notPublished: "Not published",
      closeGroupName: (competitionTitle) => `Hide the proofs of ${competitionTitle}`,
      openGroupName: (competitionTitle) => `Show the proofs of ${competitionTitle}`,
      proofStatuses: PROOF_CHECK_WORDS.en.statuses,
      alreadyVerified:
        "Already verified by the organizer. This proof can no longer be voided. A correction of a verified payment is handled separately.",
      attempt: PAYMENT_DISPUTE_WORDS.en.detail.attempt,
      sentByLabel: PROOF_CHECK_WORDS.en.sentByLabel,
      sentAtLabel: PROOF_CHECK_WORDS.en.sentAtLabel,
      deadlineLabel: PROOF_CHECK_WORDS.en.deadlineLabel,
    },
    voiding: {
      button: "Void the proof of transfer",
      title: "Void the proof of transfer?",
      pendingWarning:
        "This proof of transfer is voided without any decision about the money. As long as the registration is still active, the participant has 24 hours to send a new proof at the same fee, and no later than the start of the event. While the competition is frozen, no proof can be sent and the payment deadline does not run. If no new proof has been sent by the payment deadline, the registration is canceled automatically within about an hour, even if the participant has paid. If the event has already started, the participant has no time left to send a new proof. No financial record is written. This proof no longer keeps the organizer from unpublishing the competition.",
      pendingPlaceholder:
        "Example: the proof of transfer belongs to another participant and was uploaded to the wrong registration.",
      barredWarning:
        "The organizer rejected this proof and does not allow a new one, so the participant cannot do anything. Once this proof is voided, the participant has 24 hours to send a new one at the same fee, and no later than the start of the event, as long as the registration is still active. While the competition is frozen, no proof can be sent and the payment deadline does not run. If no new proof has been sent by the payment deadline, the registration is canceled automatically within about an hour, even if the participant has paid. If the event has already started, the participant has no time left to send a new proof. No financial record is written and no decision is made about the money.",
      barredPlaceholder:
        "Example: the participant contacted support with a valid proof of transfer.",
      reasonLabel: PROOF_CHECK_WORDS.en.reasonLabel,
      goBack: "Go back",
      voided: "Proof of transfer voided.",
      refusals: {
        ops_reason_required: "A reason is required.",
        manual_proof_not_voidable:
          "This proof of transfer can no longer be voided. Reload the page to see the latest status.",
        payment_proof_own_place:
          "You cannot void this proof of transfer because you are part of this registration or sent a proof for it. Ask another Lombakita staff member to do it.",
        operator_actor_is_target: "You cannot handle a payment that you made yourself.",
        operator_actor_conflicted:
          STAFF_INSTITUTION_WORDS.en.list.rename.refusals.operator_actor_conflicted,
        operator_actor_not_found: REPOST_REFUSAL_WORDS.en.refusals.operator_actor_not_found,
        operator_actor_not_platform_ops:
          REPOST_REFUSAL_WORDS.en.refusals.operator_actor_not_platform_ops,
        operator_actor_suspended: REPOST_REFUSAL_WORDS.en.refusals.operator_actor_suspended,
      },
      fallback: "Could not void the proof of transfer. Try again.",
      connectionFailed: "Could not save the action because of a connection problem.",
    },
  },
};
