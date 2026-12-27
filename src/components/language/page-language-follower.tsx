"use client";

import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef } from "react";
import { DEFAULT_APP_LANGUAGE, type AppLanguage } from "@/lib/language/app-languages";
import { isEnglishAddress } from "@/lib/language/english-address";
import { languageNamedInCookies } from "@/lib/language/language-cookie";
import { useReadLanguageChangeQuestion } from "./language-change-question";
import { useLanguage } from "./language-context";

// This page makes a new key at every drawing, and its loading screen stands before its form can set
// a question. So it is never drawn again.
const TWO_STEP_SETUP_PATH = "/auth/mfa/enroll";

// The rule of the proxy and of the request language, as far as the browser can ask it.
function languageOfPageAt(path: string): AppLanguage {
  if (isEnglishAddress(path)) return "en";
  return languageNamedInCookies(document.cookie) ?? DEFAULT_APP_LANGUAGE;
}

// A move inside the site keeps the root layout, and with it the language it was drawn in, while the
// new page can be in the other one. This rebuilds such a page, so that both are in one language.
export function PageLanguageFollower() {
  const router = useRouter();
  // Only says that a move happened: behind the proxy's rewrite it can differ from the address.
  const routerPath = usePathname();
  const drawnLanguage = useLanguage();
  const readLanguageChangeQuestion = useReadLanguageChangeQuestion();
  // Each move is compared once, so that a page whose language cannot follow never loops.
  const comparedRouterPathRef = useRef(routerPath);

  useEffect(() => {
    // The first page of a document came from the server in its own language.
    if (routerPath === comparedRouterPathRef.current) return;
    comparedRouterPathRef.current = routerPath;

    if (window.location.pathname === TWO_STEP_SETUP_PATH) return;
    if (languageOfPageAt(window.location.pathname) === drawnLanguage) return;
    // The page holds something that a rebuild would lose.
    if (readLanguageChangeQuestion() !== null) return;

    router.refresh();
  }, [routerPath, drawnLanguage, readLanguageChangeQuestion, router]);

  return null;
}
