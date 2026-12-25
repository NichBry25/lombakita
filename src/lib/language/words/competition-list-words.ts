import type { WordsByLanguage } from "../words";

type CompetitionListWords = {
  heading: string;
  addCompetitionButton: string;
  resultCount: (total: number) => string;
  noMatchTitle: string;
  noMatchDescription: string;
  clearFiltersAction: string;
  pagingName: string;
  searchPlaceholder: string;
  searchName: string;
  startSearchButton: string;
  searchButton: string;
  filter: string;
  filterWithCount: (count: number) => string;
  filtersName: string;
  pickedTopicsName: string;
  topic: string;
  topicWithCount: (count: number) => string;
  topicSearchPlaceholder: string;
  topicSearchName: string;
  noTopicFound: string;
  removeTopicName: (topicLabel: string) => string;
  clearAllFiltersButton: string;
  closeButton: string;
  teamSize: string;
  minimumTeamSizeName: string;
  maximumTeamSizeName: string;
  location: string;
  allLocations: string;
  audience: string;
  fee: string;
  minimumFeeName: string;
  maximumFeeName: string;
  status: string;
  statusStillRunning: string;
  statusUpcoming: string;
  statusOpen: string;
  statusClosingSoon: string;
  statusClosed: string;
  statusAll: string;
  sort: string;
  sortButtonName: (sortLabel: string) => string;
  sortNewest: string;
  sortNearestDeadline: string;
  sortFarthestDeadline: string;
  applyButton: string;
  individual: string;
  range: (start: string, end: string) => string;
  orMore: (amount: string) => string;
  free: string;
};

export const COMPETITION_LIST_WORDS: WordsByLanguage<CompetitionListWords> = {
  id: {
    heading: "Lomba",
    addCompetitionButton: "Tambah lomba",
    resultCount: (total) => `${total} lomba ditemukan`,
    noMatchTitle: "Belum ada hasil yang cocok",
    noMatchDescription: "Coba kata kunci yang lebih luas atau kembalikan kategori ke semua lomba.",
    clearFiltersAction: "Bersihkan filter",
    pagingName: "Halaman hasil lomba",
    searchPlaceholder: "Cari judul atau kata kunci…",
    searchName: "Cari lomba",
    startSearchButton: "Mulai mencari",
    searchButton: "Cari",
    filter: "Filter",
    filterWithCount: (count) => `Filter (${count})`,
    filtersName: "Filter lomba",
    pickedTopicsName: "Topik dipilih",
    topic: "Topik",
    topicWithCount: (count) => `Topik (${count})`,
    topicSearchPlaceholder: "Cari topik…",
    topicSearchName: "Cari topik",
    noTopicFound: "Topik tidak ditemukan",
    removeTopicName: (topicLabel) => `Hapus topik ${topicLabel}`,
    clearAllFiltersButton: "Hapus semua filter",
    closeButton: "Tutup",
    teamSize: "Ukuran tim",
    minimumTeamSizeName: "Ukuran tim minimum",
    maximumTeamSizeName: "Ukuran tim maksimum",
    location: "Lokasi",
    allLocations: "Semua lokasi",
    audience: "Untuk",
    fee: "Biaya",
    minimumFeeName: "Biaya minimum",
    maximumFeeName: "Biaya maksimum",
    status: "Status",
    statusStillRunning: "Masih berjalan",
    statusUpcoming: "Akan datang",
    statusOpen: "Dibuka",
    statusClosingSoon: "Segera ditutup",
    statusClosed: "Ditutup",
    statusAll: "Semua termasuk selesai",
    sort: "Urutkan",
    sortButtonName: (sortLabel) => `Urutkan: ${sortLabel}`,
    sortNewest: "Terbaru",
    sortNearestDeadline: "Deadline terdekat",
    sortFarthestDeadline: "Deadline terjauh",
    applyButton: "Terapkan",
    individual: "Individu",
    range: (start, end) => `${start} sampai ${end}`,
    orMore: (amount) => `${amount} atau lebih`,
    free: "Gratis",
  },
  en: {
    heading: "Competitions",
    addCompetitionButton: "Add a competition",
    resultCount: (total) =>
      total === 1 ? `${total} competition found` : `${total} competitions found`,
    noMatchTitle: "No matching results yet",
    noMatchDescription: "Try a broader keyword or set the category back to all competitions.",
    clearFiltersAction: "Clear filters",
    pagingName: "Competition result pages",
    searchPlaceholder: "Search by title or keyword…",
    searchName: "Search competitions",
    startSearchButton: "Start searching",
    searchButton: "Search",
    filter: "Filter",
    filterWithCount: (count) => `Filter (${count})`,
    filtersName: "Competition filters",
    pickedTopicsName: "Selected topics",
    topic: "Topic",
    topicWithCount: (count) => `Topic (${count})`,
    topicSearchPlaceholder: "Search topics…",
    topicSearchName: "Search topics",
    noTopicFound: "No topic found",
    removeTopicName: (topicLabel) => `Remove topic ${topicLabel}`,
    clearAllFiltersButton: "Clear all filters",
    closeButton: "Close",
    teamSize: "Team size",
    minimumTeamSizeName: "Minimum team size",
    maximumTeamSizeName: "Maximum team size",
    location: "Location",
    allLocations: "All locations",
    audience: "For",
    fee: "Fee",
    minimumFeeName: "Minimum fee",
    maximumFeeName: "Maximum fee",
    status: "Status",
    statusStillRunning: "Still running",
    statusUpcoming: "Upcoming",
    statusOpen: "Open",
    statusClosingSoon: "Closing soon",
    statusClosed: "Closed",
    statusAll: "All, including finished",
    sort: "Sort",
    sortButtonName: (sortLabel) => `Sort: ${sortLabel}`,
    sortNewest: "Newest",
    sortNearestDeadline: "Nearest deadline",
    sortFarthestDeadline: "Farthest deadline",
    applyButton: "Apply",
    individual: "Individual",
    range: (start, end) => `${start} to ${end}`,
    orMore: (amount) => `${amount} or more`,
    free: "Free",
  },
};
