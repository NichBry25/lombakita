import {
  DEIDENTIFIED_REPOST_TAKEDOWN_REASON,
  ORGANIZER_TAKEDOWN_REASON,
  POSTER_TAKEDOWN_REASON,
} from "@/lib/reposts/repost-takedown-reasons";
import type { WordsByLanguage } from "../words";
import { COMPETITION_FIELD_WORDS } from "./competition-field-words";
import { REPOST_FORM_WORDS } from "./repost-form-words";

export type RepostListStatusKey = "claimed" | "takenDown" | "draft" | "closed" | "live";

type RepostListWords = {
  list: {
    title: string;
    newRepost: string;
    titleColumn: string;
    statusColumn: string;
    reasonColumn: string;
    closeColumn: string;
    updatedColumn: string;
    untitled: string;
    emptyTitle: string;
    emptyDescription: string;
  };
  statuses: Record<RepostListStatusKey, string>;
  takedownReasons: {
    organizerRequest: string;
    byPoster: string;
    ownerAccountDeleted: string;
  };
  reason: {
    button: string;
    // It begins with the text of the button.
    buttonName: (title: string) => string;
    popUpTitle: string;
    close: string;
  };
  // The notes on a draft that the Instagram reader made.
  workerReview: {
    fromInstagram: string;
    heading: string;
    openSourcePost: string;
    openSourcePostName: string;
    possibleDuplicate: string;
    duplicateGone: string;
    // Each lead ends in a space, because the link to the other listing follows it.
    similarDraftLead: string;
    similarLiveLead: string;
    duplicateLinkName: (title: string) => string;
    noNotes: string;
  };
};

export const REPOST_LIST_WORDS: WordsByLanguage<RepostListWords> = {
  id: {
    list: {
      title: REPOST_FORM_WORDS.id.page.ownListName,
      newRepost: REPOST_FORM_WORDS.id.page.newTitle,
      titleColumn: COMPETITION_FIELD_WORDS.id.repost.title,
      statusColumn: "Status",
      reasonColumn: "Alasan",
      closeColumn: COMPETITION_FIELD_WORDS.id.branch.registrationEnd,
      updatedColumn: "Terakhir diubah",
      untitled: "Tanpa judul",
      emptyTitle: "Belum ada lomba yang Anda tambahkan",
      emptyDescription: `Mulai dari tombol ${REPOST_FORM_WORDS.id.page.newTitle}, isi datanya, lalu tayangkan.`,
    },
    statuses: {
      claimed: "Diklaim",
      takenDown: "Diturunkan",
      draft: "Draf",
      closed: "Ditutup",
      live: "Tayang",
    },
    takedownReasons: {
      organizerRequest: ORGANIZER_TAKEDOWN_REASON,
      byPoster: POSTER_TAKEDOWN_REASON,
      ownerAccountDeleted: DEIDENTIFIED_REPOST_TAKEDOWN_REASON,
    },
    reason: {
      button: "Lihat alasan",
      buttonName: (title) => `Lihat alasan ${title}`,
      popUpTitle: "Alasan repost diturunkan",
      close: "Tutup",
    },
    workerReview: {
      fromInstagram: "Dari Instagram",
      heading: "Catatan pembaca Instagram",
      openSourcePost: "Buka postingan sumber",
      openSourcePostName: "Buka postingan sumber, buka di tab baru",
      possibleDuplicate: "Mungkin duplikat",
      duplicateGone: "Listing yang mirip sudah dihapus.",
      similarDraftLead: "Judulnya mirip dengan draf repost ",
      similarLiveLead: "Judulnya mirip dengan lomba yang tayang ",
      duplicateLinkName: (title) => `${title}, buka di tab baru`,
      noNotes: "Pembaca Instagram tidak meninggalkan catatan untuk draf ini.",
    },
  },
  en: {
    list: {
      title: REPOST_FORM_WORDS.en.page.ownListName,
      newRepost: REPOST_FORM_WORDS.en.page.newTitle,
      titleColumn: COMPETITION_FIELD_WORDS.en.repost.title,
      statusColumn: "Status",
      reasonColumn: "Reason",
      closeColumn: COMPETITION_FIELD_WORDS.en.branch.registrationEnd,
      updatedColumn: "Last changed",
      untitled: "Untitled",
      emptyTitle: "You have not added a competition yet",
      emptyDescription: `Start with the ${REPOST_FORM_WORDS.en.page.newTitle} button, fill in the details, then publish it.`,
    },
    statuses: {
      claimed: "Claimed",
      takenDown: "Taken down",
      draft: "Draft",
      closed: "Closed",
      live: "Live",
    },
    takedownReasons: {
      organizerRequest: "Taken down at the request of the organizer.",
      byPoster: "Taken down by the person who posted it or by a manager of the same institution.",
      ownerAccountDeleted: "The account of the institution's owner was deleted.",
    },
    reason: {
      button: "View reason",
      buttonName: (title) => `View reason for ${title}`,
      popUpTitle: "Why the repost was taken down",
      close: "Close",
    },
    workerReview: {
      fromInstagram: "From Instagram",
      heading: "Notes from the Instagram reader",
      openSourcePost: "Open source post",
      openSourcePostName: "Open source post, opens in a new tab",
      possibleDuplicate: "Possible duplicate",
      duplicateGone: "The similar listing has been deleted.",
      similarDraftLead: "The title is similar to the repost draft ",
      similarLiveLead: "The title is similar to the live competition ",
      duplicateLinkName: (title) => `${title}, opens in a new tab`,
      noNotes: "The Instagram reader left no notes for this draft.",
    },
  },
};
