import type { WordsByLanguage } from "../words";

type CardWords = { name: string; description: string };

// The navigations of staff, the overview, the staff queue and the pieces its entries share.
type StaffFrameWords = {
  platformNavigation: {
    name: string;
    institutions: string;
    moderation: string;
    queue: string;
    featured: string;
    reposts: string;
  };
  financeNavigation: {
    name: string;
    disputes: string;
    heldPayments: string;
    feeRules: string;
  };
  overview: {
    intro: string;
    institutions: CardWords;
    moderation: CardWords;
    queue: CardWords;
    featured: CardWords;
    reposts: CardWords;
  };
  queue: {
    title: string;
    description: string;
    sectionRowName: (tabName: string) => string;
    tabs: {
      checks: { name: string; checkQueue: string; domainWatch: string };
      checkmark: { name: string; requests: string; nameChecks: string; runningProofs: string };
      reports: { name: string; newReports: string; frozen: string };
      takedowns: { name: string; requests: string; takenDown: string };
      claims: { name: string; pending: string; disputed: string };
    };
  };
  waiting: {
    waitingToday: string;
    waitingDays: (days: number) => string;
    overdueToday: string;
    overdueDays: (days: number) => string;
  };
  deadline: {
    endsToday: string;
    daysLeft: (days: number) => string;
    passedToday: string;
    daysPast: (days: number) => string;
    // A date follows each of these.
    frozenLead: string;
    decisionDueLead: string;
  };
  schedule: {
    passedLead: string;
    upcomingLead: string;
  };
  emptyValueName: string;
};

const CHECK_QUEUE_ID = "Antrean pemeriksaan";
const CHECK_QUEUE_EN = "Check queue";

const QUEUE_DESCRIPTION_ID = "Periksa penyelenggara baru, centang institusi, dan laporan lomba.";
const QUEUE_DESCRIPTION_EN =
  "Check new organizers, institution checkmarks and competition reports.";

const daysEn = (days: number): string => (days === 1 ? "1 day" : `${days} days`);

export const STAFF_FRAME_WORDS: WordsByLanguage<StaffFrameWords> = {
  id: {
    platformNavigation: {
      name: "Navigasi Platform Operations",
      institutions: "Institusi",
      moderation: "Moderasi",
      queue: "Antrean",
      featured: "Unggulan",
      reposts: "Repost",
    },
    financeNavigation: {
      name: "Navigasi Finance Operations",
      disputes: "Sengketa Pembayaran",
      heldPayments: "Pembayaran Tertahan",
      feeRules: "Aturan Biaya",
    },
    overview: {
      intro: "Kelola verifikasi, moderasi, dan lomba unggulan.",
      institutions: {
        name: "Institusi",
        description: "Lihat institusi terdaftar, centangnya, dan riwayat statusnya.",
      },
      moderation: {
        name: "Moderasi",
        description: "Cari akun, institusi, atau lomba dan tangani dukungan internal.",
      },
      queue: { name: CHECK_QUEUE_ID, description: QUEUE_DESCRIPTION_ID },
      featured: {
        name: "Lomba unggulan",
        description: "Kurasi urutan lomba yang ditonjolkan ke publik.",
      },
      reposts: {
        name: "Repost lomba",
        description: "Tayangkan lomba dari postingan platform lain atas nama Info Lomba.",
      },
    },
    queue: {
      title: CHECK_QUEUE_ID,
      description: QUEUE_DESCRIPTION_ID,
      sectionRowName: (tabName) => `Bagian ${tabName}`,
      tabs: {
        checks: {
          name: "Pemeriksaan penyelenggara",
          checkQueue: CHECK_QUEUE_ID,
          domainWatch: "Pantauan domain",
        },
        checkmark: {
          name: "Centang",
          requests: "Permintaan centang",
          nameChecks: "Pemeriksaan nama",
          runningProofs: "Bukti nama berjalan",
        },
        reports: { name: "Laporan", newReports: "Laporan baru", frozen: "Sedang dibekukan" },
        takedowns: {
          name: "Penurunan",
          requests: "Permintaan penurunan",
          takenDown: "Repost yang diturunkan",
        },
        claims: {
          name: "Klaim",
          pending: "Klaim yang menunggu",
          disputed: "Klaim yang disengketakan",
        },
      },
    },
    waiting: {
      waitingToday: "Menunggu hari ini",
      waitingDays: (days) => `Menunggu ${days} hari`,
      overdueToday: "Terlambat hari ini",
      overdueDays: (days) => `Terlambat ${days} hari`,
    },
    deadline: {
      endsToday: "Berakhir hari ini",
      daysLeft: (days) => `Sisa ${days} hari`,
      passedToday: "Lewat hari ini",
      daysPast: (days) => `Lewat ${days} hari`,
      frozenLead: "Dibekukan ",
      decisionDueLead: "batas keputusan ",
    },
    schedule: {
      passedLead: "Sudah lewat: ",
      upcomingLead: "Belum tiba: ",
    },
    emptyValueName: "Belum diisi",
  },
  en: {
    platformNavigation: {
      name: "Platform Operations navigation",
      institutions: "Institutions",
      moderation: "Moderation",
      queue: "Queue",
      featured: "Featured",
      reposts: "Reposts",
    },
    financeNavigation: {
      name: "Finance Operations navigation",
      disputes: "Payment disputes",
      heldPayments: "Payments on hold",
      feeRules: "Fee rules",
    },
    overview: {
      intro: "Manage verification, moderation and featured competitions.",
      institutions: {
        name: "Institutions",
        description: "See the registered institutions, their checkmarks and their status history.",
      },
      moderation: {
        name: "Moderation",
        description:
          "Search for accounts, institutions or competitions and handle internal support.",
      },
      queue: { name: CHECK_QUEUE_EN, description: QUEUE_DESCRIPTION_EN },
      featured: {
        name: "Featured competitions",
        description: "Choose the order of the competitions highlighted to the public.",
      },
      reposts: {
        name: "Competition reposts",
        description:
          "Publish competitions from posts on other platforms under the name Info Lomba.",
      },
    },
    queue: {
      title: CHECK_QUEUE_EN,
      description: QUEUE_DESCRIPTION_EN,
      sectionRowName: (tabName) => `${tabName} sections`,
      tabs: {
        checks: {
          name: "Organizer checks",
          checkQueue: CHECK_QUEUE_EN,
          domainWatch: "Domain watch",
        },
        checkmark: {
          name: "Checkmark",
          requests: "Checkmark requests",
          nameChecks: "Name checks",
          runningProofs: "Running name proofs",
        },
        reports: { name: "Reports", newReports: "New reports", frozen: "Currently frozen" },
        takedowns: {
          name: "Takedowns",
          requests: "Takedown requests",
          takenDown: "Reposts taken down",
        },
        claims: { name: "Claims", pending: "Pending claims", disputed: "Disputed claims" },
      },
    },
    waiting: {
      waitingToday: "Waiting since today",
      waitingDays: (days) => `Waiting ${daysEn(days)}`,
      overdueToday: "Overdue, waiting since today",
      overdueDays: (days) => `Overdue, waiting ${daysEn(days)}`,
    },
    deadline: {
      endsToday: "Ends today",
      daysLeft: (days) => `${daysEn(days)} left`,
      passedToday: "Overdue today",
      daysPast: (days) => `${daysEn(days)} overdue`,
      frozenLead: "Frozen ",
      decisionDueLead: "decision due ",
    },
    schedule: {
      passedLead: "Already passed: ",
      upcomingLead: "Not yet: ",
    },
    emptyValueName: "Not filled in",
  },
};
