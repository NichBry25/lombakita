import type { Metadata } from "next";
import type { ComponentType } from "react";
import { INDEXABLE_ROBOTS } from "@/config/indexable-routes";
import type { AppLanguage } from "@/lib/language/app-languages";
import { readRequestLanguage } from "@/server/language/request-language";
import { AboutInEnglish } from "./about-in-english";
import { AboutInIndonesian } from "./about-in-indonesian";

const TITLE = "Tentang · Lombakita";
const DESCRIPTION = "Apa itu Lombakita, cara mendaftar lomba, dan biayanya.";

export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  robots: INDEXABLE_ROBOTS,
  alternates: { canonical: "/tentang" },
  openGraph: { title: TITLE, description: DESCRIPTION, url: "/tentang", type: "website" },
};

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
