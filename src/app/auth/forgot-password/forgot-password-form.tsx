"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useWords } from "@/components/language/use-words";
import { Button, ButtonLink, FormInput, FormLabel, Icon } from "@/components/ui";
import { useToast } from "@/components/ui/primitives";
import { COMPANY } from "@/config/company";
import { PASSWORD_WORDS } from "@/lib/language/words/password-words";
import { SIGN_IN_WORDS } from "@/lib/language/words/sign-in-words";

const RESEND_COOLDOWN_SECONDS = 60;

type ForgotPasswordFormProps = {
  initialEmail: string;
};

export function ForgotPasswordForm({ initialEmail }: ForgotPasswordFormProps) {
  const { addToast } = useToast();
  const words = useWords(PASSWORD_WORDS);
  const signInWords = useWords(SIGN_IN_WORDS);
  const [email, setEmail] = useState(initialEmail);
  const [busy, setBusy] = useState(false);
  const [lastSentAt, setLastSentAt] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());

  const secondsUntilResend =
    lastSentAt === null
      ? 0
      : Math.max(0, Math.ceil((lastSentAt + RESEND_COOLDOWN_SECONDS * 1000 - now) / 1000));

  useEffect(() => {
    if (secondsUntilResend <= 0) return;
    const handle = setTimeout(() => setNow(Date.now()), 1000);
    return () => clearTimeout(handle);
  }, [secondsUntilResend, now]);

  const requestLink = async (): Promise<void> => {
    if (busy) return;
    setBusy(true);

    try {
      const response = await fetch("/api/v1/auth/password-reset/request", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: email.trim() }),
      });

      if (response.status === 429) {
        addToast({ type: "error", message: words.tooManyResetRequests });
      } else if (response.status === 400) {
        addToast({ type: "error", message: signInWords.invalidEmail });
      } else if (!response.ok) {
        addToast({ type: "error", message: words.somethingWentWrong });
      } else {
        const sentAt = Date.now();
        setNow(sentAt);
        setLastSentAt(sentAt);
      }
    } catch {
      addToast({ type: "error", message: signInWords.connectionProblem });
    } finally {
      setBusy(false);
    }
  };

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void requestLink();
  };

  if (lastSentAt !== null) {
    const resendWait = words.resendWait(secondsUntilResend);

    return (
      <div className="auth-state auth-state-centered stack-md">
        <span className="auth-state-icon" aria-hidden="true">
          <Icon name="check" size="lg" />
        </span>
        <div className="stack-xs">
          <h1>{words.checkEmailHeading}</h1>
          <p>
            {words.resetLinkSentNotice.beforeAddress}
            <a href={`mailto:${COMPANY.supportEmail}`}>{COMPANY.supportEmail}</a>
            {words.resetLinkSentNotice.afterAddress}
          </p>
        </div>
        <Button
          type="button"
          variant="outline"
          loading={busy}
          disabled={secondsUntilResend > 0}
          onClick={() => void requestLink()}
        >
          {secondsUntilResend > 0 ? (
            <>
              {resendWait.beforeSeconds}
              <span className="data-text">{secondsUntilResend}</span>
              {resendWait.afterSeconds}
            </>
          ) : (
            words.resendButton
          )}
        </Button>
        <ButtonLink href="/auth/login" variant="link">
          {signInWords.backToSignInButton}
        </ButtonLink>
      </div>
    );
  }

  return (
    <form onSubmit={onSubmit} className="auth-form stack-md">
      <header className="auth-entry-header" data-align="center">
        <h1>{words.resetPasswordHeading}</h1>
        <p>{words.resetPasswordIntro}</p>
      </header>

      <div className="form-field">
        <FormLabel htmlFor="forgot-password-email" required>
          Email
        </FormLabel>
        <FormInput
          id="forgot-password-email"
          name="email"
          type="email"
          autoComplete="email"
          required
          value={email}
          onChange={(event) => setEmail(event.target.value)}
        />
      </div>

      <Button type="submit" loading={busy}>
        {words.sendResetLinkButton}
      </Button>
      <ButtonLink href="/auth/login" variant="link">
        {signInWords.backToSignInButton}
      </ButtonLink>
    </form>
  );
}
