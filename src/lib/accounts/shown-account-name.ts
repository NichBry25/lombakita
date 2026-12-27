import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { DELETED_ACCOUNT_WORDS } from "@/lib/language/words/deleted-account-words";

/** A stored account name as a page shows it. Only the name of a deleted account changes. */
export const shownAccountName = (storedName: string, language: AppLanguage): string => {
  if (storedName !== DELETED_ACCOUNT_WORDS.id.name) return storedName;
  return wordsIn(DELETED_ACCOUNT_WORDS, language).name;
};
