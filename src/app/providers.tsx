"use client";

import { SessionProvider } from "next-auth/react";
import type { ReactNode } from "react";
import { LanguageChangeQuestionProvider } from "@/components/language/language-change-question";
import { LanguageProvider } from "@/components/language/language-context";
import { PageTransitionProvider } from "@/components/ui/page-transition";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import type { AppLanguage } from "@/lib/language/app-languages";

// Root-level next-auth SessionProvider. Required so client components that call
// `useSession()` (e.g. SkipForNowButton, VerifyRoleForm) can refresh the JWT via
// `update()` after the second-role verification flow. The provider does not pass an initial
// session — children call /api/auth/session lazily when they need it.
//
// UIPrimitivesProvider mounts ModalProvider + ToastProvider once at the root.
// All surfaces consume useModal / useToast from @/components/ui/primitives.
//
// LanguageChangeQuestionProvider holds what the page on screen asks before the language changes.
// A page sets it with useLanguageChangeQuestion. The language switch reads it at the press, and
// the follower of the page's language reads it after a move inside the site, unless the move is to
// a page it never draws again.
//
// PageTransitionProvider owns the blocking full-page loading screen shown while an action
// saves and then navigates. Surfaces consume usePageTransition from @/components/ui.
//
// LanguageProvider hands the language of the request to client components, which read it through
// useLanguage.
export function AppProviders({
  children,
  language,
}: {
  children: ReactNode;
  language: AppLanguage;
}) {
  return (
    <LanguageProvider language={language}>
      <SessionProvider>
        <UIPrimitivesProvider>
          <LanguageChangeQuestionProvider>
            <PageTransitionProvider>{children}</PageTransitionProvider>
          </LanguageChangeQuestionProvider>
        </UIPrimitivesProvider>
      </SessionProvider>
    </LanguageProvider>
  );
}
