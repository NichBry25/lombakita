import type { RegistrationLinkedNotificationType } from "@/server/notifications/notification-types";
import type { WordsByLanguage } from "../words";

type CandidateDashboardWords = {
  days: {
    // Sunday first.
    weekdayNames: readonly string[];
    daysLeft: (days: number) => string;
    todayInSentence: string;
    tomorrowInSentence: string;
    // English gives the number of days: "next Monday" reads as the nearer Monday.
    weekdayNextWeek: (weekday: string, days: number) => string;
    noActiveDeadline: string;
  };
  overview: {
    greeting: (firstName: string) => string;
    greetingWithoutName: string;
    personalDetailsLink: string;
    noDeadlineSoon: string;
    deadlinesSoonLead: string;
    deadlineCount: (count: number) => string;
    deadlinesSoonTail: string;
    registrationOfTitleCloses: (title: string) => string;
    eventOfTitleStarts: (title: string) => string;
    noUpcomingTitle: string;
    noUpcomingDescription: string;
    savedHeading: string;
    noSavedTitle: string;
    noSavedDescription: string;
    savedCount: (count: number) => string;
    captain: string;
    member: string;
  };
  timeline: {
    heading: string;
    laneNames: { registration_closes: string; event_starts: string };
    legendName: string;
    dayRowsName: string;
    dayAxisName: string;
    earlierButton: string;
    laterButton: string;
    shownRangeLead: string;
  };
  table: {
    heading: string;
    nextDateNames: { registration_closes: string; event_starts: string; event_ends: string };
    kindNames: { all: string; individual: string; team: string };
    kindFilterName: string;
    competitionColumn: string;
    kindColumn: string;
    nextDateColumn: string;
    activityColumn: string;
    submissionColumn: string;
    openColumn: string;
    canceledBadge: string;
    nextFactLead: string;
    newMark: string;
    sendSubmissionLink: string;
    viewSubmissionLink: string;
    openName: (title: string) => string;
    showCanceledName: (count: number) => string;
    hideCanceledName: (count: number) => string;
    canceledToggle: (count: number) => string;
    pagingName: string;
    historyLinkName: string;
    historyLink: string;
    updateCount: (count: number) => string;
    emptyTitle: string;
    emptyDescription: string;
    noActiveRegistration: string;
  };
  activity: {
    // The notices that point at a registration (DEC-0346, DEC-0358), named as the dashboard row shows them.
    linkedNotices: Record<RegistrationLinkedNotificationType, string>;
    otherNotice: string;
    registrationCanceled: string;
    registrationConfirmed: string;
  };
  results: {
    heading: string;
    dashboardName: string;
    emptyTitle: string;
    emptyDescription: string;
    pagingName: string;
    resultLead: string;
  };
};

export const CANDIDATE_DASHBOARD_WORDS: WordsByLanguage<CandidateDashboardWords> = {
  id: {
    days: {
      weekdayNames: ["Minggu", "Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu"],
      daysLeft: (days) => `H-${days}`,
      todayInSentence: "hari ini",
      tomorrowInSentence: "besok",
      weekdayNextWeek: (weekday) => `${weekday} depan`,
      noActiveDeadline: "Tanpa tenggat aktif",
    },
    overview: {
      greeting: (firstName) => `Halo, ${firstName}.`,
      greetingWithoutName: "Halo.",
      personalDetailsLink: "Data pribadi",
      noDeadlineSoon: "Tidak ada tenggat dalam dua minggu ke depan.",
      deadlinesSoonLead: "Ada ",
      deadlineCount: (count) => `${count} tenggat`,
      deadlinesSoonTail: " dalam dua minggu ke depan. Yang paling dekat:",
      registrationOfTitleCloses: (title) => `pendaftaran ${title} tutup`,
      eventOfTitleStarts: (title) => `acara ${title} dimulai`,
      noUpcomingTitle: "Tidak ada tenggat mendatang",
      noUpcomingDescription: "Daftar lomba untuk melihat tenggatnya di sini.",
      savedHeading: "Tersimpan",
      noSavedTitle: "Belum ada lomba yang disimpan",
      noSavedDescription: "Simpan peluang dari halaman detail untuk membacanya kembali di sini.",
      savedCount: (count) => `${count} lomba`,
      captain: "Kapten",
      member: "Anggota",
    },
    timeline: {
      heading: "Tenggat mendatang",
      laneNames: { registration_closes: "Pendaftaran tutup", event_starts: "Acara dimulai" },
      legendName: "Jenis tenggat",
      dayRowsName: "Tenggat per hari",
      dayAxisName: "Hari",
      earlierButton: "Tanggal sebelumnya",
      laterButton: "Tanggal berikutnya",
      shownRangeLead: "Menampilkan",
    },
    table: {
      heading: "Pendaftaran Anda",
      nextDateNames: {
        registration_closes: "Pendaftaran ditutup",
        event_starts: "Acara dimulai",
        event_ends: "Acara berakhir",
      },
      kindNames: { all: "Semua", individual: "Individu", team: "Tim" },
      kindFilterName: "Jenis pendaftaran",
      competitionColumn: "Lomba",
      kindColumn: "Jenis",
      nextDateColumn: "Berikutnya",
      activityColumn: "Aktivitas terkini",
      submissionColumn: "Karya",
      openColumn: "Buka",
      canceledBadge: "Dibatalkan",
      nextFactLead: "Berikutnya: ",
      newMark: "Baru",
      sendSubmissionLink: "Kirim karya",
      viewSubmissionLink: "Lihat karya",
      openName: (title) => `Buka ${title}`,
      showCanceledName: (count) => `Tampilkan ${count} pendaftaran yang dibatalkan`,
      hideCanceledName: (count) => `Sembunyikan ${count} pendaftaran yang dibatalkan`,
      canceledToggle: (count) => `Dibatalkan (${count})`,
      pagingName: "Halaman pendaftaran",
      historyLinkName: "Lihat riwayat lomba",
      historyLink: "Riwayat",
      updateCount: (count) => `${count} pembaruan`,
      emptyTitle: "Belum ada pendaftaran",
      emptyDescription: "Lomba yang Anda ikuti, sendiri atau bersama tim, akan muncul di sini.",
      noActiveRegistration: "Tidak ada pendaftaran aktif.",
    },
    activity: {
      linkedNotices: {
        result_published: "Hasil dipublikasikan",
        registration_document_requested: "Permintaan dokumen",
        registration_documents_requested: "Permintaan dokumen",
        registration_document_reviewed: "Dokumen ditinjau",
        payment_outcome: "Hasil pembayaran",
        participant_removed: "Dihapus penyelenggara",
        competition_cancelled: "Lomba dibatalkan",
        competition_event_start_moved: "Jadwal acara berubah",
        participant_removal_undone: "Penghapusan dibatalkan",
      },
      otherNotice: "Pembaruan",
      registrationCanceled: "Pendaftaran dibatalkan",
      registrationConfirmed: "Pendaftaran dikonfirmasi",
    },
    results: {
      heading: "Riwayat lomba",
      dashboardName: "Dasbor kandidat",
      emptyTitle: "Belum ada hasil yang dipublikasikan",
      emptyDescription: "Keputusan final akan terlihat setelah penyelenggara mempublikasikannya.",
      pagingName: "Halaman riwayat lomba",
      resultLead: "Hasil",
    },
  },
  en: {
    days: {
      weekdayNames: ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"],
      daysLeft: (days) => (days === 1 ? `in ${days} day` : `in ${days} days`),
      todayInSentence: "today",
      tomorrowInSentence: "tomorrow",
      weekdayNextWeek: (_weekday, days) => `in ${days} days`,
      noActiveDeadline: "No active deadline",
    },
    overview: {
      greeting: (firstName) => `Hi, ${firstName}.`,
      greetingWithoutName: "Hi.",
      personalDetailsLink: "Private details",
      noDeadlineSoon: "No deadlines in the next two weeks.",
      deadlinesSoonLead: "You have ",
      deadlineCount: (count) => (count === 1 ? `${count} deadline` : `${count} deadlines`),
      deadlinesSoonTail: " in the next two weeks. The next one:",
      registrationOfTitleCloses: (title) => `registration for ${title} closes`,
      eventOfTitleStarts: (title) => `the event for ${title} starts`,
      noUpcomingTitle: "No upcoming deadlines",
      noUpcomingDescription: "Register for a competition to see its deadlines here.",
      savedHeading: "Saved",
      noSavedTitle: "No saved competitions yet",
      noSavedDescription: "Save a competition from its page to find it here again.",
      savedCount: (count) => (count === 1 ? `${count} competition` : `${count} competitions`),
      captain: "Captain",
      member: "Member",
    },
    timeline: {
      heading: "Upcoming deadlines",
      laneNames: { registration_closes: "Registration closes", event_starts: "Event starts" },
      legendName: "Deadline types",
      dayRowsName: "Deadlines by day",
      dayAxisName: "Days",
      earlierButton: "Earlier dates",
      laterButton: "Later dates",
      shownRangeLead: "Showing",
    },
    table: {
      heading: "Your registrations",
      nextDateNames: {
        registration_closes: "Registration closes",
        event_starts: "Event starts",
        event_ends: "Event ends",
      },
      kindNames: { all: "All", individual: "Individual", team: "Team" },
      kindFilterName: "Registration type",
      competitionColumn: "Competition",
      kindColumn: "Type",
      nextDateColumn: "Next",
      activityColumn: "Latest activity",
      submissionColumn: "Submission",
      openColumn: "Open",
      canceledBadge: "Canceled",
      nextFactLead: "Next: ",
      newMark: "New",
      sendSubmissionLink: "Send submission",
      viewSubmissionLink: "View submission",
      openName: (title) => `Open ${title}`,
      showCanceledName: (count) =>
        count === 1
          ? `Show ${count} canceled registration`
          : `Show ${count} canceled registrations`,
      hideCanceledName: (count) =>
        count === 1
          ? `Hide ${count} canceled registration`
          : `Hide ${count} canceled registrations`,
      canceledToggle: (count) => `Canceled (${count})`,
      pagingName: "Registration pages",
      historyLinkName: "View competition history",
      historyLink: "History",
      updateCount: (count) => (count === 1 ? `${count} update` : `${count} updates`),
      emptyTitle: "No registrations yet",
      emptyDescription: "Competitions you join, alone or with a team, will appear here.",
      noActiveRegistration: "No active registrations.",
    },
    activity: {
      linkedNotices: {
        result_published: "Results published",
        registration_document_requested: "Document request",
        registration_documents_requested: "Document request",
        registration_document_reviewed: "Document reviewed",
        payment_outcome: "Payment result",
        participant_removed: "Removed by the organizer",
        competition_cancelled: "Competition canceled",
        competition_event_start_moved: "Event schedule changed",
        participant_removal_undone: "Removal undone",
      },
      otherNotice: "Update",
      registrationCanceled: "Registration canceled",
      registrationConfirmed: "Registration confirmed",
    },
    results: {
      heading: "Competition history",
      dashboardName: "Candidate dashboard",
      emptyTitle: "No published results yet",
      emptyDescription: "The final decision will appear here after the organizer publishes it.",
      pagingName: "Competition history pages",
      resultLead: "Result",
    },
  },
};
