import type { WordsByLanguage } from "../words";

type SiteWords = {
  skipLink: string;
};

export const SITE_WORDS: WordsByLanguage<SiteWords> = {
  id: {
    skipLink: "Ke konten utama",
  },
  en: {
    skipLink: "Skip to main content",
  },
};
