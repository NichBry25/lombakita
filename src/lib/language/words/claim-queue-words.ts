import type { ClaimQueueItem } from "@/components/admin/repost-claim-queue";
import type { WordsByLanguage } from "../words";
import { COMPETITION_FIELD_WORDS } from "./competition-field-words";
import { HOST_CHECK_QUEUE_WORDS } from "./host-check-queue-words";
import { ORGANIZATION_EMAIL_WORDS } from "./organization-email-words";
import { REPOST_CLAIM_WORDS } from "./repost-claim-words";
import { STAFF_FRAME_WORDS } from "./staff-frame-words";
import { STAFF_INSTITUTION_WORDS } from "./staff-institution-words";
import { TAKEDOWN_QUEUE_WORDS } from "./takedown-queue-words";

type ClaimRefusalCode =
  | "repost_invalid_value"
  | "repost_publish_incomplete"
  | "repost_claim_not_open"
  | "repost_claim_not_disputed"
  | "repost_claim_target_invalid"
  | "repost_claim_restore_first"
  | "repost_claim_takedown_final"
  | "host_trust_removed"
  | "repost_claim_document_not_found"
  | "repost_storage_unavailable";

type ClaimQueueWords = {
  loadFailed: string;
  loadConnectionFailed: string;
  failedTitle: string;
  failedDescription: string;
  reloadButton: string;
  emptyTitle: string;
  loadingName: string;
  pagingName: string;
  pendingHeading: string;
  disputedHeading: string;
  noPending: string;
  noDisputed: string;
  overturnNotice: string;
  methods: Record<ClaimQueueItem["method"], string>;
  proofLabels: Record<Exclude<ClaimQueueItem["method"], "staff_check">, string>;
  // Stands for proofLabels.organization_email once the domain no longer matches the website.
  domainAtClaimLabel: string;
  badges: { disputed: string; pending: string };
  facts: {
    claimant: string;
    method: string;
    action: string;
    sentAt: string;
    source: string;
    originalPost: string;
    organizerWebsite: string;
    changedAfterLive: string;
    firstClaim: string;
  };
  takeDownNow: string;
  moveToGone: string;
  // A link to the institution follows it, so it ends in a space.
  moveToLead: string;
  noName: string;
  movedTheRepost: string;
  tookDownTheRepost: string;
  documents: {
    onlyName: string;
    numberedName: (number: number) => string;
    onlyText: string;
    numberedText: (number: number) => string;
  };
  keepButton: string;
  overturnButton: string;
  approveButton: string;
  refuseButton: string;
  openRepostLink: string;
  goBackButton: string;
  popupBlocked: string;
  approve: { title: string; sentence: string };
  refuse: { title: string; sentence: string };
  keep: { title: string; sentence: string };
  overturn: { title: string; sentence: string };
  done: {
    approved: string;
    disputed: string;
    refused: string;
    kept: string;
    overturned: string;
  };
  fallbacks: {
    approve: string;
    refuse: string;
    keep: string;
    overturn: string;
    document: string;
  };
  // Laid over the refusals of the takedown queue, which hold the codes of the operator actor.
  refusals: Record<ClaimRefusalCode, string>;
};

export const CLAIM_QUEUE_WORDS: WordsByLanguage<ClaimQueueWords> = {
  id: {
    loadFailed: "Gagal memuat antrean klaim.",
    loadConnectionFailed: HOST_CHECK_QUEUE_WORDS.id.loadConnectionFailed,
    failedTitle: HOST_CHECK_QUEUE_WORDS.id.failedTitle,
    failedDescription: HOST_CHECK_QUEUE_WORDS.id.failedDescription,
    reloadButton: HOST_CHECK_QUEUE_WORDS.id.reloadButton,
    emptyTitle: HOST_CHECK_QUEUE_WORDS.id.emptyTitle,
    loadingName: "Memuat antrean klaim",
    pagingName: "Halaman antrean klaim",
    pendingHeading: STAFF_FRAME_WORDS.id.queue.tabs.claims.pending,
    disputedHeading: STAFF_FRAME_WORDS.id.queue.tabs.claims.disputed,
    noPending: "Tidak ada klaim yang menunggu keputusan.",
    noDisputed: "Tidak ada klaim yang disengketakan.",
    overturnNotice: "Pemegang baru perlu memeriksa setiap isian.",
    methods: {
      organization_email: ORGANIZATION_EMAIL_WORDS.id.fieldLabel,
      instagram_bio: REPOST_CLAIM_WORDS.id.methods.instagram_bio,
      staff_check: "Pemeriksaan staf",
    },
    proofLabels: {
      organization_email: "Domain yang cocok",
      instagram_bio: "Akun Instagram",
    },
    domainAtClaimLabel: "Domain saat klaim dikirim",
    badges: { disputed: "Sengketa", pending: STAFF_INSTITUTION_WORDS.id.list.badges.waiting },
    facts: {
      claimant: "Pemohon",
      method: "Cara bukti",
      action: "Tindakan",
      sentAt: "Dikirim",
      source: "Sumber",
      originalPost: "Tautan postingan sumber",
      organizerWebsite: COMPETITION_FIELD_WORDS.id.repost.organizerWebsiteUrl,
      changedAfterLive: "Diubah setelah tayang",
      firstClaim: "Klaim pertama",
    },
    takeDownNow: "Turunkan sekarang",
    moveToGone: "Pindahkan ke institusi yang sudah tidak ada",
    moveToLead: "Pindahkan ke ",
    noName: "Tanpa nama",
    movedTheRepost: "memindahkan repost",
    tookDownTheRepost: "menurunkan repost",
    documents: {
      onlyName: "Lihat dokumen",
      numberedName: (number) => `Lihat dokumen ${number}`,
      onlyText: "Lihat",
      numberedText: (number) => `Lihat ${number}`,
    },
    keepButton: "Pertahankan klaim pertama",
    overturnButton: "Batalkan klaim pertama",
    approveButton: "Setujui",
    refuseButton: "Tolak",
    openRepostLink: TAKEDOWN_QUEUE_WORDS.id.openRepostLink,
    goBackButton: "Batal",
    popupBlocked: "Browser memblokir tab baru. Izinkan pop-up lalu coba lagi.",
    approve: {
      title: "Setujui klaim ini?",
      sentence:
        "Klaim ini diperiksa ulang lalu disetujui: repost dipindahkan atau diturunkan sesuai pilihan pemohon. Kalau klaim lain sudah disetujui, klaim ini disimpan sebagai sengketa.",
    },
    refuse: { title: "Tolak klaim ini?", sentence: "Klaim ini ditolak. Repost tidak berubah." },
    keep: {
      title: "Pertahankan klaim pertama?",
      sentence: "Klaim pertama tetap berlaku. Klaim kedua ditolak dan repost tidak berubah.",
    },
    overturn: {
      title: "Batalkan klaim pertama?",
      sentence:
        "Klaim pertama dibatalkan. Repost dipindahkan lagi atau diturunkan sesuai klaim kedua, dan semua kontaknya dihapus.",
    },
    done: {
      approved: "Klaim disetujui.",
      disputed: "Repost sudah diklaim, jadi klaim ini disimpan sebagai sengketa.",
      refused: "Klaim ditolak.",
      kept: "Klaim pertama dipertahankan.",
      overturned: "Klaim pertama dibatalkan.",
    },
    fallbacks: {
      approve: "Klaim gagal disetujui. Coba lagi.",
      refuse: "Klaim gagal ditolak. Coba lagi.",
      keep: "Klaim pertama gagal dipertahankan. Coba lagi.",
      overturn: "Klaim pertama gagal dibatalkan. Coba lagi.",
      document: "Dokumen gagal dibuka. Coba lagi.",
    },
    refusals: {
      repost_invalid_value:
        "Isian tidak valid. Periksa catatan dan tautan pendaftaran, yang harus diawali http:// atau https://.",
      repost_publish_incomplete: "Tautan pendaftaran repost yang tayang tidak boleh dikosongkan.",
      repost_claim_not_open: `Klaim ini sudah diputuskan. ${TAKEDOWN_QUEUE_WORDS.id.reloadHint}`,
      repost_claim_not_disputed: `Klaim ini tidak sedang disengketakan. ${TAKEDOWN_QUEUE_WORDS.id.reloadHint}`,
      repost_claim_target_invalid:
        "Pemohon tidak lagi menjalankan institusi tujuan, jadi klaim ini tidak bisa disetujui.",
      repost_claim_restore_first: "Pulihkan repost ini dulu sebelum membatalkan klaim pertama.",
      repost_claim_takedown_final:
        "Repost ini diturunkan atas permintaan. Klaim pertama hanya bisa dipertahankan atau ditolak.",
      host_trust_removed:
        "Kepercayaan penyelenggara pemohon sudah dicabut, jadi klaim ini tidak bisa disetujui.",
      repost_claim_document_not_found: `Dokumen tidak ditemukan. ${TAKEDOWN_QUEUE_WORDS.id.reloadHint}`,
      repost_storage_unavailable: "Penyimpanan dokumen sedang tidak tersedia. Coba lagi nanti.",
    },
  },
  en: {
    loadFailed: "Could not load the claim queue.",
    loadConnectionFailed: HOST_CHECK_QUEUE_WORDS.en.loadConnectionFailed,
    failedTitle: HOST_CHECK_QUEUE_WORDS.en.failedTitle,
    failedDescription: HOST_CHECK_QUEUE_WORDS.en.failedDescription,
    reloadButton: HOST_CHECK_QUEUE_WORDS.en.reloadButton,
    emptyTitle: HOST_CHECK_QUEUE_WORDS.en.emptyTitle,
    loadingName: "Loading the claim queue",
    pagingName: "Claim queue pages",
    pendingHeading: STAFF_FRAME_WORDS.en.queue.tabs.claims.pending,
    disputedHeading: STAFF_FRAME_WORDS.en.queue.tabs.claims.disputed,
    noPending: "No claims are waiting for a decision.",
    noDisputed: "No claims are disputed.",
    overturnNotice: "The new holder needs to check every entry.",
    methods: {
      organization_email: ORGANIZATION_EMAIL_WORDS.en.fieldLabel,
      instagram_bio: REPOST_CLAIM_WORDS.en.methods.instagram_bio,
      staff_check: "Staff check",
    },
    proofLabels: {
      organization_email: "Matching domain",
      instagram_bio: "Instagram account",
    },
    domainAtClaimLabel: "Domain when the claim was sent",
    badges: { disputed: "Disputed", pending: STAFF_INSTITUTION_WORDS.en.list.badges.waiting },
    facts: {
      claimant: "Claimant",
      method: "Type of proof",
      action: "Action",
      sentAt: "Sent",
      source: "Source",
      originalPost: "Source post link",
      organizerWebsite: COMPETITION_FIELD_WORDS.en.repost.organizerWebsiteUrl,
      changedAfterLive: "Changed after going live",
      firstClaim: "First claim",
    },
    takeDownNow: "Take down now",
    moveToGone: "Move to an institution that no longer exists",
    moveToLead: "Move to ",
    noName: "No name",
    movedTheRepost: "moved the repost",
    tookDownTheRepost: "took down the repost",
    documents: {
      onlyName: "View document",
      numberedName: (number) => `View ${number}, claim document`,
      onlyText: "View",
      numberedText: (number) => `View ${number}`,
    },
    keepButton: "Keep the first claim",
    overturnButton: "Cancel the first claim",
    approveButton: "Approve",
    refuseButton: "Reject",
    openRepostLink: TAKEDOWN_QUEUE_WORDS.en.openRepostLink,
    goBackButton: "Go back",
    popupBlocked: "The browser blocked the new tab. Allow pop-ups, then try again.",
    approve: {
      title: "Approve this claim?",
      sentence:
        "This claim is checked again, then approved: the repost is moved or taken down as the claimant chose. If another claim has already been approved, this claim is stored as a dispute.",
    },
    refuse: {
      title: "Reject this claim?",
      sentence: "This claim is rejected. The repost does not change.",
    },
    keep: {
      title: "Keep the first claim?",
      sentence:
        "The first claim stays in effect. The second claim is rejected and the repost does not change.",
    },
    overturn: {
      title: "Cancel the first claim?",
      sentence:
        "The first claim is canceled. The repost is moved again or taken down as the second claim asks, and all of its contacts are deleted.",
    },
    done: {
      approved: "Claim approved.",
      disputed: "The repost has already been claimed, so this claim is stored as a dispute.",
      refused: "Claim rejected.",
      kept: "First claim kept.",
      overturned: "First claim canceled.",
    },
    fallbacks: {
      approve: "Could not approve the claim. Try again.",
      refuse: "Could not reject the claim. Try again.",
      keep: "Could not keep the first claim. Try again.",
      overturn: "Could not cancel the first claim. Try again.",
      document: "Could not open the document. Try again.",
    },
    refusals: {
      repost_invalid_value:
        "The entries are not valid. Check the note and the registration link, which must start with http:// or https://.",
      repost_publish_incomplete: "The registration link of a live repost cannot be left empty.",
      repost_claim_not_open: `This claim has already been decided. ${TAKEDOWN_QUEUE_WORDS.en.reloadHint}`,
      repost_claim_not_disputed: `This claim is not disputed. ${TAKEDOWN_QUEUE_WORDS.en.reloadHint}`,
      repost_claim_target_invalid:
        "This claim cannot be approved, because the claimant no longer runs the destination institution or that institution is suspended.",
      repost_claim_restore_first: "Restore this repost before you cancel the first claim.",
      repost_claim_takedown_final:
        "The takedown of this repost cannot be undone, so the first claim cannot be canceled. You can only keep it.",
      host_trust_removed:
        "The claimant's trusted organizer status has been removed, so this claim cannot be approved.",
      repost_claim_document_not_found: `Document not found. ${TAKEDOWN_QUEUE_WORDS.en.reloadHint}`,
      repost_storage_unavailable: "Document storage is not available right now. Try again later.",
    },
  },
};
