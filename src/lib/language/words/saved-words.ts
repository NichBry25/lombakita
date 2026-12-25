import type { WordsByLanguage } from "../words";

type SavedWords = {
  list: {
    emptyTitle: string;
    emptyDescription: string;
    noMatchTitle: string;
    noMatchDescription: string;
    pagingName: string;
    searchName: string;
    searchPlaceholder: string;
    competitionKind: string;
    organizerKind: string;
    statusName: string;
    allStatuses: string;
    matchCount: (count: number) => string;
    showAllButton: string;
  };
  card: {
    // The word before a close date still ahead, then the word before one that has passed.
    closesLead: string;
    closedLead: string;
    unavailable: string;
  };
};

export const SAVED_WORDS: WordsByLanguage<SavedWords> = {
  id: {
    list: {
      emptyTitle: "Belum ada lomba tersimpan",
      emptyDescription: "Gunakan tombol simpan di halaman detail lomba untuk mengisi daftar ini.",
      noMatchTitle: "Tidak ada lomba yang cocok",
      noMatchDescription: "Coba kata kunci lain atau pilih status lain.",
      pagingName: "Halaman lomba tersimpan",
      searchName: "Cari",
      searchPlaceholder: "Judul lomba atau penyelenggara",
      competitionKind: "Lomba",
      organizerKind: "Penyelenggara",
      statusName: "Status",
      allStatuses: "Semua",
      matchCount: (count) => `${count} lomba cocok`,
      showAllButton: "Tampilkan semua",
    },
    card: {
      closesLead: "Tutup",
      closedLead: "Tutup",
      unavailable: "Tidak tersedia",
    },
  },
  en: {
    list: {
      emptyTitle: "No saved competitions yet",
      emptyDescription: "Use the save button on a competition page to fill this list.",
      noMatchTitle: "No competitions match",
      noMatchDescription: "Try another keyword or choose another status.",
      pagingName: "Saved competition pages",
      searchName: "Search",
      searchPlaceholder: "Competition title or organizer",
      competitionKind: "Competition",
      organizerKind: "Organizer",
      statusName: "Status",
      allStatuses: "All",
      matchCount: (count) =>
        count === 1 ? `${count} competition matches` : `${count} competitions match`,
      showAllButton: "Show all",
    },
    card: {
      closesLead: "Closes",
      closedLead: "Closed",
      unavailable: "Not available",
    },
  },
};
