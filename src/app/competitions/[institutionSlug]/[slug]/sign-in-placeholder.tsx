import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { COMPETITION_REPOST_WORDS } from "@/lib/language/words/competition-repost-words";

export const SIGN_IN_PLACEHOLDER_FILLER = COMPETITION_REPOST_WORDS.id.placeholderFiller;

// The filler is fixed text in each language and takes no value of the competition, so nothing
// DEC-0348 hides reaches the page.
export function SignInPlaceholder({ language }: { language: AppLanguage }) {
  const words = wordsIn(COMPETITION_REPOST_WORDS, language);
  return (
    <span className="sign-in-placeholder">
      <span className="sign-in-placeholder-filler" aria-hidden="true">
        {words.placeholderFiller}
      </span>
    </span>
  );
}
