import { APP_LANGUAGES, DEFAULT_APP_LANGUAGE, type AppLanguage } from "./app-languages";

export const LANGUAGE_COOKIE_NAME = "lombakita-language";
export const LANGUAGE_COOKIE_MAX_AGE_SECONDS = 31536000;

export function appLanguageOf(value: string | undefined): AppLanguage {
  const knownLanguage = APP_LANGUAGES.find((appLanguage) => appLanguage === value);
  return knownLanguage ?? DEFAULT_APP_LANGUAGE;
}
