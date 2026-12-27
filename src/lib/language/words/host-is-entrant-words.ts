import type { WordsByLanguage } from "../words";

type HostIsEntrantWords = {
  notice: string;
};

export const HOST_IS_ENTRANT_WORDS: WordsByLanguage<HostIsEntrantWords> = {
  id: {
    notice:
      "Anda terdaftar di lomba ini, jadi tidak dapat menilai peserta atau membuka karya dan dokumen mereka. Minta pemilik atau staf lain untuk melakukannya.",
  },
  en: {
    notice:
      "You are registered for this competition, so you cannot review its participants or open their submissions and documents. Ask another owner or staff member to do it.",
  },
};
