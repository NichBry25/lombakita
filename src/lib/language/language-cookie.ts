import { APP_LANGUAGES, DEFAULT_APP_LANGUAGE, type AppLanguage } from "./app-languages";

export const LANGUAGE_COOKIE_NAME = "lombakita-language";
export const LANGUAGE_COOKIE_MAX_AGE_SECONDS = 31536000;

// What every writer of the cookie gives it beside its name and value.
export const LANGUAGE_COOKIE_ATTRIBUTES = {
  path: "/",
  maxAge: LANGUAGE_COOKIE_MAX_AGE_SECONDS,
  sameSite: "lax",
} as const;

const SAME_SITE_TEXTS = { lax: "Lax" } as const;

// The whole cookie, as the browser is given it by the switch and by the proxy.
export function languageCookieTextOf(language: AppLanguage): string {
  const { path, maxAge, sameSite } = LANGUAGE_COOKIE_ATTRIBUTES;
  return [
    `${LANGUAGE_COOKIE_NAME}=${language}`,
    `path=${path}`,
    `max-age=${maxAge}`,
    `SameSite=${SAME_SITE_TEXTS[sameSite]}`,
  ].join("; ");
}

export function knownAppLanguageOf(value: string | null | undefined): AppLanguage | undefined {
  return APP_LANGUAGES.find((appLanguage) => appLanguage === value);
}

export function appLanguageOf(value: string | undefined): AppLanguage {
  return knownAppLanguageOf(value) ?? DEFAULT_APP_LANGUAGE;
}

// Takes the text of every cookie, as the browser holds it. Undefined when the language cookie is
// absent or names no known language.
export function languageNamedInCookies(cookieText: string): AppLanguage | undefined {
  const namePrefix = `${LANGUAGE_COOKIE_NAME}=`;
  const languagePair = cookieText.split("; ").find((pair) => pair.startsWith(namePrefix));
  return knownAppLanguageOf(languagePair?.slice(namePrefix.length));
}
