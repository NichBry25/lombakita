import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AuthPageFrame } from "@/components/auth/auth-page-frame";
import { ButtonLink, Icon } from "@/components/ui";
import { isOperationalRole } from "@/lib/access/roles";
import { wordsIn } from "@/lib/language/words";
import { AUTH_PAGE_TITLE_WORDS } from "@/lib/language/words/auth-page-title-words";
import { PASSWORD_WORDS } from "@/lib/language/words/password-words";
import { SIGN_IN_WORDS } from "@/lib/language/words/sign-in-words";
import { requireActiveSessionPage } from "@/server/auth/page-guard";
import { accountHasPassword } from "@/server/auth/password-reset";
import { readRequestLanguage } from "@/server/language/request-language";
import { ChangePasswordForm } from "./change-password-form";

export async function generateMetadata(): Promise<Metadata> {
  const language = await readRequestLanguage();
  const words = wordsIn(AUTH_PAGE_TITLE_WORDS, language);
  return { title: words.changePassword };
}

const CHANGE_PASSWORD_PATH = "/auth/change-password";

// Does not go through requireRolePage: any signed-in account may change its own password, and the
// MFA gate for operational roles is applied here by hand so the challenge can send them back.
export default async function ChangePasswordPage() {
  const session = await requireActiveSessionPage({ callbackPath: CHANGE_PASSWORD_PATH });

  if (isOperationalRole(session.user.role) && session.user.mfaStatus !== "satisfied") {
    redirect(`/auth/mfa/challenge?callbackUrl=${encodeURIComponent(CHANGE_PASSWORD_PATH)}`);
  }

  const hasPassword = await accountHasPassword(session.user.id);
  const language = await readRequestLanguage();
  const words = wordsIn(PASSWORD_WORDS, language);
  const signInWords = wordsIn(SIGN_IN_WORDS, language);

  return (
    <AuthPageFrame>
      {hasPassword ? (
        <ChangePasswordForm expectedUserId={session.user.id} />
      ) : (
        <div className="auth-state auth-state-centered stack-md">
          <span className="auth-state-icon" aria-hidden="true">
            <Icon name="info" size="lg" />
          </span>
          <div className="stack-xs">
            <h1>{words.googleAccountHeading}</h1>
            <p>{words.noPasswordNotice(signInWords.googleButton)}</p>
          </div>
          <ButtonLink href="/" variant="outline">
            {signInWords.backButton}
          </ButtonLink>
        </div>
      )}
    </AuthPageFrame>
  );
}
