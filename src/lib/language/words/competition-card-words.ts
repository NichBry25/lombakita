import type { WordsByLanguage } from "../words";

type CompetitionCardWords = {
  topicFallback: string;
  repostBadge: string;
  posterName: (title: string) => string;
  cabangCount: (count: number) => string;
  coverLinkName: (title: string) => string;
  coverLinkNameWithCabang: (title: string, cabangLabel: string) => string;
  free: string;
  feeNotStated: string;
  lowestPrice: (priceText: string) => string;
  prizes: string;
};

export const COMPETITION_CARD_WORDS: WordsByLanguage<CompetitionCardWords> = {
  id: {
    topicFallback: "Lomba",
    repostBadge: "Repost",
    posterName: (title) => `Poster ${title}`,
    cabangCount: (count) => `Cabang: ${count}`,
    coverLinkName: (title) => `Buka ${title}`,
    coverLinkNameWithCabang: (title, cabangLabel) => `Buka ${title}, ${cabangLabel}`,
    free: "Gratis",
    feeNotStated: "Biaya tidak disebut",
    lowestPrice: (priceText) => `Mulai ${priceText}`,
    prizes: "Hadiah",
  },
  en: {
    topicFallback: "Competition",
    repostBadge: "Repost",
    posterName: (title) => `Poster of ${title}`,
    cabangCount: (count) => `Branches: ${count}`,
    coverLinkName: (title) => `Open ${title}`,
    coverLinkNameWithCabang: (title, cabangLabel) => `Open ${title}, ${cabangLabel}`,
    free: "Free",
    feeNotStated: "Fee not stated",
    lowestPrice: (priceText) => `From ${priceText}`,
    prizes: "Prizes",
  },
};
