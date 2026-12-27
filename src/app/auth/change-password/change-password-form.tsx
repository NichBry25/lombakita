"use client";

import { useEffect, useState, type FormEvent } from "react";
import { signOut } from "next-auth/react";
import { useLanguage } from "@/components/language/language-context";
import { useWords } from "@/components/language/use-words";
import { Button, Feedback, FormLabel, PasswordField, usePageTransition } from "@/components/ui";
import { useToast } from "@/components/ui/primitives";
import { NewPasswordFields, validateNewPassword } from "@/components/auth/new-password-fields";
import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { PASSWORD_WORDS } from "@/lib/language/words/password-words";
import { SIGN_IN_WORDS } from "@/lib/language/words/sign-in-words";
import {
  readErrorCode,
  resolveSessionMismatchMessage,
  sessionFetch,
} from "@/lib/session/session-fetch";

// `null` seconds is a limit whose wait the server did not report: the panel names no number, the
// submit stays enabled, and the next submit attempt clears the panel.
type Lockout = { seconds: number | null };

const describeLockout = (lockout: Lockout, language: AppLanguage): string => {
  const words = wordsIn(PASSWORD_WORDS, language);
  return lockout.seconds === null
    ? words.lockedOut
    : words.lockedOutForMinutes(Math.ceil(lockout.seconds / 60));
};

const parseRetryAfterSeconds = (header: string | null): number | null => {
  const seconds = header === null ? Number.NaN : Number.parseInt(header, 10);
  return Number.isFinite(seconds) && seconds > 0 ? seconds : null;
};

const messageForRefusal = (code: string | null, language: AppLanguage): string => {
  const words = wordsIn(PASSWORD_WORDS, language);
  if (code === "invalid_current_password") return words.wrongCurrentPassword;
  if (code === "invalid_password") return wordsIn(SIGN_IN_WORDS, language).passwordLength;
  if (code === "password_not_set") return words.refusals.password_not_set;
  return resolveSessionMismatchMessage(code, words.somethingWentWrong, language);
};

type ChangePasswordFormProps = {
  expectedUserId: string;
};

export function ChangePasswordForm({ expectedUserId }: ChangePasswordFormProps) {
  const { addToast } = useToast();
  const { begin } = usePageTransition();
  const language = useLanguage();
  const words = useWords(PASSWORD_WORDS);
  const signInWords = useWords(SIGN_IN_WORDS);
  const [currentPassword, setCurrentPassword] = useState("");
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [busy, setBusy] = useState(false);
  const [lockout, setLockout] = useState<Lockout | null>(null);

  const lockoutSeconds = lockout?.seconds ?? null;

  // The panel and the disabled submit end at the moment the server would accept guesses again.
  useEffect(() => {
    if (lockoutSeconds === null) return;
    const handle = setTimeout(() => setLockout(null), lockoutSeconds * 1000);
    return () => clearTimeout(handle);
  }, [lockoutSeconds]);

  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;

    setLockout(null);

    const problem = validateNewPassword(password, confirmation, language);
    if (problem) {
      addToast({ type: "error", message: problem });
      return;
    }

    setBusy(true);
    try {
      const response = await sessionFetch(expectedUserId, "/api/v1/auth/password/change", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ currentPassword, newPassword: password }),
      });

      if (response.ok) {
        begin(words.signingOutMessage);
        await signOut({ callbackUrl: "/auth/login?passwordChanged=1" });
        return;
      }

      if (response.status === 429) {
        setLockout({ seconds: parseRetryAfterSeconds(response.headers.get("Retry-After")) });
      } else if (response.status === 503) {
        addToast({ type: "error", message: words.serviceUnavailable });
      } else {
        const code = await readErrorCode(response);
        addToast({ type: "error", message: messageForRefusal(code, language) });
      }
      setBusy(false);
    } catch {
      addToast({ type: "error", message: signInWords.connectionProblem });
      setBusy(false);
    }
  };

  return (
    <form onSubmit={onSubmit} className="auth-form stack-md">
      <header className="auth-entry-header" data-align="center">
        <h1>{words.changePassword}</h1>
      </header>

      {lockout ? (
        <Feedback tone="error">
          <p>{describeLockout(lockout, language)}</p>
        </Feedback>
      ) : null}

      <div className="form-field">
        <FormLabel htmlFor="change-current-password" required>
          {words.currentPasswordLabel}
        </FormLabel>
        <PasswordField
          id="change-current-password"
          name="currentPassword"
          autoComplete="current-password"
          required
          value={currentPassword}
          onChange={(event) => setCurrentPassword(event.target.value)}
        />
      </div>

      <NewPasswordFields
        idPrefix="change"
        password={password}
        confirmation={confirmation}
        onPasswordChange={setPassword}
        onConfirmationChange={setConfirmation}
      />

      <Button type="submit" loading={busy} disabled={lockoutSeconds !== null}>
        {words.changePassword}
      </Button>
    </form>
  );
}
