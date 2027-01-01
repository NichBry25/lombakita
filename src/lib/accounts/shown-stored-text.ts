import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { DELETED_ACCOUNT_WORDS } from "@/lib/language/words/deleted-account-words";

/**
 * A stored value as a page shows it. Only a value that is wholly one of the texts a deletion writes
 * changes.
 */
export const shownStoredText = (storedText: string, language: AppLanguage): string => {
  const storedWords = DELETED_ACCOUNT_WORDS.id;
  const keys = Object.keys(storedWords) as (keyof typeof storedWords)[];
  const key = keys.find((candidate) => storedWords[candidate] === storedText);
  if (key === undefined) return storedText;
  return wordsIn(DELETED_ACCOUNT_WORDS, language)[key];
};

/**
 * The one of `storedTexts` that a page in this language shows as `shownText`. Text that none of them
 * is shown as comes back unchanged.
 */
export const storedTextShownAs = (
  shownText: string,
  storedTexts: readonly string[],
  language: AppLanguage,
): string =>
  storedTexts.find((storedText) => shownStoredText(storedText, language) === shownText) ??
  shownText;

/**
 * The ones of `storedTexts` whose shown form in this language holds the typed text, in any letter
 * case. An empty typed text finds none.
 */
export const storedTextsShownHolding = (
  typedText: string,
  storedTexts: readonly string[],
  language: AppLanguage,
): string[] => {
  const needle = typedText.trim().toLowerCase();
  if (needle === "") return [];
  return storedTexts.filter((storedText) =>
    shownStoredText(storedText, language).toLowerCase().includes(needle),
  );
};
