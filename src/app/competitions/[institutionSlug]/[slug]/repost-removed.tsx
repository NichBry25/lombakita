import { ButtonLink } from "@/components/ui";
import type { AppLanguage } from "@/lib/language/app-languages";
import { addressInLanguage } from "@/lib/language/english-address";
import { wordsIn } from "@/lib/language/words";
import { COMPETITION_REPOST_WORDS } from "@/lib/language/words/competition-repost-words";

// What a taken-down repost answers at its old address. It names nothing of the repost.
export function RepostRemoved({ language }: { language: AppLanguage }) {
  const words = wordsIn(COMPETITION_REPOST_WORDS, language);
  return (
    <main>
      <section className="page-shell stack-md">
        <h1>{words.removedHeading}</h1>
        <div>
          <ButtonLink href={addressInLanguage(language, "/competitions")} variant="primary">
            {words.seeOtherCompetitions}
          </ButtonLink>
        </div>
      </section>
    </main>
  );
}
