import type { Metadata } from "next";
import { AuthPageFrame } from "@/components/auth/auth-page-frame";
import { ButtonLink, Icon } from "@/components/ui";
import { wordsIn } from "@/lib/language/words";
import { AUTH_PAGE_TITLE_WORDS } from "@/lib/language/words/auth-page-title-words";
import { EMAIL_NOTICE_WORDS } from "@/lib/language/words/email-notice-words";
import { readRequestLanguage } from "@/server/language/request-language";

export async function generateMetadata(): Promise<Metadata> {
  const language = await readRequestLanguage();
  const words = wordsIn(AUTH_PAGE_TITLE_WORDS, language);
  return { title: words.emailVerification };
}

export default async function VerifyEmailPage() {
  const language = await readRequestLanguage();
  const { oldVerificationLink } = wordsIn(EMAIL_NOTICE_WORDS, language);

  return (
    <AuthPageFrame>
      <div className="auth-state auth-state-centered stack-md">
        <span className="auth-state-icon" aria-hidden="true">
          <Icon name="info" size="lg" />
        </span>
        <div className="stack-xs">
          <h1>{oldVerificationLink.heading}</h1>
          <p>{oldVerificationLink.explanation}</p>
        </div>
        <ButtonLink href="/auth/login" variant="primary">
          {oldVerificationLink.signInButton}
        </ButtonLink>
      </div>
    </AuthPageFrame>
  );
}
