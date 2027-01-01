import type { WordsByLanguage } from "../words";
import type { InstagramWorkerBannerCause } from "@/server/instagram-worker/instagram-worker-banner";
import type { StaffRepostOrigin } from "@/server/reposts/repost-staff-list-query";
import { COMPETITION_LIST_WORDS } from "./competition-list-words";
import { REPOST_LIST_WORDS } from "./repost-list-words";
import { STAFF_FRAME_WORDS } from "./staff-frame-words";

type StaffRepostListWords = {
  title: string;
  description: string;
  takedownRequestsPill: string;
  pendingClaimsPill: string;
  newRepost: string;
  // A name of a queue or a view, followed by how many it holds.
  withCount: (label: string, count: number) => string;
  filterName: string;
  views: { all: string; awaitingReview: string; incomplete: string };
  tableNames: { all: string; awaitingReview: string; incomplete: string };
  columns: {
    title: string;
    missing: string;
    status: string;
    close: string;
    updated: string;
  };
  untitled: string;
  search: { label: string; placeholder: string; button: string };
  statusFilter: { name: string; all: string };
  originFilter: {
    name: string;
    all: string;
    origins: Record<StaffRepostOrigin, string>;
  };
  // What a list shows when the search or a filter leaves no row.
  noMatch: {
    title: string;
    wholeListDescription: string;
    viewDescription: string;
    clearAction: string;
  };
  pagingName: string;
  matchCount: (count: number) => string;
  banner: (since: string, cause: string) => string;
  bannerCauses: Record<Exclude<InstagramWorkerBannerCause, "stale_run">, string> & {
    stale_run: (hours: number) => string;
  };
  empty: {
    awaitingReview: { title: string; description: string };
    incomplete: { title: string; description: string };
    all: { title: string; description: string };
  };
  // The facts of a repost that was taken down, on its page.
  takenDown: {
    basis: string;
    reason: string;
    date: string;
    actor: string;
    notRecorded: string;
    noStoredReason: string;
  };
};

export const STAFF_REPOST_LIST_WORDS: WordsByLanguage<StaffRepostListWords> = {
  id: {
    title: STAFF_FRAME_WORDS.id.overview.reposts.name,
    description: "Lomba dari postingan di platform lain yang Anda tayangkan atas nama Info Lomba.",
    takedownRequestsPill: STAFF_FRAME_WORDS.id.queue.tabs.takedowns.requests,
    pendingClaimsPill: "Klaim menunggu",
    newRepost: REPOST_LIST_WORDS.id.list.newRepost,
    withCount: (label, count) => `${label} (${count})`,
    filterName: "Saring repost",
    views: { all: "Semua", awaitingReview: "Perlu ditinjau", incomplete: "Kurang lengkap" },
    tableNames: {
      all: STAFF_FRAME_WORDS.id.overview.reposts.name,
      awaitingReview: "Repost perlu ditinjau",
      incomplete: "Repost kurang lengkap",
    },
    columns: {
      title: REPOST_LIST_WORDS.id.list.titleColumn,
      missing: "Bacaan kurang",
      status: REPOST_LIST_WORDS.id.list.statusColumn,
      close: REPOST_LIST_WORDS.id.list.closeColumn,
      updated: REPOST_LIST_WORDS.id.list.updatedColumn,
    },
    untitled: REPOST_LIST_WORDS.id.list.untitled,
    search: {
      label: "Cari repost",
      placeholder: "Cari judul, cabang atau penyelenggara…",
      button: "Cari",
    },
    statusFilter: { name: "Status", all: "Semua status" },
    originFilter: {
      name: "Asal",
      all: "Semua asal",
      origins: {
        instagram: REPOST_LIST_WORDS.id.workerReview.fromInstagram,
        staff: "Diisi staf",
      },
    },
    noMatch: {
      title: "Tidak ada repost yang cocok",
      wholeListDescription: "Coba kata lain atau pilih filter lain.",
      viewDescription: "Coba kata lain.",
      clearAction: COMPETITION_LIST_WORDS.id.clearFiltersAction,
    },
    pagingName: "Halaman repost",
    matchCount: (count) => `${count} repost cocok`,
    banner: (since, cause) =>
      `Pembaca Instagram berhenti sejak ${since} WIB: ${cause}. Draf baru tidak masuk sampai ini selesai.`,
    bannerCauses: {
      token_refused: "token Instagram ditolak",
      key_refused: "kunci Isian AI ditolak",
      empty_runs: "3 putaran tanpa postingan baru",
      config_missing: "pengaturan di Railway belum lengkap",
      stale_run: (hours) => `tidak ada putaran baru lebih dari ${hours} jam`,
      readings_failed: "Isian AI menolak permintaan baca",
    },
    empty: {
      awaitingReview: {
        title: "Tidak ada draf yang perlu ditinjau",
        description:
          "Draf dari pembaca Instagram yang bacaannya cukup untuk tayang muncul di sini sampai Anda menayangkan atau menghapusnya.",
      },
      incomplete: {
        title: "Tidak ada draf yang kurang lengkap",
        description:
          "Draf dari pembaca Instagram yang bacaannya belum cukup untuk tayang muncul di sini, dengan bagian yang kurang.",
      },
      all: {
        title: "Belum ada repost",
        description: REPOST_LIST_WORDS.id.list.emptyDescription,
      },
    },
    takenDown: {
      basis: "Dasar",
      reason: "Alasan",
      date: "Tanggal",
      actor: "Oleh",
      notRecorded: "Tidak tercatat",
      noStoredReason: "Tidak ada alasan yang tersimpan.",
    },
  },
  en: {
    title: STAFF_FRAME_WORDS.en.overview.reposts.name,
    description:
      "Competitions from posts on other platforms that you publish under the name Info Lomba.",
    takedownRequestsPill: STAFF_FRAME_WORDS.en.queue.tabs.takedowns.requests,
    pendingClaimsPill: "Pending claims",
    newRepost: REPOST_LIST_WORDS.en.list.newRepost,
    withCount: (label, count) => `${label} (${count})`,
    filterName: "Filter reposts",
    views: { all: "All", awaitingReview: "Needs review", incomplete: "Incomplete" },
    tableNames: {
      all: STAFF_FRAME_WORDS.en.overview.reposts.name,
      awaitingReview: "Reposts that need review",
      incomplete: "Incomplete reposts",
    },
    columns: {
      title: REPOST_LIST_WORDS.en.list.titleColumn,
      missing: "Missing from the reading",
      status: REPOST_LIST_WORDS.en.list.statusColumn,
      close: REPOST_LIST_WORDS.en.list.closeColumn,
      updated: REPOST_LIST_WORDS.en.list.updatedColumn,
    },
    untitled: REPOST_LIST_WORDS.en.list.untitled,
    search: {
      label: "Search reposts",
      placeholder: "Search title, branch or organizer…",
      button: "Search",
    },
    statusFilter: { name: "Status", all: "All statuses" },
    originFilter: {
      name: "Origin",
      all: "All origins",
      origins: {
        instagram: REPOST_LIST_WORDS.en.workerReview.fromInstagram,
        staff: "Typed by staff",
      },
    },
    noMatch: {
      title: "No matching reposts",
      wholeListDescription: "Try another word or choose another filter.",
      viewDescription: "Try another word.",
      clearAction: COMPETITION_LIST_WORDS.en.clearFiltersAction,
    },
    pagingName: "Repost pages",
    matchCount: (count) => (count === 1 ? "1 repost matches" : `${count} reposts match`),
    banner: (since, cause) =>
      `The Instagram reader has been stopped since ${since} WIB: ${cause}. New drafts do not come in until this is resolved.`,
    bannerCauses: {
      token_refused: "the Instagram token was refused",
      key_refused: "the AI Fill key was refused",
      empty_runs: "3 runs without a new post",
      config_missing: "the settings in Railway are not complete",
      stale_run: (hours) =>
        hours === 1 ? "no new run for more than 1 hour" : `no new run for more than ${hours} hours`,
      readings_failed: "AI Fill refused the reading requests",
    },
    empty: {
      awaitingReview: {
        title: "No drafts need review",
        description:
          "Drafts from the Instagram reader that have enough details to go live appear here until you publish or delete them.",
      },
      incomplete: {
        title: "No drafts are incomplete",
        description:
          "Drafts from the Instagram reader whose reading is not yet enough to go live appear here, with the parts that are missing.",
      },
      all: {
        title: "No reposts yet",
        description: REPOST_LIST_WORDS.en.list.emptyDescription,
      },
    },
    takenDown: {
      basis: "Basis",
      reason: "Reason",
      date: "Date",
      actor: "By",
      notRecorded: "Not recorded",
      noStoredReason: "No reason is stored.",
    },
  },
};
