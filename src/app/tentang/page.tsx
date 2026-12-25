import type { Metadata } from "next";
import type { ComponentType } from "react";
import { INDEXABLE_ROBOTS } from "@/config/indexable-routes";
import type { AppLanguage } from "@/lib/language/app-languages";
import { searchAlternatesOf } from "@/lib/language/search-addresses";
import { wordsIn } from "@/lib/language/words";
import { PAGE_TITLE_WORDS } from "@/lib/language/words/page-title-words";
import { readRequestLanguage } from "@/server/language/request-language";
import { AboutInEnglish } from "./about-in-english";
import { AboutInIndonesian } from "./about-in-indonesian";

export async function generateMetadata(): Promise<Metadata> {
  const language = await readRequestLanguage();
  const { title, description } = wordsIn(PAGE_TITLE_WORDS, language).about;
  const alternates = searchAlternatesOf("/tentang", language);

  return {
    title,
    description,
    robots: INDEXABLE_ROBOTS,
    alternates,
    openGraph: { title, description, url: alternates.canonical, type: "website" },
  };
}

const ABOUT_BY_LANGUAGE: Record<AppLanguage, ComponentType> = {
  id: AboutInIndonesian,
  en: AboutInEnglish,
};

/**
 * What Lombakita is, how to register for and publish a competition, and what it costs.
 *
 * Static copy, one document per language. The support email is read from COMPANY, so it cannot drift
 * from the footer or from /kontak.
 */
export default async function AboutPage() {
  const language = await readRequestLanguage();
  const AboutInLanguage = ABOUT_BY_LANGUAGE[language];
  return <AboutInLanguage />;
}
