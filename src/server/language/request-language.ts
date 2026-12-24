import { cookies } from "next/headers";
import type { AppLanguage } from "@/lib/language/app-languages";
import { appLanguageOf, LANGUAGE_COOKIE_NAME } from "@/lib/language/language-cookie";
import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/language/request-language");

export const readRequestLanguage = async (): Promise<AppLanguage> => {
  const cookieStore = await cookies();
  const languageCookie = cookieStore.get(LANGUAGE_COOKIE_NAME);
  return appLanguageOf(languageCookie?.value);
};
