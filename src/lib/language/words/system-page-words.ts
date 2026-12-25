import type { WordsByLanguage } from "../words";

type SystemPageWords = {
  unknownAddress: {
    heading: string;
    explanation: string;
    exploreButton: string;
  };
  unexpectedError: {
    heading: string;
    explanation: string;
    retryButton: string;
  };
};

export const SYSTEM_PAGE_WORDS: WordsByLanguage<SystemPageWords> = {
  id: {
    unknownAddress: {
      heading: "Halaman tidak ditemukan",
      explanation: "Alamat yang Anda buka tidak tersedia atau sudah dipindahkan.",
      exploreButton: "Jelajahi lomba",
    },
    unexpectedError: {
      heading: "Terjadi kesalahan",
      explanation: "Coba muat ulang halaman. Jika masalah berlanjut, hubungi dukungan Lombakita.",
      retryButton: "Coba lagi",
    },
  },
  en: {
    unknownAddress: {
      heading: "Page not found",
      explanation: "The address you opened is not available or has been moved.",
      exploreButton: "Explore competitions",
    },
    unexpectedError: {
      heading: "Something went wrong",
      explanation: "Try reloading the page. If the problem continues, contact Lombakita support.",
      retryButton: "Try again",
    },
  },
};
