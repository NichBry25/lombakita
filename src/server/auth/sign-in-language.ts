import type { AppLanguage } from "@/lib/language/app-languages";
import { areEnglishAddressesOpen } from "@/lib/language/english-address-gate";
import { readAccountLanguage } from "@/server/accounts/account-language-service";
import { reportUnexpectedError } from "@/server/observability/report-unexpected-error";
import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/auth/sign-in-language");

// The language the browser of a sign-in is given. Undefined while English is closed, for no account
// and after a failed read, which is reported and never thrown so it cannot stop a sign-in.
export const readSavedLanguageForBrowser = async (
  userId: string,
): Promise<AppLanguage | undefined> => {
  if (!areEnglishAddressesOpen()) return undefined;

  try {
    return await readAccountLanguage(userId);
  } catch (error) {
    reportUnexpectedError("sign-in language", error);
    return undefined;
  }
};
