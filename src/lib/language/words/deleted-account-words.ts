import type { WordsByLanguage } from "../words";

// The name a deleted account reads by. The server stores the Indonesian one.
export const DELETED_ACCOUNT_WORDS: WordsByLanguage<{ name: string }> = {
  id: { name: "Akun dihapus" },
  en: { name: "Deleted account" },
};
