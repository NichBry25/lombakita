import type { WordsByLanguage } from "../words";

type DashboardRowWords = {
  menuLabel: string;
  sheetLabel: string;
};

type HeaderWords = {
  homeLinkName: string;
  mainNavigationName: string;
  phoneNavigationName: string;
  exploreLink: string;
  savedCompetitionsLink: string;
  themeButtonName: string;
  darkThemeOffTooltip: string;
  darkThemeOnTooltip: string;
  openMenuButton: string;
  closeMenuButton: string;
  signInLink: string;
  accountControlName: string;
  profileLink: string;
  changePasswordLink: string;
  connectedAppsLink: string;
  signOutButton: string;
  dashboardMenuName: string;
  activateMark: string;
  dashboardRows: {
    candidate: DashboardRowWords;
    recruiter: DashboardRowWords;
    reposts: DashboardRowWords;
  };
  inboxName: string;
  inboxNameWithUnread: (unreadCountLabel: string) => string;
};

export const HEADER_WORDS: WordsByLanguage<HeaderWords> = {
  id: {
    homeLinkName: "Lombakita, beranda",
    mainNavigationName: "Navigasi utama",
    phoneNavigationName: "Navigasi seluler",
    exploreLink: "Jelajahi",
    savedCompetitionsLink: "Lomba tersimpan",
    themeButtonName: "Tema gelap",
    darkThemeOffTooltip: "Matikan tema gelap",
    darkThemeOnTooltip: "Aktifkan tema gelap",
    openMenuButton: "Buka menu",
    closeMenuButton: "Tutup menu",
    signInLink: "Masuk",
    accountControlName: "Akun",
    profileLink: "Profil",
    changePasswordLink: "Ubah Password",
    connectedAppsLink: "Aplikasi terhubung",
    signOutButton: "Keluar",
    dashboardMenuName: "Dasbor",
    activateMark: "Aktifkan",
    dashboardRows: {
      candidate: { menuLabel: "Kandidat", sheetLabel: "Dasbor Kandidat" },
      recruiter: { menuLabel: "Penyelenggara", sheetLabel: "Dasbor Penyelenggara" },
      reposts: { menuLabel: "Repost Saya", sheetLabel: "Repost Saya" },
    },
    inboxName: "Kotak masuk",
    inboxNameWithUnread: (unreadCountLabel) => `Kotak masuk, ${unreadCountLabel} belum dibaca`,
  },
  en: {
    homeLinkName: "Lombakita, home",
    mainNavigationName: "Main navigation",
    phoneNavigationName: "Mobile navigation",
    exploreLink: "Explore",
    savedCompetitionsLink: "Saved competitions",
    themeButtonName: "Dark theme",
    darkThemeOffTooltip: "Turn off dark theme",
    darkThemeOnTooltip: "Turn on dark theme",
    openMenuButton: "Open menu",
    closeMenuButton: "Close menu",
    signInLink: "Sign in",
    accountControlName: "Account",
    profileLink: "Profile",
    changePasswordLink: "Change password",
    connectedAppsLink: "Connected apps",
    signOutButton: "Sign out",
    dashboardMenuName: "Dashboard",
    activateMark: "Activate",
    dashboardRows: {
      candidate: { menuLabel: "Candidate", sheetLabel: "Candidate Dashboard" },
      recruiter: { menuLabel: "Organizer", sheetLabel: "Organizer Dashboard" },
      reposts: { menuLabel: "My Reposts", sheetLabel: "My Reposts" },
    },
    inboxName: "Inbox",
    inboxNameWithUnread: (unreadCountLabel) => `Inbox, ${unreadCountLabel} unread`,
  },
};
