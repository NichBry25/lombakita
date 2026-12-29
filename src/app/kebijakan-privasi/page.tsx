import type { Metadata } from "next";
import type { ComponentType } from "react";
import { INDEXABLE_ROBOTS } from "@/config/indexable-routes";
import type { AppLanguage } from "@/lib/language/app-languages";
import { searchAlternatesOf } from "@/lib/language/search-addresses";
import { wordsIn } from "@/lib/language/words";
import { PAGE_TITLE_WORDS } from "@/lib/language/words/page-title-words";
import { readRequestLanguage } from "@/server/language/request-language";
import { PrivacyInEnglish } from "./privacy-in-english";
import { PrivacyInIndonesian } from "./privacy-in-indonesian";

export async function generateMetadata(): Promise<Metadata> {
  const language = await readRequestLanguage();
  const { title, description } = wordsIn(PAGE_TITLE_WORDS, language).privacy;
  const alternates = searchAlternatesOf("/kebijakan-privasi", language);

  return {
    title,
    description,
    robots: INDEXABLE_ROBOTS,
    alternates,
    openGraph: { title, description, url: alternates.canonical, type: "website" },
  };
}

const PRIVACY_BY_LANGUAGE: Record<AppLanguage, ComponentType> = {
  id: PrivacyInIndonesian,
  en: PrivacyInEnglish,
};

export default async function PrivacyPage() {
  const language = await readRequestLanguage();
  const PrivacyInLanguage = PRIVACY_BY_LANGUAGE[language];
  return <PrivacyInLanguage />;
}
