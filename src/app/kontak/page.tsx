import type { Metadata } from "next";
import { ButtonLink } from "@/components/ui";
import { COMPANY } from "@/config/company";
import { INDEXABLE_ROBOTS } from "@/config/indexable-routes";
import { addressInLanguage } from "@/lib/language/english-address";
import { wordsIn } from "@/lib/language/words";
import { INFO_PAGE_WORDS } from "@/lib/language/words/info-page-words";
import { PAGE_TITLE_WORDS } from "@/lib/language/words/page-title-words";
import { searchAlternatesOf } from "@/lib/language/search-addresses";
import { readRequestLanguage } from "@/server/language/request-language";

export async function generateMetadata(): Promise<Metadata> {
  const language = await readRequestLanguage();
  const { title, description } = wordsIn(PAGE_TITLE_WORDS, language).contact;
  const alternates = searchAlternatesOf("/kontak", language);

  return {
    title,
    description,
    robots: INDEXABLE_ROBOTS,
    alternates,
    openGraph: { title, description, url: alternates.canonical, type: "website" },
  };
}

/**
 * How to reach Lombakita: the support email, named in the first sentence where a visitor looks for
 * it, and what the competition organisers handle instead.
 */
export default async function ContactPage() {
  const language = await readRequestLanguage();
  const words = wordsIn(INFO_PAGE_WORDS, language).contact;

  return (
    <main>
      <section className="brand-band document-hero">
        <div className="content-shell document-hero-inner">
          <h1>{words.heading}</h1>
          <p>
            {words.beforeSupportEmail}
            <a href={`mailto:${COMPANY.supportEmail}`}>{COMPANY.supportEmail}</a>
            {words.afterSupportEmail}
          </p>
        </div>
      </section>

      <div className="page-shell document-page">
        <section className="stack-md">
          <div className="stack-xs">
            <h2 className="section-title">{words.organizerMattersHeading}</h2>
          </div>
          <div className="document-clause stack-sm">
            <p>{words.organizerMatters}</p>
            <p>{words.contactUsMatters}</p>
          </div>
        </section>

        <ButtonLink href={addressInLanguage(language, "/")} variant="outline">
          {words.backButton}
        </ButtonLink>
      </div>
    </main>
  );
}
