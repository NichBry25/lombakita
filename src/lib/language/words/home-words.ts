import type { WordsByLanguage } from "../words";

type HomeWords = {
  headingLead: string;
  headingMarked: string;
  ribbonWords: readonly string[];
  addCompetitionHeading: string;
  addCompetitionButton: string;
  featuredHeading: string;
  allCompetitionsName: string;
  allCompetitionsText: string;
  previousCompetitionButton: string;
  nextCompetitionButton: string;
};

export const HOME_WORDS: WordsByLanguage<HomeWords> = {
  id: {
    headingLead: "Cari lomba, cek tenggat, dan daftar dari",
    headingMarked: "satu tempat",
    ribbonWords: ["Temukan", "Daftar", "Berkarya", "Menang"],
    addCompetitionHeading: "Tambahkan lomba yang Anda kelola atau temukan",
    addCompetitionButton: "Tambah lomba",
    featuredHeading: "Lomba unggulan",
    allCompetitionsName: "Lihat semua lomba",
    allCompetitionsText: "Lihat semua",
    previousCompetitionButton: "Lomba sebelumnya",
    nextCompetitionButton: "Lomba berikutnya",
  },
  en: {
    headingLead: "Find competitions, check deadlines, and register in",
    headingMarked: "one place",
    ribbonWords: ["Discover", "Register", "Create", "Win"],
    addCompetitionHeading: "Add a competition you run or have found",
    addCompetitionButton: "Add a competition",
    featuredHeading: "Featured competitions",
    allCompetitionsName: "See all competitions",
    allCompetitionsText: "See all",
    previousCompetitionButton: "Previous competition",
    nextCompetitionButton: "Next competition",
  },
};
