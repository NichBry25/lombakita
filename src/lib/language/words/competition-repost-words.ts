import type { WordsByLanguage } from "../words";

type CompetitionRepostWords = {
  repostTag: string;
  paymentOutside: string;
  registerWithOrganizer: string;
  noRegistrationLink: string;
  claim: string;
  removedHeading: string;
  seeOtherCompetitions: string;
  competitionDetails: string;
  organizerWebsite: string;
  openOrganizerWebsite: string;
  infoSource: string;
  originalPostLink: string;
  openOriginalPost: string;
  sourceLine: (platform: string, account: string, takenOn: string) => string;
  signInToRegister: string;
  signInToSeeLink: string;
  seenAfterSignInWithRegistrationLink: string;
  seenAfterSignInWithoutRegistrationLink: string;
  afterSignInToSave: string;
  blurredPosterName: (title: string) => string;
  placeholderFiller: string;
};

export const COMPETITION_REPOST_WORDS: WordsByLanguage<CompetitionRepostWords> = {
  id: {
    repostTag: "Repost",
    paymentOutside: "Pembayaran dilakukan di luar Lombakita.",
    registerWithOrganizer: "Daftar di Penyelenggara",
    noRegistrationLink:
      "Tautan pendaftaran tidak tersedia. Cari cara mendaftar langsung dari penyelenggara.",
    claim: "Ini lomba saya",
    removedHeading: "Info lomba ini sudah diturunkan.",
    seeOtherCompetitions: "Lihat lomba lain",
    competitionDetails: "Rincian lomba",
    organizerWebsite: "Situs penyelenggara",
    openOrganizerWebsite: "Buka situs penyelenggara",
    infoSource: "Sumber info",
    originalPostLink: "Tautan unggahan asli",
    openOriginalPost: "Buka unggahan asli",
    sourceLine: (platform, account, takenOn) =>
      `Info dari ${platform} ${account}, diambil ${takenOn}`,
    signInToRegister: "Masuk untuk mendaftar",
    signInToSeeLink: "Masuk untuk melihat",
    seenAfterSignInWithRegistrationLink:
      "tautan pendaftaran, kontak, buku panduan, dan detail lengkap lomba ini.",
    seenAfterSignInWithoutRegistrationLink: "kontak, buku panduan, dan detail lengkap lomba ini.",
    afterSignInToSave: " untuk menyimpan lomba ini.",
    blurredPosterName: (title) => `Poster ${title}, disamarkan sampai Anda masuk`,
    placeholderFiller: "Tersedia setelah masuk ke Lombakita",
  },
  en: {
    repostTag: "Repost",
    paymentOutside: "Payment is made outside Lombakita.",
    registerWithOrganizer: "Register with the organizer",
    noRegistrationLink:
      "No registration link is available. Look for how to register directly from the organizer.",
    claim: "This is my competition",
    removedHeading: "This competition info has been taken down.",
    seeOtherCompetitions: "See other competitions",
    competitionDetails: "Competition details",
    organizerWebsite: "Organizer's website",
    openOrganizerWebsite: "Open the organizer's website",
    infoSource: "Info source",
    originalPostLink: "Original post link",
    openOriginalPost: "Open the original post",
    sourceLine: (platform, account, takenOn) =>
      `Info from ${platform} ${account}, taken on ${takenOn}`,
    signInToRegister: "Sign in to register",
    signInToSeeLink: "Sign in to see",
    seenAfterSignInWithRegistrationLink:
      "the registration link, contacts, guidebook, and full details of this competition.",
    seenAfterSignInWithoutRegistrationLink:
      "the contacts, guidebook, and full details of this competition.",
    afterSignInToSave: " to save this competition.",
    blurredPosterName: (title) => `Poster of ${title}, blurred until you sign in`,
    placeholderFiller: "Available after you sign in to Lombakita",
  },
};
