import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { COMPETITION_GUIDELINE_WORDS } from "@/lib/language/words/competition-guideline-words";

// Pedoman lomba. A staff turn-down of a host check stores the code, so a code never changes.
export const COMPETITION_GUIDELINE_CODES = [
  "kontak-nyata",
  "hadiah-jujur",
  "biaya-jelas",
  "bukan-undian",
  "tanpa-kata-sandi",
  "data-secukupnya",
  "bukan-skema-rekrutmen",
  "tanpa-judi",
  "konten-pantas",
  "identitas-benar",
] as const;

export type CompetitionGuidelineCode = (typeof COMPETITION_GUIDELINE_CODES)[number];

export type CompetitionGuideline = { code: CompetitionGuidelineCode; text: string };

export const competitionGuidelinesIn = (language: AppLanguage): readonly CompetitionGuideline[] => {
  const { texts } = wordsIn(COMPETITION_GUIDELINE_WORDS, language);
  return COMPETITION_GUIDELINE_CODES.map((code) => ({ code, text: texts[code] }));
};

export const COMPETITION_GUIDELINES = competitionGuidelinesIn("id");

export const isCompetitionGuidelineCode = (value: string): value is CompetitionGuidelineCode =>
  (COMPETITION_GUIDELINE_CODES as readonly string[]).includes(value);

// Null for a code the list does not hold.
export const competitionGuidelineTextIn = (code: string, language: AppLanguage): string | null => {
  const guideline = competitionGuidelinesIn(language).find((entry) => entry.code === code);
  return guideline?.text ?? null;
};

export const competitionGuidelineTextOf = (code: string): string | null =>
  competitionGuidelineTextIn(code, "id");
