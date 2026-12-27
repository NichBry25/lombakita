import NextAuth, { type NextAuthOptions } from "next-auth";
import type { NextRequest } from "next/server";
import type { AppLanguage } from "@/lib/language/app-languages";
import { languageCookieTextOf } from "@/lib/language/language-cookie";
import { authOptions } from "@/server/auth/auth.config";
import { readSavedLanguageForBrowser } from "@/server/auth/sign-in-language";

type AuthRouteContext = { params: Promise<{ nextauth: string[] }> };

// The language cookie is added to the finished answer, never through cookies() of next/headers:
// that makes Next rewrite every cookie of the sign-in library, which changes some and can fail.
const handler = async (request: NextRequest, context: AuthRouteContext): Promise<Response> => {
  let savedLanguage: AppLanguage | undefined;
  const optionsOfThisRequest: NextAuthOptions = {
    ...authOptions,
    events: {
      ...authOptions.events,
      async signIn(message) {
        await authOptions.events?.signIn?.(message);
        savedLanguage = await readSavedLanguageForBrowser(message.user.id);
      },
    },
  };

  const response: Response = await NextAuth(request, context, optionsOfThisRequest);
  if (savedLanguage) {
    response.headers.append("Set-Cookie", languageCookieTextOf(savedLanguage));
  }
  return response;
};

export { handler as GET, handler as POST };
