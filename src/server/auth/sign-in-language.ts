import { cookies } from "next/headers";
import { areEnglishAddressesOpen } from "@/lib/language/english-address-gate";
import { LANGUAGE_COOKIE_ATTRIBUTES, LANGUAGE_COOKIE_NAME } from "@/lib/language/language-cookie";
import { readAccountLanguage } from "@/server/accounts/account-language-service";
import { reportUnexpectedError } from "@/server/observability/report-unexpected-error";
import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/auth/sign-in-language");

// Sets the language cookie of this request's answer to the saved language of the account. A failure
// is reported and never thrown, so it cannot stop a sign-in.
export const giveBrowserSavedLanguageOf = async (userId: string): Promise<void> => {
  if (!areEnglishAddressesOpen()) return;

  try {
    const language = await readAccountLanguage(userId);
    if (!language) return;

    const cookieStore = await cookies();
    // Not httpOnly: the language switch reads this cookie.
    cookieStore.set(LANGUAGE_COOKIE_NAME, language, LANGUAGE_COOKIE_ATTRIBUTES);
  } catch (error) {
    reportUnexpectedError("sign-in language", error);
  }
};
