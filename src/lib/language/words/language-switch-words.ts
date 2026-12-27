import type { AppLanguage } from "../app-languages";
import type { WordsByLanguage } from "../words";

type LanguageSwitchWords = {
  controlName: string;
  optionNames: Record<AppLanguage, string>;
  cancelButton: string;
  changeLanguageButton: string;
  gotItButton: string;
  // The title of the question that a page asks before the language changes.
  pageQuestionTitle: string;
  twoStepSetupQuestionTitle: string;
  twoStepSetupQuestionBody: string;
};

export const LANGUAGE_SWITCH_WORDS: WordsByLanguage<LanguageSwitchWords> = {
  id: {
    controlName: "Bahasa",
    optionNames: { id: "Bahasa Indonesia", en: "English" },
    cancelButton: "Batal",
    changeLanguageButton: "Ganti bahasa",
    gotItButton: "Mengerti",
    pageQuestionTitle: "Ganti bahasa sekarang?",
    twoStepSetupQuestionTitle: "Bahasa belum dapat diganti",
    twoStepSetupQuestionBody: "Selesaikan verifikasi dua langkah dulu, lalu ganti bahasa.",
  },
  en: {
    controlName: "Language",
    optionNames: { id: "Indonesian", en: "English" },
    cancelButton: "Cancel",
    changeLanguageButton: "Change the language",
    gotItButton: "Got it",
    pageQuestionTitle: "Change the language now?",
    twoStepSetupQuestionTitle: "You cannot change the language yet",
    twoStepSetupQuestionBody:
      "Finish setting up two-step verification first, then change the language.",
  },
};
