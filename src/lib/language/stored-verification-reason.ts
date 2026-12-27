import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import {
  INSTITUTION_VERIFICATION_WORDS,
  type SystemReasonName,
} from "@/lib/language/words/institution-verification-words";

// The path by organization email stores a code word where every other reason stores a sentence.
const ORGANIZATION_EMAIL_CODE_WORD = "tick_path_a_domain";

// The server stores its own reasons and notes in Indonesian or as that code word, so one is found by
// what is stored. Anything else was typed by a person and stays as stored.
export const storedVerificationReasonIn = (stored: string, language: AppLanguage): string => {
  const indonesianReasons = wordsIn(INSTITUTION_VERIFICATION_WORDS, "id").systemReasons;
  const names = Object.keys(indonesianReasons) as SystemReasonName[];
  const name =
    stored === ORGANIZATION_EMAIL_CODE_WORD
      ? "tickEarnedByOrganizationEmail"
      : names.find((candidate) => indonesianReasons[candidate] === stored);
  if (name === undefined) return stored;
  return wordsIn(INSTITUTION_VERIFICATION_WORDS, language).systemReasons[name];
};
