import { NextResponse } from "next/server";
import type { AppLanguage } from "@/lib/language/app-languages";
import { knownAppLanguageOf } from "@/lib/language/language-cookie";
import { saveAccountLanguage } from "@/server/accounts/account-language-service";
import { assertSessionMatchesExpectedUser } from "@/server/auth/access-core";
import { withApiAuth } from "@/server/auth/api-guard";
import { ACCOUNT_LANGUAGE_RATE_LIMIT } from "@/server/auth/rate-limit-constants";
import { assertAccountBudgetAllows } from "@/server/redis/account-rate-limit";

// Undefined when the body is no JSON, no object or names no known language.
const readChosenLanguage = async (request: Request): Promise<AppLanguage | undefined> => {
  const body: unknown = await request.json().catch(() => undefined);
  if (typeof body !== "object" || body === null || !("language" in body)) return undefined;
  if (typeof body.language !== "string") return undefined;
  return knownAppLanguageOf(body.language);
};

// PUT /api/v1/users/me/language
// Saves the language of the calling account. The body never names an account.
export const PUT = withApiAuth(async (request, session) => {
  assertSessionMatchesExpectedUser(request, session);
  const refusal = await assertAccountBudgetAllows(ACCOUNT_LANGUAGE_RATE_LIMIT, session.user.id);
  if (refusal) return refusal;

  const language = await readChosenLanguage(request);
  if (!language) {
    return NextResponse.json(
      {
        error: {
          code: "account_language_invalid",
          message: "The body must name a known language",
        },
      },
      { status: 400 },
    );
  }

  await saveAccountLanguage(session.user.id, language);
  return NextResponse.json({ ok: true });
});
