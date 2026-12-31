import { cookies, headers } from "next/headers";
import type { AppLanguage } from "@/lib/language/app-languages";
import { LANGUAGE_MARK_HEADER } from "@/lib/language/english-address";
import {
  appLanguageOf,
  knownAppLanguageOf,
  LANGUAGE_COOKIE_NAME,
} from "@/lib/language/language-cookie";
import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/language/request-language");

export const readRequestLanguage = async (): Promise<AppLanguage> => {
  const requestHeaders = await headers();
  const cookieStore = await cookies();

  const markedLanguage = knownAppLanguageOf(requestHeaders.get(LANGUAGE_MARK_HEADER));
  if (markedLanguage) return markedLanguage;

  const languageCookie = cookieStore.get(LANGUAGE_COOKIE_NAME);
  return appLanguageOf(languageCookie?.value);
};
