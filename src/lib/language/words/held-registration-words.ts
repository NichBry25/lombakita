import type { WordsByLanguage } from "../words";

// The page of one registration: its header, its tabs, its notices and the published result.
type HeldRegistrationWords = {
  pageTitle: (competitionTitle: string) => string;
  branch: (branchTitle: string) => string;
  viewCompetition: string;
  tabRowName: string;
  registrationTab: string;
  paymentAndDocumentsTab: string;
  nextStepNote: string;
  notPublishedNote: string;
  supersededNote: string;
  openActiveRegistration: string;
  groupTitle: string;
  noPaymentOrDocumentsTitle: string;
  noPaymentOrDocumentsDescription: string;
  noResultTitle: string;
  noResultDescription: string;
  organizerNotes: string;
};

export const HELD_REGISTRATION_WORDS: WordsByLanguage<HeldRegistrationWords> = {
  id: {
    pageTitle: (competitionTitle) => `Pendaftaran ${competitionTitle}`,
    branch: (branchTitle) => `Cabang ${branchTitle}.`,
    viewCompetition: "Lihat lomba",
    tabRowName: "Bagian pendaftaran",
    registrationTab: "Pendaftaran",
    paymentAndDocumentsTab: "Pembayaran dan dokumen",
    nextStepNote: "Cek tab Pembayaran dan dokumen dan Karya untuk melihat aksi selanjutnya.",
    notPublishedNote:
      "Lomba ini sudah tidak tayang, jadi pendaftaran tidak dapat diubah dari sini.",
    supersededNote: "Pendaftaran ini sudah dibatalkan, dan Anda sudah mendaftar lagi ke lomba ini.",
    openActiveRegistration: "Buka pendaftaran aktif",
    groupTitle: "Grup peserta",
    noPaymentOrDocumentsTitle: "Belum ada pembayaran atau dokumen",
    noPaymentOrDocumentsDescription:
      "Tagihan dan permintaan dokumen dari penyelenggara akan muncul di sini.",
    noResultTitle: "Belum ada hasil",
    noResultDescription:
      "Hasil lomba ini akan muncul di sini setelah penyelenggara mengumumkannya.",
    organizerNotes: "Catatan penyelenggara",
  },
  en: {
    pageTitle: (competitionTitle) => `Registration for ${competitionTitle}`,
    branch: (branchTitle) => `Branch ${branchTitle}.`,
    viewCompetition: "View competition",
    tabRowName: "Registration sections",
    registrationTab: "Registration",
    paymentAndDocumentsTab: "Payment and documents",
    nextStepNote:
      'Check the "Payment and documents" tab and the "Submission" tab to see what to do next.',
    notPublishedNote:
      "This competition is no longer published, so the registration cannot be changed from here.",
    supersededNote:
      "This registration has been canceled, and you have registered for this competition again.",
    openActiveRegistration: "Open the active registration",
    groupTitle: "Participant group",
    noPaymentOrDocumentsTitle: "No payments or documents yet",
    noPaymentOrDocumentsDescription:
      "Payments and document requests from the organizer will appear here.",
    noResultTitle: "No result yet",
    noResultDescription:
      "The result of this competition will appear here after the organizer publishes it.",
    organizerNotes: "Notes from the organizer",
  },
};
