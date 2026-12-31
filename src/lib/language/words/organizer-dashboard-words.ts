import type { CompetitionStatus } from "@/server/db/schema";
import type { WordsByLanguage } from "../words";
import { CANDIDATE_DASHBOARD_WORDS } from "./candidate-dashboard-words";
import { COMPETITION_LABEL_WORDS } from "./competition-label-words";
import { COMPETITION_PAGE_WORDS } from "./competition-page-words";
import { SAVED_WORDS } from "./saved-words";

type OrganizerDashboardWords = {
  greeting: (firstName: string) => string;
  greetingWithoutName: string;
  // The count stands in its own mark, so the sentence is split after it.
  taskCount: (count: number) => string;
  taskCountTail: (count: number) => string;
  nearestLead: string;
  noDeadlineSoon: string;
  tasks: {
    heading: string;
    nothingWaitsTitle: string;
    nothingWaitsDescription: string;
    draftTurnedDown: string;
    resultsDue: string;
    transferProofs: (count: number) => string;
    documents: (count: number) => string;
    otherStaffNeeded: string;
    nameProof: string;
    organizationEmail: string;
    cabangSubject: (competitionTitle: string, cabangTitle: string) => string;
    dueSinceLead: string;
    dueBeforeLead: string;
    openLink: string;
    openName: (linkName: string) => string;
    showFewer: string;
    showMore: (count: number) => string;
  };
  deadlines: {
    heading: string;
    emptyTitle: string;
    emptyDescription: string;
  };
  institutions: {
    heading: string;
    createName: string;
    none: string;
    memberCount: (count: number) => string;
  };
  competitionStatuses: Record<CompetitionStatus, string>;
  canceledStatus: string;
  finishedStatus: string;
  suspendedStatus: string;
  frozenCompetitionsStay: string;
  activities: {
    transferProof: string;
    document: string;
    registration: string;
  };
  table: {
    heading: string;
    statusFilterName: string;
    allFilter: string;
    competitionColumn: string;
    statusColumn: string;
    dateColumn: string;
    participantsColumn: string;
    activityColumn: string;
    openColumn: string;
    manageName: (title: string) => string;
    newMark: string;
    noActiveDeadline: string;
    pagingName: string;
    emptyTitle: string;
    noMatchTitle: string;
    emptyDescription: string;
  };
};

const candidateId = CANDIDATE_DASHBOARD_WORDS.id;
const candidateEn = CANDIDATE_DASHBOARD_WORDS.en;

export const ORGANIZER_DASHBOARD_WORDS: WordsByLanguage<OrganizerDashboardWords> = {
  id: {
    greeting: candidateId.overview.greeting,
    greetingWithoutName: candidateId.overview.greetingWithoutName,
    taskCount: (count) => `${count} hal`,
    taskCountTail: () => " menunggu Anda.",
    nearestLead: "Paling dekat: ",
    noDeadlineSoon: candidateId.overview.noDeadlineSoon,
    tasks: {
      heading: "Perlu tindakan",
      nothingWaitsTitle: "Tidak ada yang menunggu Anda",
      nothingWaitsDescription:
        "Bukti transfer, dokumen peserta dan hasil yang perlu Anda tangani akan muncul di sini.",
      draftTurnedDown: "Draf dikembalikan staf",
      resultsDue: "Hasil belum diterbitkan",
      transferProofs: (count) => `${count} bukti transfer menunggu keputusan`,
      documents: (count) => `${count} dokumen peserta menunggu diperiksa`,
      otherStaffNeeded: "Ada peserta yang perlu diperiksa staf lain",
      nameProof: "Kirim bukti nama institusi",
      organizationEmail: "Konfirmasi email organisasi agar lomba Anda langsung tayang",
      cabangSubject: (competitionTitle, cabangTitle) =>
        `${competitionTitle} · Cabang ${cabangTitle}`,
      dueSinceLead: "sejak ",
      dueBeforeLead: "sebelum ",
      openLink: candidateId.table.openColumn,
      openName: (linkName) => `Buka: ${linkName}`,
      showFewer: "Tampilkan lebih sedikit",
      showMore: (count) => `Tampilkan ${count} lainnya`,
    },
    deadlines: {
      heading: candidateId.timeline.heading,
      emptyTitle: candidateId.overview.noUpcomingTitle,
      emptyDescription: "Terbitkan lomba untuk melihat tenggatnya di sini.",
    },
    institutions: {
      heading: "Institusi Anda",
      createName: "Buat institusi",
      none: "Anda belum tergabung dalam institusi mana pun.",
      memberCount: (count) => `${count} anggota`,
    },
    competitionStatuses: { draft: "Draf", published: "Terbit", archived: "Diarsipkan" },
    canceledStatus: COMPETITION_LABEL_WORDS.id.phase.cancelled,
    finishedStatus: "Selesai",
    suspendedStatus: "Ditangguhkan",
    frozenCompetitionsStay: "Lomba yang dibekukan tetap beku sampai staf membukanya satu per satu.",
    activities: {
      transferProof: "Bukti transfer masuk",
      document: "Dokumen peserta masuk",
      registration: "Pendaftaran masuk",
    },
    table: {
      heading: "Lomba Anda",
      statusFilterName: "Status lomba",
      allFilter: SAVED_WORDS.id.list.allStatuses,
      competitionColumn: candidateId.table.competitionColumn,
      statusColumn: SAVED_WORDS.id.list.statusName,
      dateColumn: "Tanggal",
      participantsColumn: COMPETITION_PAGE_WORDS.id.participants,
      activityColumn: candidateId.table.activityColumn,
      openColumn: candidateId.table.openColumn,
      manageName: (title) => `Kelola ${title}`,
      newMark: candidateId.table.newMark,
      noActiveDeadline: candidateId.days.noActiveDeadline,
      pagingName: "Halaman lomba",
      emptyTitle: "Belum ada lomba",
      noMatchTitle: "Tidak ada lomba dengan status ini",
      emptyDescription: "Lomba yang dibuat di institusi Anda akan muncul di sini.",
    },
  },
  en: {
    greeting: candidateEn.overview.greeting,
    greetingWithoutName: candidateEn.overview.greetingWithoutName,
    taskCount: (count) => (count === 1 ? "1 thing" : `${count} things`),
    taskCountTail: (count) => (count === 1 ? " is waiting for you." : " are waiting for you."),
    nearestLead: "Coming up: ",
    noDeadlineSoon: candidateEn.overview.noDeadlineSoon,
    tasks: {
      heading: "Needs action",
      nothingWaitsTitle: "Nothing is waiting for you",
      nothingWaitsDescription:
        "Proofs of transfer, participant documents and results that need your action will appear here.",
      draftTurnedDown: "Draft returned by staff",
      resultsDue: "Result not published yet",
      transferProofs: (count) =>
        count === 1
          ? "1 proof of transfer waiting for a decision"
          : `${count} proofs of transfer waiting for a decision`,
      documents: (count) =>
        count === 1
          ? "1 participant document waiting to be checked"
          : `${count} participant documents waiting to be checked`,
      otherStaffNeeded: "Participants need a review by another owner or staff member",
      nameProof: "Send the name proof of the institution",
      organizationEmail: "Confirm your organization email so your competitions go live right away",
      cabangSubject: (competitionTitle, cabangTitle) =>
        `${competitionTitle} · Branch ${cabangTitle}`,
      dueSinceLead: "since ",
      dueBeforeLead: "before ",
      openLink: candidateEn.table.openColumn,
      openName: (linkName) => `Open: ${linkName}`,
      showFewer: "Show fewer",
      showMore: (count) => `Show ${count} more`,
    },
    deadlines: {
      heading: candidateEn.timeline.heading,
      emptyTitle: candidateEn.overview.noUpcomingTitle,
      emptyDescription: "Publish a competition to see its deadlines here.",
    },
    institutions: {
      heading: "Your institutions",
      createName: "Create institution",
      none: "You have not joined any institution yet.",
      memberCount: (count) => (count === 1 ? "1 member" : `${count} members`),
    },
    competitionStatuses: { draft: "Draft", published: "Published", archived: "Archived" },
    canceledStatus: COMPETITION_LABEL_WORDS.en.phase.cancelled,
    finishedStatus: "Finished",
    suspendedStatus: "Suspended",
    frozenCompetitionsStay: "Frozen competitions stay frozen until staff lift each one.",
    activities: {
      transferProof: "Proof of transfer received",
      document: "Participant document received",
      registration: "Registration received",
    },
    table: {
      heading: "Your competitions",
      statusFilterName: "Competition status",
      allFilter: SAVED_WORDS.en.list.allStatuses,
      competitionColumn: candidateEn.table.competitionColumn,
      statusColumn: SAVED_WORDS.en.list.statusName,
      dateColumn: "Date",
      participantsColumn: COMPETITION_PAGE_WORDS.en.participants,
      activityColumn: candidateEn.table.activityColumn,
      openColumn: candidateEn.table.openColumn,
      manageName: (title) => `Manage ${title}`,
      newMark: candidateEn.table.newMark,
      noActiveDeadline: candidateEn.days.noActiveDeadline,
      pagingName: "Competition pages",
      emptyTitle: "No competitions yet",
      noMatchTitle: "No competitions with this status",
      emptyDescription: "Competitions created in your institutions will appear here.",
    },
  },
};
