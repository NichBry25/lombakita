import { competitionGuidelinesIn } from "@/lib/competitions/competition-guidelines";
import type { AppLanguage } from "@/lib/language/app-languages";
import { COMPETITION_GUIDELINE_WORDS } from "@/lib/language/words/competition-guideline-words";

export const COMPETITION_GUIDELINES_INTRO = COMPETITION_GUIDELINE_WORDS.id.intro;

export function CompetitionGuidelinesList({ language }: { language: AppLanguage }) {
  const guidelines = competitionGuidelinesIn(language);

  return (
    <ol className="document-list prose-list">
      {guidelines.map((guideline) => (
        <li key={guideline.code}>{guideline.text}</li>
      ))}
    </ol>
  );
}
