import type { WordsByLanguage } from "../words";

type CompetitionTimelineWords = {
  heading: string;
  // The names of the fixed dates, which the side card also uses for the same date.
  nodes: {
    registrationStart: string;
    registrationClose: string;
    eventStart: string;
    eventEnd: string;
    results: string;
    awarding: string;
  };
  nearestCabangClose: string;
  submissionDeadline: string;
  todayMarker: string;
  timeLead: string;
  dateNotStated: string;
  canceled: string;
  expectedResults: string;
  today: string;
  tomorrow: string;
  daysLeft: (days: number) => string;
  notScheduled: string;
  notAnnounced: string;
};

export const COMPETITION_TIMELINE_WORDS: WordsByLanguage<CompetitionTimelineWords> = {
  id: {
    heading: "Linimasa",
    nodes: {
      registrationStart: "Pendaftaran dibuka",
      registrationClose: "Batas pendaftaran",
      eventStart: "Mulai lomba",
      eventEnd: "Akhir lomba",
      results: "Pengumuman hasil",
      awarding: "Penganugerahan",
    },
    nearestCabangClose: "Cabang terdekat ditutup",
    submissionDeadline: "Batas karya",
    todayMarker: "Hari ini",
    timeLead: "pukul",
    dateNotStated: "Tidak disebut",
    canceled: "Dibatalkan",
    expectedResults: "Perkiraan hasil",
    today: "Hari ini",
    tomorrow: "Besok",
    daysLeft: (days) => `${days} hari lagi`,
    notScheduled: "Belum dijadwalkan",
    notAnnounced: "Belum diumumkan",
  },
  en: {
    heading: "Timeline",
    nodes: {
      registrationStart: "Registration opens",
      registrationClose: "Registration deadline",
      eventStart: "Competition starts",
      eventEnd: "Competition ends",
      results: "Results announcement",
      awarding: "Awards ceremony",
    },
    nearestCabangClose: "Nearest branch closes",
    submissionDeadline: "Submission deadline",
    todayMarker: "Today",
    timeLead: "at",
    dateNotStated: "Not stated",
    canceled: "Canceled",
    expectedResults: "Expected results",
    today: "Today",
    tomorrow: "Tomorrow",
    daysLeft: (days) => `${days} days left`,
    notScheduled: "Not scheduled yet",
    notAnnounced: "Not announced yet",
  },
};
