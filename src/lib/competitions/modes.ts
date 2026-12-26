// Single source of truth for competition mode display labels. Client-safe (the `import type`
// is erased at compile time). Labels are capitalized per the single-word display rule.
import type { CompetitionMode } from "@/server/db/schema";
import { DEFAULT_APP_LANGUAGE, type AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { COMPETITION_LABEL_WORDS } from "@/lib/language/words/competition-label-words";
import { formatDisplayToken } from "@/lib/text/capitalize";

export const COMPETITION_MODE_LABELS: Record<CompetitionMode, string> =
  COMPETITION_LABEL_WORDS.id.mode;

export const COMPETITION_MODE_VALUES: readonly CompetitionMode[] = ["individual", "team", "both"];

export type CompetitionModeOption = { value: CompetitionMode; label: string };

export const COMPETITION_MODE_OPTIONS: readonly CompetitionModeOption[] =
  COMPETITION_MODE_VALUES.map((value) => ({ value, label: COMPETITION_MODE_LABELS[value] }));

export const getCompetitionModeLabel = (
  value: string | null | undefined,
  language: AppLanguage = DEFAULT_APP_LANGUAGE,
): string => {
  if (!value) return "";
  const labels = wordsIn(COMPETITION_LABEL_WORDS, language).mode;
  return labels[value as CompetitionMode] ?? formatDisplayToken(value);
};
