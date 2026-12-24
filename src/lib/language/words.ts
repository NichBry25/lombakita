import type { AppLanguage } from "./app-languages";

// Both sides take the same shape, so a key that one language lacks does not compile. A sentence
// that holds a number or a name is a function in both languages, because word order differs.
export type WordsByLanguage<Words> = Record<AppLanguage, Words>;

export function wordsIn<Words>(words: WordsByLanguage<Words>, language: AppLanguage): Words {
  return words[language];
}
