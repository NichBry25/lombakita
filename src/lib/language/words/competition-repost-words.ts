import {
  REPOST_NOTICE_WITHOUT_LINK_REMINDER,
  REPOST_PUBLIC_NOTICE,
} from "@/lib/reposts/repost-notice";
import type { WordsByLanguage } from "../words";

type CompetitionRepostWords = {
  repostTag: string;
  paymentOutside: string;
  registerWithOrganizer: string;
  chooseCabang: string;
  noRegistrationLink: string;
  claim: string;
  removedHeading: string;
  seeOtherCompetitions: string;
  organizerWebsite: string;
  openOrganizerWebsite: string;
  infoSource: string;
  originalPostLink: string;
  openOriginalPost: string;
  sourceLine: (platform: string, account: string, takenOn: string) => string;
  sourceLineWithoutAccount: (platform: string, takenOn: string) => string;
  signInToRegister: string;
  signInToSeeLink: string;
  seenAfterSignInWithRegistrationLink: string;
  seenAfterSignInWithoutRegistrationLink: string;
  afterSignInToSave: string;
  blurredPosterName: (title: string) => string;
  placeholderFiller: string;
  publicNoticeWithoutLinkReminder: string;
  publicNotice: string;
};

const ENGLISH_NOTICE_WITHOUT_LINK_REMINDER =
  "Lombakita shows this info again from the organizer's post without adding to or taking away from the organizer's claims, and does not run the registration. The info can change at any time on the organizer's side, and Lombakita is not responsible for those changes.";

export const COMPETITION_REPOST_WORDS: WordsByLanguage<CompetitionRepostWords> = {
  id: {
    repostTag: "Repost",
    paymentOutside: "Pembayaran dilakukan di luar Lombakita.",
    registerWithOrganizer: "Daftar di Penyelenggara",
    chooseCabang: "Pilih cabang",
    noRegistrationLink:
      "Tautan pendaftaran tidak tersedia. Cari cara mendaftar langsung dari penyelenggara.",
    claim: "Ini lomba saya",
    removedHeading: "Info lomba ini sudah diturunkan.",
    seeOtherCompetitions: "Lihat lomba lain",
    organizerWebsite: "Situs penyelenggara",
    openOrganizerWebsite: "Buka situs penyelenggara",
    infoSource: "Sumber info",
    originalPostLink: "Tautan unggahan asli",
    openOriginalPost: "Buka unggahan asli",
    sourceLine: (platform, account, takenOn) =>
      `Info dari ${platform} ${account}, diambil ${takenOn}`,
    sourceLineWithoutAccount: (platform, takenOn) => `Info dari ${platform}, diambil ${takenOn}`,
    signInToRegister: "Masuk untuk mendaftar",
    signInToSeeLink: "Masuk untuk melihat",
    seenAfterSignInWithRegistrationLink:
      "tautan pendaftaran, kontak, buku panduan, dan detail lengkap lomba ini.",
    seenAfterSignInWithoutRegistrationLink: "kontak, buku panduan, dan detail lengkap lomba ini.",
    afterSignInToSave: " untuk menyimpan lomba ini.",
    blurredPosterName: (title) => `Poster ${title}, disamarkan sampai Anda masuk`,
    placeholderFiller: "Tersedia setelah masuk ke Lombakita",
    publicNoticeWithoutLinkReminder: REPOST_NOTICE_WITHOUT_LINK_REMINDER,
    publicNotice: REPOST_PUBLIC_NOTICE,
  },
  en: {
    repostTag: "Repost",
    paymentOutside: "Payment is made outside Lombakita.",
    registerWithOrganizer: "Register with the organizer",
    chooseCabang: "Choose a branch",
    noRegistrationLink:
      "No registration link is available. Ask the organizer directly how to register.",
    claim: "This is my competition",
    removedHeading: "This competition info has been taken down.",
    seeOtherCompetitions: "See other competitions",
    organizerWebsite: "Organizer's website",
    openOrganizerWebsite: "Open the organizer's website",
    infoSource: "Info source",
    originalPostLink: "Original post link",
    openOriginalPost: "Open the original post",
    sourceLine: (platform, account, takenOn) =>
      `Info from ${platform} ${account}, retrieved on ${takenOn}`,
    sourceLineWithoutAccount: (platform, takenOn) =>
      `Info from ${platform}, retrieved on ${takenOn}`,
    signInToRegister: "Sign in to register",
    signInToSeeLink: "Sign in to see",
    seenAfterSignInWithRegistrationLink:
      "the registration link, contact details, guidebook and full details of this competition.",
    seenAfterSignInWithoutRegistrationLink:
      "the contact details, guidebook and full details of this competition.",
    afterSignInToSave: " to save this competition.",
    blurredPosterName: (title) => `Poster of ${title}, blurred until you sign in`,
    placeholderFiller: "Available after you sign in to Lombakita",
    publicNoticeWithoutLinkReminder: ENGLISH_NOTICE_WITHOUT_LINK_REMINDER,
    publicNotice: `${ENGLISH_NOTICE_WITHOUT_LINK_REMINDER} Always check the organizer's official links.`,
  },
};
