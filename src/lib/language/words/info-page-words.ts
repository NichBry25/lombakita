import type { WordsByLanguage } from "../words";

type InfoPageWords = {
  contact: {
    heading: string;
    beforeSupportEmail: string;
    afterSupportEmail: string;
    organizerMattersHeading: string;
    organizerMatters: string;
    contactUsMatters: string;
    backButton: string;
  };
  addCompetition: {
    title: string;
    repostHeading: string;
    repostLine: string;
    ownRepostsLink: string;
    manageHeading: string;
    manageLine: string;
  };
  suspended: {
    heading: string;
    supportHeading: string;
    supportLead: string;
    appealHeading: string;
    sendEmailStep: string;
    explainObjectionStep: string;
    awaitReviewStep: string;
    backButton: string;
  };
};

export const INFO_PAGE_WORDS: WordsByLanguage<InfoPageWords> = {
  id: {
    contact: {
      heading: "Kontak",
      beforeSupportEmail: "Gunakan email ",
      afterSupportEmail: " untuk pertanyaan, keluhan, atau sengketa terkait layanan.",
      organizerMattersHeading: "Hal yang diurus penyelenggara lomba",
      organizerMatters:
        "Biaya pendaftaran ditetapkan dan diterima langsung oleh institusi penyelenggara lomba, bukan oleh Lombakita. Pertanyaan tentang jumlah biaya, verifikasi bukti transfer, jadwal, penilaian, dan hasil lomba dijawab oleh penyelenggara lomba yang bersangkutan.",
      contactUsMatters:
        "Hubungi kami untuk hal yang berkaitan dengan akun, penangguhan akun, data pribadi Anda, atau jika penyelenggara lomba tidak dapat dihubungi.",
      backButton: "Kembali",
    },
    addCompetition: {
      title: "Mau menambahkan lomba?",
      repostHeading: "Repost",
      repostLine: "Anda bagikan info lomba dari luar. Pendaftaran tetap di situs penyelenggara.",
      ownRepostsLink: "Lihat repost saya",
      manageHeading: "Buat dan Kelola",
      manageLine: "Pendaftaran, tim dan pembayaran berjalan di Lombakita.",
    },
    suspended: {
      heading: "Akun Anda ditangguhkan",
      supportHeading: "Hubungi dukungan",
      supportLead:
        "Jika Anda merasa penangguhan ini keliru atau ingin mengajukan banding, hubungi tim dukungan Lombakita melalui email berikut:",
      appealHeading: "Cara mengajukan banding",
      sendEmailStep: "1. Kirim email ke alamat dukungan di atas dari alamat email akun Anda.",
      explainObjectionStep: "2. Tuliskan nama akun dan jelaskan secara singkat keberatan Anda.",
      awaitReviewStep:
        "3. Tim Lombakita akan meninjau permintaan banding Anda dan membalas melalui email.",
      backButton: "Kembali",
    },
  },
  en: {
    contact: {
      heading: "Contact",
      beforeSupportEmail: "Use the email address ",
      afterSupportEmail: " for questions, complaints or disputes about the service.",
      organizerMattersHeading: "What competition organizers handle",
      organizerMatters:
        "The registration fee is set and received directly by the institution that organizes the competition, not by Lombakita. Questions about the fee amount, verification of your proof of transfer, the schedule, judging and results of a competition are answered by the organizer of that competition.",
      contactUsMatters:
        "Contact us about your account, an account suspension or your personal data, or if a competition organizer cannot be reached.",
      backButton: "Back",
    },
    addCompetition: {
      title: "Want to add a competition?",
      repostHeading: "Repost",
      repostLine:
        "You share competition info from elsewhere. Registration stays on the organizer's site.",
      ownRepostsLink: "See my reposts",
      manageHeading: "Create and manage",
      manageLine: "Registration, teams and payment run on Lombakita.",
    },
    suspended: {
      heading: "Your account is suspended",
      supportHeading: "Contact support",
      supportLead:
        "If you think this suspension is a mistake or you want to appeal, contact the Lombakita support team at this email address:",
      appealHeading: "How to appeal",
      sendEmailStep:
        "1. Send an email to the support address above from the email address of your account.",
      explainObjectionStep: "2. Write your account name and briefly explain your objection.",
      awaitReviewStep: "3. The Lombakita team will review your appeal and reply by email.",
      backButton: "Back",
    },
  },
};
