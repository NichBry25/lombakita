import type { WordsByLanguage } from "../words";
import { STAFF_FRAME_WORDS } from "./staff-frame-words";

type PageWithDescription = { title: string; description: string };

// The titles and descriptions that search engines and browser tabs read.
type PageTitleWords = {
  siteDescription: string;
  competitionList: PageWithDescription;
  guide: PageWithDescription;
  about: PageWithDescription;
  contact: PageWithDescription;
  terms: PageWithDescription;
  privacy: PageWithDescription;
  staffQueue: PageWithDescription;
  addCompetitionTitle: string;
  reviewsTitle: string;
  notFoundTitle: string;
  removedRepostTitle: string;
  competitionDescription: (title: string, organizerName: string) => string;
  repostDescription: (organizerLine: string) => string;
  organizerDescription: (name: string) => string;
  profileDescription: (name: string) => string;
};

export const PAGE_TITLE_WORDS: WordsByLanguage<PageTitleWords> = {
  id: {
    staffQueue: {
      title: STAFF_FRAME_WORDS.id.queue.title,
      description: STAFF_FRAME_WORDS.id.queue.description,
    },
    siteDescription:
      "Temukan lomba, beasiswa, dan magang di Indonesia. Terbuka untuk pelajar, mahasiswa, lulusan baru, dan profesional.",
    competitionList: {
      title: "Lomba · Lombakita",
      description:
        "Jelajahi lomba yang sedang dibuka di Indonesia. Saring berdasarkan topik, status, dan ukuran tim.",
    },
    guide: {
      title: "Panduan · Lombakita",
      description:
        "Cara kerja Lombakita untuk peserta dan penyelenggara: mendaftar lomba, menerbitkan lomba, status tepercaya, centang institusi, dan pedoman lomba.",
    },
    about: {
      title: "Tentang · Lombakita",
      description: "Apa itu Lombakita, cara mendaftar lomba, dan biayanya.",
    },
    contact: {
      title: "Kontak · Lombakita",
      description:
        "Cara menghubungi tim Lombakita melalui email dukungan untuk pertanyaan, keluhan, atau sengketa terkait layanan.",
    },
    terms: {
      title: "Syarat & Ketentuan · Lombakita",
      description:
        "Ketentuan penggunaan Lombakita: siapa yang dapat mendaftar, bagaimana biaya pendaftaran bekerja, dan apa yang menjadi tanggung jawab penyelenggara lomba.",
    },
    privacy: {
      title: "Kebijakan Privasi · Lombakita",
      description:
        "Data apa yang Lombakita simpan, berapa lama disimpan, pihak mana yang menerimanya, dan bagaimana cara meminta penghapusan.",
    },
    addCompetitionTitle: "Tambah lomba · Lombakita",
    reviewsTitle: "Ulasan · Lombakita",
    notFoundTitle: "Halaman tidak ditemukan · Lombakita",
    removedRepostTitle: "Info lomba sudah diturunkan · Lombakita",
    competitionDescription: (title, organizerName) =>
      `${title}, diselenggarakan ${organizerName} di Lombakita.`,
    repostDescription: (organizerLine) => `Info lomba dari ${organizerLine}.`,
    organizerDescription: (name) => `Lomba yang diselenggarakan ${name} di Lombakita.`,
    profileDescription: (name) => `Profil ${name} di Lombakita.`,
  },
  en: {
    staffQueue: {
      title: STAFF_FRAME_WORDS.en.queue.title,
      description: STAFF_FRAME_WORDS.en.queue.description,
    },
    siteDescription:
      "Find competitions, scholarships and internships in Indonesia. Open to school students, university students, new graduates and professionals.",
    competitionList: {
      title: "Competitions · Lombakita",
      description:
        "Browse competitions that are open in Indonesia. Filter by topic, status and team size.",
    },
    guide: {
      title: "Guide · Lombakita",
      description:
        "How Lombakita works for participants and organizers: registering for a competition, publishing a competition, trusted status, the institution checkmark and the competition guidelines.",
    },
    about: {
      title: "About · Lombakita",
      description: "What Lombakita is, how to register for a competition and what it costs.",
    },
    contact: {
      title: "Contact · Lombakita",
      description:
        "How to reach the Lombakita team by support email for questions, complaints or disputes about the service.",
    },
    terms: {
      title: "Terms & Conditions · Lombakita",
      description:
        "The terms for using Lombakita: who can sign up, how registration fees work and what competition organizers are responsible for.",
    },
    privacy: {
      title: "Privacy Policy · Lombakita",
      description:
        "What data Lombakita keeps, how long it is kept, who receives it and how to ask for deletion.",
    },
    addCompetitionTitle: "Add a competition · Lombakita",
    reviewsTitle: "Reviews · Lombakita",
    notFoundTitle: "Page not found · Lombakita",
    removedRepostTitle: "This competition info has been taken down · Lombakita",
    competitionDescription: (title, organizerName) =>
      `${title}, organized by ${organizerName} on Lombakita.`,
    repostDescription: (organizerLine) => `Competition info from ${organizerLine}.`,
    organizerDescription: (name) => `Competitions organized by ${name} on Lombakita.`,
    profileDescription: (name) => `Profile of ${name} on Lombakita.`,
  },
};
