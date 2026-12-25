import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { COMPETITION_PAGE_WORDS } from "@/lib/language/words/competition-page-words";

// Pure utility for team-size display text. Collapsed to a single number when min === max.
export const formatTeamSizeText = (
  min: number | null,
  max: number | null,
  language: AppLanguage,
): string => {
  const words = wordsIn(COMPETITION_PAGE_WORDS, language).teamSize;
  if (min !== null && max !== null) {
    return min === max ? words.exactly(min) : words.range(min, max);
  }
  if (min !== null) return words.atLeast(min);
  if (max !== null) return words.atMost(max);
  return "";
};
