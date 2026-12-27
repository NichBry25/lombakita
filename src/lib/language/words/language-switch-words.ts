import type { AppLanguage } from "../app-languages";
import type { WordsByLanguage } from "../words";

type LanguageSwitchWords = {
  controlName: string;
  optionNames: Record<AppLanguage, string>;
  cancelButton: string;
  changeLanguageButton: string;
  gotItButton: string;
};

export const LANGUAGE_SWITCH_WORDS: WordsByLanguage<LanguageSwitchWords> = {
  id: {
    controlName: "Bahasa",
    optionNames: { id: "Bahasa Indonesia", en: "English" },
    cancelButton: "Batal",
    changeLanguageButton: "Ganti bahasa",
    gotItButton: "Mengerti",
  },
  en: {
    controlName: "Language",
    optionNames: { id: "Indonesian", en: "English" },
    cancelButton: "Cancel",
    changeLanguageButton: "Change the language",
    gotItButton: "Got it",
  },
};
