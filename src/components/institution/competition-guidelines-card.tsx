import Link from "next/link";
import { useLanguage } from "@/components/language/language-context";
import { useWords } from "@/components/language/use-words";
import { addressInLanguage } from "@/lib/language/english-address";
import { ORGANIZER_COMPETITION_PAGE_WORDS } from "@/lib/language/words/organizer-competition-page-words";

export const COMPETITION_GUIDELINES_SHORT_LINE =
  ORGANIZER_COMPETITION_PAGE_WORDS.id.guidelines.shortLine;

// The guidelines on step 5 of the editor: one line and the way to the full guide, so the step
// stays about filling in the competition.
export function CompetitionGuidelinesCard() {
  const language = useLanguage();
  const words = useWords(ORGANIZER_COMPETITION_PAGE_WORDS).guidelines;
  return (
    <section className="content-section stack-sm" aria-labelledby="competition-guidelines-heading">
      <h2 id="competition-guidelines-heading" className="section-title">
        {words.heading}
      </h2>
      <p>
        {words.shortLine}{" "}
        <Link href={addressInLanguage(language, "/panduan#pedoman")}>{words.guideLink}</Link>.
      </p>
    </section>
  );
}
