"use client";

import { useState, type FormEvent } from "react";
import { useLanguage } from "@/components/language/language-context";
import { useWords } from "@/components/language/use-words";
import { Button, usePageTransition } from "@/components/ui";
import { useToast } from "@/components/ui/primitives";
import { NewPasswordFields, validateNewPassword } from "@/components/auth/new-password-fields";
import { PASSWORD_WORDS } from "@/lib/language/words/password-words";
import { SIGN_IN_WORDS } from "@/lib/language/words/sign-in-words";
import { ResetLinkErrorState } from "./reset-link-error-state";

const DEAD_LINK_CODES = ["password_reset_token_invalid", "password_reset_token_expired"];

type ResetPasswordFormProps = {
  token: string;
};

export function ResetPasswordForm({ token }: ResetPasswordFormProps) {
  const { addToast } = useToast();
  const { begin } = usePageTransition();
  const language = useLanguage();
  const words = useWords(PASSWORD_WORDS);
  const signInWords = useWords(SIGN_IN_WORDS);
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [busy, setBusy] = useState(false);
  const [linkIsDead, setLinkIsDead] = useState(false);

  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;

    const problem = validateNewPassword(password, confirmation, language);
    if (problem) {
      addToast({ type: "error", message: problem });
      return;
    }

    setBusy(true);
    try {
      const response = await fetch("/api/v1/auth/password-reset/confirm", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token, password }),
      });

      if (response.ok) {
        begin(words.savingMessage);
        window.location.assign("/auth/login?passwordChanged=1");
        return;
      }

      const payload = (await response.json().catch(() => null)) as {
        error?: { code?: string };
      } | null;
      const code = payload?.error?.code ?? "";

      if (DEAD_LINK_CODES.includes(code)) {
        setLinkIsDead(true);
        return;
      }

      const message =
        code === "invalid_password" ? signInWords.passwordLength : words.somethingWentWrong;
      addToast({ type: "error", message });
      setBusy(false);
    } catch {
      addToast({ type: "error", message: signInWords.connectionProblem });
      setBusy(false);
    }
  };

  if (linkIsDead) {
    return <ResetLinkErrorState title={words.expiredResetLinkHeading} />;
  }

  return (
    <form onSubmit={onSubmit} className="auth-form stack-md">
      <header className="auth-entry-header" data-align="center">
        <h1>{words.newPasswordHeading}</h1>
      </header>

      <NewPasswordFields
        idPrefix="reset"
        password={password}
        confirmation={confirmation}
        onPasswordChange={setPassword}
        onConfirmationChange={setConfirmation}
      />

      <Button type="submit" loading={busy}>
        {words.saveNewPasswordButton}
      </Button>
    </form>
  );
}
