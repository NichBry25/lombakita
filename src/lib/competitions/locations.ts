// Single source of truth for where a competition takes place: labels and order.
// Client-safe (the `import type` is erased at compile time).
import { DEFAULT_APP_LANGUAGE, type AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { COMPETITION_LABEL_WORDS } from "@/lib/language/words/competition-label-words";
import type { CompetitionLocation } from "@/server/db/schema";

export const COMPETITION_LOCATION_LABELS: Record<CompetitionLocation, string> =
  COMPETITION_LABEL_WORDS.id.location;

export const COMPETITION_LOCATION_VALUES: readonly CompetitionLocation[] = [
  "online",
  "offline",
  "hybrid",
];

export type CompetitionLocationOption = { value: CompetitionLocation; label: string };

export const competitionLocationOptionsIn = (
  language: AppLanguage,
): CompetitionLocationOption[] => {
  const labels = wordsIn(COMPETITION_LABEL_WORDS, language).location;
  return COMPETITION_LOCATION_VALUES.map((value) => ({ value, label: labels[value] }));
};

export const COMPETITION_LOCATION_OPTIONS: readonly CompetitionLocationOption[] =
  competitionLocationOptionsIn("id");

export const isCompetitionLocation = (value: unknown): value is CompetitionLocation =>
  typeof value === "string" && (COMPETITION_LOCATION_VALUES as readonly string[]).includes(value);

export const getCompetitionLocationLabel = (
  value: string | null | undefined,
  language: AppLanguage = DEFAULT_APP_LANGUAGE,
): string => {
  if (!isCompetitionLocation(value)) return "";
  return wordsIn(COMPETITION_LABEL_WORDS, language).location[value];
};
