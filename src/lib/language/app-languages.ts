// The languages the site can be read in. The first one is the language of an account that has not chosen.
export const APP_LANGUAGES = ["id", "en"] as const;

export type AppLanguage = (typeof APP_LANGUAGES)[number];

export const DEFAULT_APP_LANGUAGE: AppLanguage = "id";
