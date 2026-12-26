"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { useSession } from "next-auth/react";
import { useLanguage } from "@/components/language/language-context";
import { useWords } from "@/components/language/use-words";
import { Button, Feedback, FormInput, FormLabel, usePageTransition } from "@/components/ui";
import { useToast } from "@/components/ui/primitives";
import { SIGN_IN_WORDS } from "@/lib/language/words/sign-in-words";
import { TWO_STEP_WORDS } from "@/lib/language/words/two-step-words";
import {
  describeMfaLockout,
  presentMfaError,
  readMfaErrorPayload,
} from "@/lib/mfa/mfa-error-response";
import { sessionFetch } from "@/lib/session/session-fetch";

type MfaChallengeFormProps = {
  callbackUrl: string;
};

type Mode = "totp" | "recovery";

export function MfaChallengeForm({ callbackUrl }: MfaChallengeFormProps) {
  const { data: sessionData, update } = useSession();
  const { addToast, removeToast } = useToast();
  const { begin } = usePageTransition();
  const language = useLanguage();
  const words = useWords(TWO_STEP_WORDS);
  const signInWords = useWords(SIGN_IN_WORDS);
  const [mode, setMode] = useState<Mode>("totp");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [lockoutSeconds, setLockoutSeconds] = useState<number | null>(null);
  const lastToastIdRef = useRef<string | null>(null);

  const expectedUserId = sessionData?.user?.id;

  // One toast at a time. Without this, five wrong codes stack five identical toasts over the submit
  // button and the recovery link — the controls the operator needed next — and repeating the same
  // sentence conveys nothing the first one did not.
  // `durationMs` is threaded through rather than left to the primitive's 5000ms default: a throttle
  // notice must outlive the wait it names, and a platform-degraded notice must not expire at all.
  const showError = (message: string, durationMs?: number) => {
    if (lastToastIdRef.current) {
      removeToast(lastToastIdRef.current);
    }
    lastToastIdRef.current = addToast({
      type: "error",
      message,
      ...(durationMs === undefined ? {} : { duration: durationMs }),
    });
  };

  // The lock clears itself at the moment the server would start accepting codes again, so the notice
  // and the disabled button never outlive the lock they describe.
  useEffect(() => {
    if (lockoutSeconds === null) return;
    const handle = setTimeout(() => setLockoutSeconds(null), lockoutSeconds * 1000);
    return () => clearTimeout(handle);
  }, [lockoutSeconds]);

  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy || !expectedUserId) return;

    const trimmed = code.trim();
    if (mode === "totp" && !/^\d{6}$/.test(trimmed)) {
      showError(words.authenticatorCodeRequired);
      return;
    }
    if (mode === "recovery" && trimmed.length === 0) {
      showError(words.recoveryCodeRequired);
      return;
    }

    setBusy(true);
    try {
      const endpoint = mode === "totp" ? "/api/v1/auth/mfa/challenge" : "/api/v1/auth/mfa/recovery";
      const response = await sessionFetch(expectedUserId, endpoint, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ code: trimmed }),
      });

      if (!response.ok) {
        const payload = await readMfaErrorPayload(response);
        const presentation = presentMfaError(payload, language);

        // A lockout is page state, not a transient one: it holds for fifteen minutes and names the
        // only way out, so it renders as a panel that stays put. A toast that vanishes in five
        // seconds cannot carry either fact. A throttle carries a wait too but is NOT a lockout, so
        // the branch is on the classified presentation rather than on `retryAfterSeconds` alone.
        if (presentation.render === "panel") {
          if (lastToastIdRef.current) {
            removeToast(lastToastIdRef.current);
            lastToastIdRef.current = null;
          }
          setLockoutSeconds(presentation.retryAfterSeconds);
        } else {
          showError(presentation.message, presentation.durationMs);
        }

        setBusy(false);
        return;
      }

      begin(mode === "totp" ? words.verifyingMessage : words.resettingMessage);

      if (mode === "totp") {
        const payload = (await response.json()) as { elevationGrantId: string };
        await update({ mfaElevationGrant: payload.elevationGrantId });
        window.location.assign(callbackUrl);
      } else {
        // Recovery redemption deletes the factor and stamps mfa_invalidated_at server-side — the
        // account is now back in `enrolment_required`. A bare update() forces the session callback
        // to re-run its live DB read, and /auth/mfa/enroll's own guard sends the account to the
        // right place from there; this route hands out no elevation grant to redirect around it.
        await update();
        window.location.assign(`/auth/mfa/enroll?callbackUrl=${encodeURIComponent(callbackUrl)}`);
      }
    } catch {
      showError(words.connectionProblem);
      setBusy(false);
    }
  };

  const locked = lockoutSeconds !== null;

  return (
    <form onSubmit={onSubmit} className="auth-form stack-md">
      <header className="auth-entry-header" data-align="center">
        {/* The heading follows the mode. It sat on the page as a fixed "Masukkan kode verifikasi",
            so switching to recovery left the page telling the operator to do the one thing the form
            in front of them no longer accepted. */}
        <h1>{mode === "totp" ? words.codeHeading : words.recoveryModeName}</h1>
      </header>

      {locked ? (
        <Feedback tone="error">
          <p>{describeMfaLockout(lockoutSeconds, language)}</p>
        </Feedback>
      ) : null}

      {mode === "totp" ? (
        <div className="form-field">
          <FormLabel htmlFor="mfa-challenge-code" required>
            {signInWords.verificationCodeLabel}
          </FormLabel>
          <FormInput
            id="mfa-challenge-code"
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            value={code}
            onChange={(event) => setCode(event.target.value.replace(/\D/g, ""))}
            placeholder="123456"
          />
        </div>
      ) : (
        <div className="form-field">
          <FormLabel htmlFor="mfa-challenge-recovery-code" required>
            {words.recoveryCodeLabel}
          </FormLabel>
          <FormInput
            id="mfa-challenge-recovery-code"
            type="text"
            autoComplete="off"
            value={code}
            onChange={(event) => setCode(event.target.value)}
            placeholder="XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XX"
          />
          <p className="form-help">{words.recoveryCodeConsequence}</p>
        </div>
      )}

      <Button type="submit" loading={busy} disabled={locked} data-testid="mfa-challenge-submit">
        {mode === "totp" ? signInWords.verifyButton : words.recoveryModeName}
      </Button>

      {mode === "totp" ? (
        // A text link, not a `.ui-button`: the label is a question longer than the
        // button label length cap, and `.ui-button > span` is `white-space: nowrap`, so a button carrying it
        // would widen instead of wrap and push the form past the card at 360px. A plain button
        // wraps by default, which fixes the cause instead of trimming the sentence.
        //
        // The question form, not an instruction, on purpose: this is a secondary escape hatch on
        // the one surface where a locked-out operator's last resort is the documented SQL
        // break-glass procedure. Someone who has forgotten they even have recovery codes is better
        // served by a question that helps them recognise their situation than by a label assuming
        // they already know what one is.
        <button
          type="button"
          className="mfa-recovery-link"
          onClick={() => {
            setMode("recovery");
            setCode("");
          }}
        >
          {words.noAuthenticatorLink}
        </button>
      ) : (
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => {
            setMode("totp");
            setCode("");
          }}
        >
          {signInWords.backButton}
        </Button>
      )}
    </form>
  );
}
