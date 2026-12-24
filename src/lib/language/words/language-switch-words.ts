import type { AppLanguage } from "../app-languages";
import type { WordsByLanguage } from "../words";

type LanguageSwitchWords = {
  controlName: string;
  optionNames: Record<AppLanguage, string>;
};

export const LANGUAGE_SWITCH_WORDS: WordsByLanguage<LanguageSwitchWords> = {
  id: {
    controlName: "Bahasa",
    optionNames: { id: "Bahasa Indonesia", en: "English" },
  },
  en: {
    controlName: "Language",
    optionNames: { id: "Indonesian", en: "English" },
  },
};
