import type {
  TakedownQueueRepost,
  TakedownQueueRequest,
} from "@/components/admin/repost-takedown-queue";
import { TAKEDOWN_KIND_LINES } from "@/lib/reposts/takedown-kind-lines";
import type { WordsByLanguage } from "../words";
import { COMPETITION_FIELD_WORDS } from "./competition-field-words";
import { COMPETITION_REQUEST_WORDS } from "./competition-request-words";
import { COMPETITION_SECTION_WORDS } from "./competition-section-words";
import { HOST_CHECK_QUEUE_WORDS } from "./host-check-queue-words";
import { PROFILE_COLLECTION_WORDS } from "./profile-collection-words";
import { REPOST_FORM_WORDS } from "./repost-form-words";
import { REPOST_REFUSAL_WORDS } from "./repost-refusal-words";
import { REPOST_VALUE_WORDS } from "./repost-value-words";
import { STAFF_FRAME_WORDS } from "./staff-frame-words";

// The refusals of the decision routes in the operator's words. The operator actor's codes are listed
// because src/server/platform-ops/operator-actor.ts loads the database client and the queue is a
// client component.
type TakedownRefusalCode =
  | "repost_not_found"
  | "repost_invalid_value"
  | "repost_request_not_open"
  | "repost_already_taken_down"
  | "repost_contact_changed"
  | "repost_image_not_found"
  | "repost_not_taken_down"
  | "repost_not_restorable"
  | "repost_link_exists"
  | "operator_actor_conflicted"
  | "operator_actor_is_target"
  | "operator_actor_not_found"
  | "operator_actor_not_platform_ops"
  | "operator_actor_suspended";

type TakedownQueueWords = {
  loadFailed: string;
  loadConnectionFailed: string;
  failedTitle: string;
  failedDescription: string;
  reloadButton: string;
  emptyTitle: string;
  loadingName: string;
  pagingName: string;
  requestsHeading: string;
  takenDownHeading: string;
  noRequests: string;
  noTakenDown: string;
  reloadHint: string;
  noteLabel: string;
  noteMissing: string;
  releaseLinksBox: string;
  releaseLinksHelp: string;
  contactChanged: string;
  contactChoiceLabel: string;
  contactChoiceHelp: string;
  contactChoiceMissing: string;
  channels: Record<TakedownQueueRequest["channel"], string>;
  scopes: Record<TakedownQueueRequest["scope"], string>;
  kindLines: Record<TakedownQueueRepost["takenDownKind"], string>;
  content: {
    imageAlt: (number: number) => string;
    removeImage: (number: number) => string;
    shortDescription: string;
    branchDescription: (branchTitle: string) => string;
    unnamedBranch: (number: number) => string;
    prizeName: (number: number) => string;
    prizeText: (number: number) => string;
    removePrize: (number: number) => string;
    prizeNameMissing: string;
    prizeTextMissing: string;
    prizeWithContact: string;
    guidebooksHeading: string;
    guidebookName: (number: number) => string;
    guidebookNameWithLink: string;
    viewFile: string;
    viewFileName: string;
    removeFile: string;
    removeLink: (guidebookName: string) => string;
    uploadedLead: string;
    venue: string;
    priceName: (number: number) => string;
    stagesHeading: string;
    stageName: (number: number) => string;
    stageDays: (firstDay: string, lastDay: string | null) => string;
    removeStage: (number: number) => string;
  };
  requestFacts: {
    requested: string;
    requesterEmail: string;
    reason: string;
    sentAt: string;
    contact: string;
  };
  takenDownFacts: { takenDown: string; date: string; linksReleased: string };
  takeDownButton: string;
  removeContactButton: string;
  dismissButton: string;
  openRepostLink: string;
  restoreButton: string;
  goBackButton: string;
  takeDown: { title: string; sentence: string };
  removeContact: { title: string; sentence: string };
  dismiss: { title: string; sentence: string };
  release: { title: string; sentence: string };
  restore: { title: string; sentence: string };
  done: {
    takenDown: string;
    contactRemoved: string;
    dismissed: string;
    linksReleased: string;
    restored: string;
  };
  fallbacks: {
    takeDown: string;
    removeContact: string;
    dismiss: string;
    releaseLinks: string;
    restore: string;
  };
  refusals: Record<TakedownRefusalCode, string>;
};

const NOTE_MISSING_ID = "Isi catatan, maksimal 1000 karakter.";
const NOTE_MISSING_EN = "Write a note, up to 1,000 characters.";
const RELOAD_HINT_ID = "Muat ulang halaman untuk melihat antrean terbaru.";
const RELOAD_HINT_EN = "Reload the page to see the latest queue.";

export const TAKEDOWN_QUEUE_WORDS: WordsByLanguage<TakedownQueueWords> = {
  id: {
    loadFailed: "Gagal memuat antrean penurunan.",
    loadConnectionFailed: HOST_CHECK_QUEUE_WORDS.id.loadConnectionFailed,
    failedTitle: HOST_CHECK_QUEUE_WORDS.id.failedTitle,
    failedDescription: HOST_CHECK_QUEUE_WORDS.id.failedDescription,
    reloadButton: HOST_CHECK_QUEUE_WORDS.id.reloadButton,
    emptyTitle: HOST_CHECK_QUEUE_WORDS.id.emptyTitle,
    loadingName: "Memuat antrean penurunan",
    pagingName: "Halaman antrean penurunan",
    requestsHeading: STAFF_FRAME_WORDS.id.queue.tabs.takedowns.requests,
    takenDownHeading: STAFF_FRAME_WORDS.id.queue.tabs.takedowns.takenDown,
    noRequests: "Tidak ada permintaan penurunan yang menunggu.",
    noTakenDown: "Belum ada repost yang diturunkan.",
    reloadHint: RELOAD_HINT_ID,
    noteLabel: "Catatan",
    noteMissing: NOTE_MISSING_ID,
    releaseLinksBox: "Bebaskan tautan",
    releaseLinksHelp:
      "Tautan pendaftaran dan postingan sumber bisa dipakai lagi, misalnya oleh penyelenggara yang ingin memposting lomba ini sendiri.",
    contactChanged: "Kontak sudah berubah",
    contactChoiceLabel: COMPETITION_REQUEST_WORDS.id.takedown.contactGroupLabel,
    contactChoiceHelp:
      "Kontak yang diminta sudah berubah sejak permintaan dikirim. Pilih kontak yang harus dihapus.",
    contactChoiceMissing: "Pilih kontak yang dihapus.",
    channels: {
      hosted: "Dikelola di Lombakita",
      staff_repost: "Repost staf",
      manual_repost: "Repost pengunggah",
    },
    scopes: { whole_listing: "Seluruh repost", own_contact_only: "Satu kontak" },
    kindLines: TAKEDOWN_KIND_LINES,
    content: {
      imageAlt: COMPETITION_SECTION_WORDS.id.images.altText,
      removeImage: COMPETITION_SECTION_WORDS.id.images.removeName,
      shortDescription: "Deskripsi singkat",
      branchDescription: (branchTitle) =>
        `${COMPETITION_FIELD_WORDS.id.branch.description}: ${branchTitle}`,
      unnamedBranch: (number) => `Cabang ${number}`,
      prizeName: REPOST_FORM_WORDS.id.branches.prizeName,
      prizeText: REPOST_FORM_WORDS.id.branches.prizeText,
      removePrize: (number) => `Hapus hadiah ${number}`,
      prizeNameMissing: "Isi nama hadiah.",
      prizeTextMissing: "Isi keterangan hadiah.",
      prizeWithContact: "Baris hadiah tidak boleh berisi tautan, nama akun, atau nomor telepon.",
      viewFile: "Lihat",
      guidebooksHeading: REPOST_FORM_WORDS.id.guidebooks.heading,
      guidebookName: (number) => `Nama dokumen lomba ${number}`,
      guidebookNameWithLink: REPOST_VALUE_WORDS.id.fixed.guidebook_name_link,
      viewFileName: REPOST_FORM_WORDS.id.guidebooks.viewName,
      removeFile: REPOST_FORM_WORDS.id.guidebooks.deleteName,
      removeLink: PROFILE_COLLECTION_WORDS.id.socialLink.deleteName,
      uploadedLead: REPOST_FORM_WORDS.id.guidebooks.uploadedLead,
      venue: REPOST_FORM_WORDS.id.branches.venueLabel,
      priceName: (number) => `${COMPETITION_FIELD_WORDS.id.feeWave.name} ${number}`,
      stagesHeading: REPOST_FORM_WORDS.id.stages.heading,
      stageName: (number) => `${REPOST_FORM_WORDS.id.stages.nameLabel} ${number}`,
      stageDays: (firstDay, lastDay) =>
        lastDay === null ? firstDay : `${firstDay} sampai ${lastDay}`,
      removeStage: REPOST_FORM_WORDS.id.stages.removeName,
    },
    requestFacts: {
      requested: "Yang diminta",
      requesterEmail: "Email pemohon",
      reason: "Alasan",
      sentAt: "Dikirim",
      contact: "Kontak",
    },
    takenDownFacts: {
      takenDown: "Diturunkan",
      date: "Tanggal",
      linksReleased: "Tautan dibebaskan",
    },
    takeDownButton: REPOST_FORM_WORDS.id.takedownDialog.confirm,
    removeContactButton: "Hapus kontak",
    dismissButton: "Tolak",
    openRepostLink: "Buka repost",
    restoreButton: "Pulihkan",
    goBackButton: "Batal",
    takeDown: {
      title: REPOST_FORM_WORDS.id.takedownDialog.title,
      sentence:
        "Repost keluar dari daftar, halaman dan pencarian. Semua kontaknya dihapus dan semua permintaan yang masih terbuka untuk repost ini ditutup.",
    },
    removeContact: {
      title: "Hapus kontak ini?",
      sentence:
        "Hanya kontak yang diminta yang dihapus. Gambar, deskripsi, cara/ketentuan mendaftar, dokumen lomba, hadiah, tempat, nama harga, dan jadwal lain bisa dikoreksi di sini dan menjadi tugas staf dari sekarang, pengunggah tidak bisa mengubahnya lagi.",
    },
    dismiss: {
      title: "Tolak permintaan ini?",
      sentence: "Permintaan ini ditutup tanpa mengubah repost.",
    },
    release: {
      title: "Bebaskan tautan repost ini?",
      sentence:
        "Tautan repost ini bisa dipakai lagi oleh repost lain. Tindakan ini tidak mengembalikan repost.",
    },
    restore: {
      title: "Pulihkan repost ini?",
      sentence:
        "Repost tayang lagi di daftar dan pencarian. Kontaknya sudah dihapus dan tidak kembali.",
    },
    done: {
      takenDown: REPOST_FORM_WORDS.id.form.takenDown,
      contactRemoved: "Kontak dihapus.",
      dismissed: "Permintaan ditolak.",
      linksReleased: "Tautan dibebaskan.",
      restored: "Repost dipulihkan.",
    },
    fallbacks: {
      takeDown: "Repost gagal diturunkan. Coba lagi.",
      removeContact: "Kontak gagal dihapus. Coba lagi.",
      dismiss: "Permintaan gagal ditolak. Coba lagi.",
      releaseLinks: "Tautan gagal dibebaskan. Coba lagi.",
      restore: "Repost gagal dipulihkan. Coba lagi.",
    },
    refusals: {
      repost_not_found: `Repost atau permintaan tidak ditemukan. ${RELOAD_HINT_ID}`,
      repost_invalid_value: NOTE_MISSING_ID,
      repost_request_not_open: `Permintaan ini sudah diputuskan. ${RELOAD_HINT_ID}`,
      repost_already_taken_down: `Repost ini sudah diturunkan. ${RELOAD_HINT_ID}`,
      repost_contact_changed: `Kontak sudah berubah. ${RELOAD_HINT_ID}`,
      repost_image_not_found: `Gambar tidak ditemukan. ${RELOAD_HINT_ID}`,
      repost_not_taken_down: `Repost ini belum diturunkan. ${RELOAD_HINT_ID}`,
      repost_not_restorable: "Repost ini tidak bisa dipulihkan.",
      repost_link_exists:
        "Tautan repost ini sudah dipakai repost lain, jadi repost tidak bisa tayang lagi.",
      operator_actor_conflicted:
        "Anda tidak bisa memutuskan repost ini karena Anda terkait dengan institusinya. Panggil staf lain.",
      operator_actor_is_target: "Akun ini tidak bisa memutuskan repost yang diunggahnya sendiri.",
      operator_actor_not_found: REPOST_REFUSAL_WORDS.id.refusals.operator_actor_not_found,
      operator_actor_not_platform_ops:
        REPOST_REFUSAL_WORDS.id.refusals.operator_actor_not_platform_ops,
      operator_actor_suspended: REPOST_REFUSAL_WORDS.id.refusals.operator_actor_suspended,
    },
  },
  en: {
    loadFailed: "Could not load the takedown queue.",
    loadConnectionFailed: HOST_CHECK_QUEUE_WORDS.en.loadConnectionFailed,
    failedTitle: HOST_CHECK_QUEUE_WORDS.en.failedTitle,
    failedDescription: HOST_CHECK_QUEUE_WORDS.en.failedDescription,
    reloadButton: HOST_CHECK_QUEUE_WORDS.en.reloadButton,
    emptyTitle: HOST_CHECK_QUEUE_WORDS.en.emptyTitle,
    loadingName: "Loading the takedown queue",
    pagingName: "Takedown queue pages",
    requestsHeading: STAFF_FRAME_WORDS.en.queue.tabs.takedowns.requests,
    takenDownHeading: STAFF_FRAME_WORDS.en.queue.tabs.takedowns.takenDown,
    noRequests: "No takedown requests are waiting.",
    noTakenDown: "No reposts have been taken down yet.",
    reloadHint: RELOAD_HINT_EN,
    noteLabel: "Note",
    noteMissing: NOTE_MISSING_EN,
    releaseLinksBox: "Release links",
    releaseLinksHelp:
      "The registration link and the source post can be used again, for example by an organizer who wants to post this competition themselves.",
    contactChanged: "The contact has changed",
    contactChoiceLabel: COMPETITION_REQUEST_WORDS.en.takedown.contactGroupLabel,
    contactChoiceHelp:
      "The requested contact has changed since the request was sent. Choose the contact that has to be deleted.",
    contactChoiceMissing: "Choose the contact to delete.",
    channels: {
      hosted: "Managed on Lombakita",
      staff_repost: "Staff repost",
      manual_repost: "Uploader's repost",
    },
    scopes: { whole_listing: "The whole repost", own_contact_only: "One contact" },
    kindLines: {
      organizer_request: "At the request of the organizer",
      staff: "By staff",
      poster: "By the uploader",
    },
    content: {
      imageAlt: COMPETITION_SECTION_WORDS.en.images.altText,
      removeImage: COMPETITION_SECTION_WORDS.en.images.removeName,
      shortDescription: "Short description",
      branchDescription: (branchTitle) =>
        `${COMPETITION_FIELD_WORDS.en.branch.description}: ${branchTitle}`,
      unnamedBranch: (number) => `Branch ${number}`,
      prizeName: REPOST_FORM_WORDS.en.branches.prizeName,
      prizeText: REPOST_FORM_WORDS.en.branches.prizeText,
      removePrize: (number) => `Remove prize ${number}`,
      prizeNameMissing: "Enter the name of the prize.",
      prizeTextMissing: "Enter what the winner gets.",
      prizeWithContact: "A prize row cannot contain a link, an account name or a phone number.",
      viewFile: "View",
      guidebooksHeading: REPOST_FORM_WORDS.en.guidebooks.heading,
      guidebookName: (number) => `Competition document name ${number}`,
      guidebookNameWithLink: REPOST_VALUE_WORDS.en.fixed.guidebook_name_link,
      viewFileName: REPOST_FORM_WORDS.en.guidebooks.viewName,
      removeFile: REPOST_FORM_WORDS.en.guidebooks.deleteName,
      removeLink: PROFILE_COLLECTION_WORDS.en.socialLink.deleteName,
      uploadedLead: REPOST_FORM_WORDS.en.guidebooks.uploadedLead,
      venue: REPOST_FORM_WORDS.en.branches.venueLabel,
      priceName: (number) => `${COMPETITION_FIELD_WORDS.en.feeWave.name} ${number}`,
      stagesHeading: REPOST_FORM_WORDS.en.stages.heading,
      stageName: (number) => `${REPOST_FORM_WORDS.en.stages.nameLabel} ${number}`,
      stageDays: (firstDay, lastDay) => (lastDay === null ? firstDay : `${firstDay} to ${lastDay}`),
      removeStage: REPOST_FORM_WORDS.en.stages.removeName,
    },
    requestFacts: {
      requested: "Requested",
      requesterEmail: "Requester's email",
      reason: "Reason",
      sentAt: "Sent",
      contact: "Contact",
    },
    takenDownFacts: { takenDown: "Taken down", date: "Date", linksReleased: "Links released" },
    takeDownButton: REPOST_FORM_WORDS.en.takedownDialog.confirm,
    removeContactButton: "Delete contact",
    dismissButton: "Reject",
    openRepostLink: "Open repost",
    restoreButton: "Restore",
    goBackButton: "Go back",
    takeDown: {
      title: REPOST_FORM_WORDS.en.takedownDialog.title,
      sentence:
        "The repost leaves the lists, its page and the search. All of its contacts are deleted and all requests that are still open for this repost are closed.",
    },
    removeContact: {
      title: "Delete this contact?",
      sentence:
        "Only the requested contact is deleted. You can correct the images, descriptions, registration steps and terms, competition documents, prizes, venue, price names and other dates here. From now on an uploader who is not staff can no longer change the contacts, images, descriptions, registration steps and terms, competition documents, prizes, venue, price names or other dates.",
    },
    dismiss: {
      title: "Reject this request?",
      sentence: "This request is closed without changing the repost.",
    },
    release: {
      title: "Release the links of this repost?",
      sentence:
        "The links of this repost can be used again by another repost. This does not bring the repost back.",
    },
    restore: {
      title: "Restore this repost?",
      sentence:
        "The repost is live again in the lists and the search. Its contacts have been deleted and do not come back.",
    },
    done: {
      takenDown: REPOST_FORM_WORDS.en.form.takenDown,
      contactRemoved: "Contact deleted.",
      dismissed: "Request rejected.",
      linksReleased: "Links released.",
      restored: "Repost restored.",
    },
    fallbacks: {
      takeDown: REPOST_FORM_WORDS.en.form.takedownFailed,
      removeContact: "Could not delete the contact. Try again.",
      dismiss: "Could not reject the request. Try again.",
      releaseLinks: "Could not release the links. Try again.",
      restore: "Could not restore the repost. Try again.",
    },
    refusals: {
      repost_not_found: `Repost or request not found. ${RELOAD_HINT_EN}`,
      repost_invalid_value: NOTE_MISSING_EN,
      repost_request_not_open: `This request has already been decided. ${RELOAD_HINT_EN}`,
      repost_already_taken_down: `This repost has already been taken down. ${RELOAD_HINT_EN}`,
      repost_contact_changed: `The contact has changed. ${RELOAD_HINT_EN}`,
      repost_image_not_found: `Image not found. ${RELOAD_HINT_EN}`,
      repost_not_taken_down: `This repost has not been taken down. ${RELOAD_HINT_EN}`,
      repost_not_restorable: "This repost cannot be restored.",
      repost_link_exists:
        "A link of this repost is already used by another repost, so the repost cannot go live again.",
      operator_actor_conflicted:
        "You cannot decide on this repost because you are connected to its institution. Ask another staff member.",
      operator_actor_is_target: "You cannot decide on a repost that you uploaded.",
      operator_actor_not_found: REPOST_REFUSAL_WORDS.en.refusals.operator_actor_not_found,
      operator_actor_not_platform_ops:
        REPOST_REFUSAL_WORDS.en.refusals.operator_actor_not_platform_ops,
      operator_actor_suspended: REPOST_REFUSAL_WORDS.en.refusals.operator_actor_suspended,
    },
  },
};
