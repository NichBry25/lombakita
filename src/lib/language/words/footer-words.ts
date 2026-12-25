import type { WordsByLanguage } from "../words";

type FooterWords = {
  summary: string;
  informationHeading: string;
  linkNames: {
    about: string;
    guide: string;
    contact: string;
    terms: string;
    privacy: string;
  };
  browserSupportNote: (versionedNames: readonly string[]) => string;
};

const listEndingWith = (conjunction: string, items: readonly string[]): string => {
  const lastItem = items[items.length - 1];
  const leadingItems = items.slice(0, -1);
  return `${leadingItems.join(", ")}, ${conjunction} ${lastItem}`;
};

export const FOOTER_WORDS: WordsByLanguage<FooterWords> = {
  id: {
    summary: "Temukan lomba yang tepat, pahami persyaratannya, lalu melangkah dengan yakin.",
    informationHeading: "Informasi",
    linkNames: {
      about: "Tentang",
      guide: "Panduan",
      contact: "Kontak",
      terms: "Syarat & Ketentuan",
      privacy: "Kebijakan Privasi",
    },
    browserSupportNote: (versionedNames) =>
      `Tampilan terbaik di ${listEndingWith("dan", versionedNames)}. Versi yang lebih lama tetap bisa dipakai, hanya sebagian detail tampilan yang berbeda.`,
  },
  en: {
    summary:
      "Find the right competition, understand its requirements, then step forward with confidence.",
    informationHeading: "Information",
    linkNames: {
      about: "About",
      guide: "Guide",
      contact: "Contact",
      terms: "Terms & Conditions",
      privacy: "Privacy Policy",
    },
    browserSupportNote: (versionedNames) =>
      `Best viewed in ${listEndingWith("and", versionedNames)}. Older versions still work, and only some visual details differ.`,
  },
};
