import Link from "next/link";
import { useLanguage } from "@/components/language/language-context";
import { useWords } from "@/components/language/use-words";
import { Panel } from "@/components/ui";
import { addressInLanguage } from "@/lib/language/english-address";
import { ORGANIZER_COMPETITION_PAGE_WORDS } from "@/lib/language/words/organizer-competition-page-words";

// The guidelines on the organizer's competition page: one line and the way to the full guide.
// The list itself lives on the guide page, so this page stays about editing.
export function CompetitionGuidelinesPanel() {
  const language = useLanguage();
  const words = useWords(ORGANIZER_COMPETITION_PAGE_WORDS).guidelines;
  return (
    <Panel as="section" className="stack-sm" aria-labelledby="competition-guidelines-heading">
      <h3 id="competition-guidelines-heading">{words.heading}</h3>
      <p>
        {words.shortLine}{" "}
        <Link href={addressInLanguage(language, "/panduan#pedoman")}>{words.guideLink}</Link>.
      </p>
    </Panel>
  );
}
