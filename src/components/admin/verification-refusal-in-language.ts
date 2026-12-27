import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { STAFF_INSTITUTION_WORDS } from "@/lib/language/words/staff-institution-words";

const verificationRefusalsIn = (language: AppLanguage): Record<string, string> =>
  wordsIn(STAFF_INSTITUTION_WORDS, language).list.verificationRefusals;

// The resolver answers in Indonesian, so its sentence is found again by its text.
export const verificationRefusalIn = (sentence: string, language: AppLanguage): string => {
  const indonesian = verificationRefusalsIn("id");
  const key = Object.keys(indonesian).find((candidate) => indonesian[candidate] === sentence);
  if (key === undefined) return sentence;
  return verificationRefusalsIn(language)[key] ?? sentence;
};
