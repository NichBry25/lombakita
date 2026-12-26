import { cookies, headers } from "next/headers";
import { DEFAULT_APP_LANGUAGE, type AppLanguage } from "@/lib/language/app-languages";
import { LANGUAGE_MARK_HEADER } from "@/lib/language/english-address";
import { areEnglishAddressesOpen } from "@/lib/language/english-address-gate";
import {
  appLanguageOf,
  knownAppLanguageOf,
  LANGUAGE_COOKIE_NAME,
} from "@/lib/language/language-cookie";
import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/language/request-language");

export const readRequestLanguage = async (): Promise<AppLanguage> => {
  // Both are read ahead of the gate so that every page is drawn per request, never at build time.
  const requestHeaders = await headers();
  const cookieStore = await cookies();
  if (!areEnglishAddressesOpen()) return DEFAULT_APP_LANGUAGE;

  const markedLanguage = knownAppLanguageOf(requestHeaders.get(LANGUAGE_MARK_HEADER));
  if (markedLanguage) return markedLanguage;

  const languageCookie = cookieStore.get(LANGUAGE_COOKIE_NAME);
  return appLanguageOf(languageCookie?.value);
};
