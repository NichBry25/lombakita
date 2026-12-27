import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { COMPETITION_FIELD_WORDS } from "@/lib/language/words/competition-field-words";
import { formatDisplayToken } from "@/lib/text/capitalize";

export const competitionFieldLabelIn = (field: string, language: AppLanguage): string => {
  const labels: Record<string, string> = wordsIn(COMPETITION_FIELD_WORDS, language).competition;
  return labels[field] ?? formatDisplayToken(field);
};

// Takes no language, so it can be handed to `map` as it stands.
export const getCompetitionFieldLabel = (field: string): string =>
  competitionFieldLabelIn(field, "id");
