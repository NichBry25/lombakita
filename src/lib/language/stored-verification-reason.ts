import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import {
  INSTITUTION_VERIFICATION_WORDS,
  type SystemReasonName,
} from "@/lib/language/words/institution-verification-words";

// The server stores its own reasons and notes in Indonesian, so one is found by its text. Anything
// else was typed by a person and stays as stored.
export const storedVerificationReasonIn = (stored: string, language: AppLanguage): string => {
  const indonesianReasons = wordsIn(INSTITUTION_VERIFICATION_WORDS, "id").systemReasons;
  const names = Object.keys(indonesianReasons) as SystemReasonName[];
  const name = names.find((candidate) => indonesianReasons[candidate] === stored);
  if (name === undefined) return stored;
  return wordsIn(INSTITUTION_VERIFICATION_WORDS, language).systemReasons[name];
};
