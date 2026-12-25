import type { Metadata } from "next";
import type { ComponentType } from "react";
import { INDEXABLE_ROBOTS } from "@/config/indexable-routes";
import type { AppLanguage } from "@/lib/language/app-languages";
import { readRequestLanguage } from "@/server/language/request-language";
import { GuideInEnglish } from "./guide-in-english";
import { GuideInIndonesian } from "./guide-in-indonesian";

const TITLE = "Panduan · Lombakita";
const DESCRIPTION =
  "Cara kerja Lombakita untuk peserta dan penyelenggara: mendaftar lomba, menerbitkan lomba, status tepercaya, centang institusi, dan pedoman lomba.";

export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  robots: INDEXABLE_ROBOTS,
  alternates: { canonical: "/panduan" },
  openGraph: { title: TITLE, description: DESCRIPTION, url: "/panduan", type: "website" },
};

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
