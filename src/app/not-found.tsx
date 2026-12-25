import type { Metadata } from "next";
import { ButtonLink, Icon } from "@/components/ui";
import { addressInLanguage } from "@/lib/language/english-address";
import { wordsIn } from "@/lib/language/words";
import { SYSTEM_PAGE_WORDS } from "@/lib/language/words/system-page-words";
import { PAGE_TITLE_WORDS } from "@/lib/language/words/page-title-words";
import { readRequestLanguage } from "@/server/language/request-language";

export async function generateMetadata(): Promise<Metadata> {
  const language = await readRequestLanguage();
  return { title: wordsIn(PAGE_TITLE_WORDS, language).notFoundTitle };
}

export default async function NotFoundPage() {
  const language = await readRequestLanguage();
  const words = wordsIn(SYSTEM_PAGE_WORDS, language).unknownAddress;

  return (
    <main className="page-shell app-page system-state-page">
      <section className="system-state-card brand-band">
        <span className="system-state-icon" aria-hidden="true">
          <Icon name="search" size="xl" />
        </span>
        <h1>{words.heading}</h1>
        <p>{words.explanation}</p>
        <ButtonLink href={addressInLanguage(language, "/competitions")} variant="primary">
          {words.exploreButton}
        </ButtonLink>
      </section>
    </main>
  );
}
