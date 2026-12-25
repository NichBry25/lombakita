import type { Metadata } from "next";
import type { ComponentType } from "react";
import { INDEXABLE_ROBOTS } from "@/config/indexable-routes";
import type { AppLanguage } from "@/lib/language/app-languages";
import { searchAlternatesOf } from "@/lib/language/search-addresses";
import { wordsIn } from "@/lib/language/words";
import { PAGE_TITLE_WORDS } from "@/lib/language/words/page-title-words";
import { readRequestLanguage } from "@/server/language/request-language";
import { GuideInEnglish } from "./guide-in-english";
import { GuideInIndonesian } from "./guide-in-indonesian";

export async function generateMetadata(): Promise<Metadata> {
  const language = await readRequestLanguage();
  const { title, description } = wordsIn(PAGE_TITLE_WORDS, language).guide;
  const alternates = searchAlternatesOf("/panduan", language);

  return {
    title,
    description,
    robots: INDEXABLE_ROBOTS,
    alternates,
    openGraph: { title, description, url: alternates.canonical, type: "website" },
  };
}

const GUIDE_BY_LANGUAGE: Record<AppLanguage, ComponentType> = {
  id: GuideInIndonesian,
  en: GuideInEnglish,
};

/**
 * How Lombakita works for participants and hosts, from creating an account to a finished competition.
 *
 * Static copy, one document per language, because links and bold names sit inside its sentences.
 * The support email is read from COMPANY and the guidelines from their word file.
 */
export default async function GuidePage() {
  const language = await readRequestLanguage();
  const GuideInLanguage = GUIDE_BY_LANGUAGE[language];
  return <GuideInLanguage />;
}
