import type { WordsByLanguage } from "../words";
import { COMPETITION_EDITOR_WORDS } from "./competition-editor-words";
import { COMPETITION_FIELD_WORDS } from "./competition-field-words";

type TimelineEditorWords = {
  heading: string;
  hint: string;
  // The stage a gap suggests is added under this name.
  suggestedStage: { beforeEvent: string; duringEvent: string };
  registrationClosePoint: string;
  resultsPoint: string;
  newStage: string;
  noDate: string;
  notSet: string;
  notSetLine: string;
  addStageName: string;
  // Spoken after the suggested name, which is the button's visible text.
  addSuggestionSuffix: string;
  todayLead: string;
  dateAndTime: string;
  branchDatesLead: string;
  changeBranchDatesLink: string;
  stageBadge: string;
  deleteStageName: (number: number) => string;
  stageName: string;
  format: string;
  formatPlaceholder: string;
  start: string;
  end: string;
  description: string;
};

export const TIMELINE_EDITOR_WORDS: WordsByLanguage<TimelineEditorWords> = {
  id: {
    heading: COMPETITION_EDITOR_WORDS.id.sections.timeline,
    hint: "Klik titik untuk mengubah detailnya. Tahapan diurutkan menurut tanggal mulai.",
    suggestedStage: { beforeEvent: "Babak penyisihan", duringEvent: "Babak final" },
    registrationClosePoint: "Pendaftaran tutup",
    resultsPoint: COMPETITION_FIELD_WORDS.id.competition.resultAnnouncementAt,
    newStage: "Tahapan baru",
    noDate: "Tanpa tanggal",
    notSet: "Belum diatur",
    notSetLine: "Belum diatur.",
    addStageName: "Tambah tahapan",
    addSuggestionSuffix: ", tambahkan sebagai tahapan",
    todayLead: "Hari ini ·",
    dateAndTime: "Tanggal dan jam",
    branchDatesLead: "Tanggal ini diatur di setiap cabang. ",
    changeBranchDatesLink: "Ubah di Detail dan peserta",
    stageBadge: "Tahapan",
    deleteStageName: (number) => `Hapus tahapan ${number}`,
    stageName: "Nama tahapan",
    format: "Format",
    formatPlaceholder: "Online atau offline",
    start: "Mulai",
    end: "Selesai",
    description: "Deskripsi",
  },
  en: {
    heading: COMPETITION_EDITOR_WORDS.en.sections.timeline,
    hint: "Click a point to change its details. Stages are ordered by start date.",
    suggestedStage: { beforeEvent: "Preliminary round", duringEvent: "Final round" },
    registrationClosePoint: "Registration closes",
    resultsPoint: COMPETITION_FIELD_WORDS.en.competition.resultAnnouncementAt,
    newStage: "New stage",
    noDate: "No date",
    notSet: "Not set",
    notSetLine: "Not set yet.",
    addStageName: "Add stage",
    addSuggestionSuffix: ", add as a stage",
    todayLead: "Today ·",
    dateAndTime: "Date and time",
    branchDatesLead: "This date is set on each branch. ",
    changeBranchDatesLink: "Change it in Details and participants",
    stageBadge: "Stage",
    deleteStageName: (number) => `Delete stage ${number}`,
    stageName: "Stage name",
    format: "Format",
    formatPlaceholder: "Online or offline",
    start: "Start",
    end: "End",
    description: "Description",
  },
};
