"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { Button, Feedback, FormInput, FormLabel, IconButton } from "@/components/ui";
import { useToast } from "@/components/ui/primitives";
import { useLanguage } from "@/components/language/language-context";
import { errorMessageFor } from "@/lib/errors/error-copy";
import type { AppLanguage } from "@/lib/language/app-languages";
import { addressInLanguage } from "@/lib/language/english-address";
import {
  CODE_CHECK_UNAVAILABLE_MESSAGE,
  CODE_LOCKED_MESSAGE,
  DOMAIN_TRY_LIMIT_MESSAGE,
} from "@/lib/host-trust/organization-email-messages";
import { wordsIn } from "@/lib/language/words";
import { ORGANIZATION_EMAIL_WORDS } from "@/lib/language/words/organization-email-words";
import { sessionFetch } from "@/lib/session/session-fetch";

const CODE_URL = "/api/v1/me/organization-email/code";
const CONFIRM_URL = "/api/v1/me/organization-email/confirm";

// The code route refuses a second code to the same address within 60 seconds.
const RESEND_COOLDOWN_SECONDS = 60;

// organization_email_code_locked has three causes and the server's Indonesian sentence names the one
// that applies. Only a sentence matched here is shown, so no other server text reaches the page.
const lockedSentenceOf = (serverMessage: string, language: AppLanguage): string | null => {
  const words = wordsIn(ORGANIZATION_EMAIL_WORDS, language);
  if (serverMessage === CODE_LOCKED_MESSAGE) return words.refusals.organization_email_code_locked;
  if (serverMessage === DOMAIN_TRY_LIMIT_MESSAGE) return words.domainTryLimit;
  if (serverMessage === CODE_CHECK_UNAVAILABLE_MESSAGE) return words.codeCheckUnavailable;
  return null;
};

type Refusal = {
  code?: string;
  message?: string;
  details?: { retryAfterSeconds?: number; attemptsLeft?: number };
};

const refusalSentence = (
  refusal: Refusal | undefined,
  fallback: string,
  language: AppLanguage,
): string => {
  const words = wordsIn(ORGANIZATION_EMAIL_WORDS, language);
  const retryAfterSeconds = refusal?.details?.retryAfterSeconds;
  if (refusal?.code === "organization_email_resend_too_soon" && retryAfterSeconds !== undefined) {
    return words.resendTooSoon(retryAfterSeconds);
  }
  const attemptsLeft = refusal?.details?.attemptsLeft;
  if (refusal?.code === "organization_email_code_invalid" && attemptsLeft !== undefined) {
    return words.codeInvalid(attemptsLeft);
  }
  const message = refusal?.message;
  const isLocked = refusal?.code === "organization_email_code_locked";
  if (isLocked && message !== undefined) {
    const lockedSentence = lockedSentenceOf(message, language);
    if (lockedSentence !== null) return lockedSentence;
  }
  return errorMessageFor(refusal?.code, words.refusals, fallback, language);
};

const readRefusal = async (response: Response): Promise<Refusal | undefined> => {
  const payload = (await response.json().catch(() => null)) as { error?: Refusal } | null;
  return payload?.error;
};

// The code route normalizes an address the same way before it keys the resend wait on it.
const normalizedAddress = (typed: string): string => typed.trim().toLowerCase();

// The send button is an icon, so its name says the next send: the first one, the wait before a
// resend, or the resend. The name is also its tooltip.
const sendCodeLabelOf = (
  hasSent: boolean,
  secondsUntilResend: number,
  words: (typeof ORGANIZATION_EMAIL_WORDS)[AppLanguage],
): string => {
  if (!hasSent) return words.sendCodeButton;
  if (secondsUntilResend > 0) return words.resendWaitButton(secondsUntilResend);
  return words.resendCodeButton;
};

type OrganizationEmailFieldProps = {
  expectedUserId: string;
  // Called after a confirm, with whether that confirm made the account trusted.
  onConfirmed?: (hostTrusted: boolean) => void;
  // The page that explains organisation emails in its own words beside the field leaves this
  // help line out.
  showsHelp?: boolean;
};

export function OrganizationEmailField({
  expectedUserId,
  onConfirmed,
  showsHelp = true,
}: OrganizationEmailFieldProps) {
  const { addToast } = useToast();
  const language = useLanguage();
  const words = wordsIn(ORGANIZATION_EMAIL_WORDS, language);
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [confirmedEmail, setConfirmedEmail] = useState<string | null>(null);
  const [pendingAction, setPendingAction] = useState<"send" | "confirm" | null>(null);
  const [lastSentAt, setLastSentAt] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const codeInputRef = useRef<HTMLInputElement>(null);

  // The resend wait holds only the address the last code went to, so a corrected address goes out
  // at once.
  const typedAddressWasSent = sentTo !== null && normalizedAddress(email) === sentTo;

  const secondsUntilResend =
    lastSentAt === null || !typedAddressWasSent
      ? 0
      : Math.max(0, Math.ceil((lastSentAt + RESEND_COOLDOWN_SECONDS * 1000 - now) / 1000));

  useEffect(() => {
    if (secondsUntilResend <= 0) return;
    const handle = setTimeout(() => setNow(Date.now()), 1000);
    return () => clearTimeout(handle);
  }, [secondsUntilResend, now]);

  // The code box appears after the first send, so focus moves to it.
  useEffect(() => {
    if (sentTo !== null) {
      codeInputRef.current?.focus();
    }
  }, [sentTo]);

  // A resend refused as too soon means a code to this address is still live, so the code box opens
  // with the wait the server named.
  const openCodeBoxForLiveCode = (refusal: Refusal | undefined): void => {
    const retryAfterSeconds = refusal?.details?.retryAfterSeconds;
    if (refusal?.code !== "organization_email_resend_too_soon" || retryAfterSeconds === undefined) {
      return;
    }
    const refusedAt = Date.now();
    setNow(refusedAt);
    setLastSentAt(refusedAt - (RESEND_COOLDOWN_SECONDS - retryAfterSeconds) * 1000);
    setSentTo(normalizedAddress(email));
  };

  const sendCode = async (): Promise<void> => {
    setPendingAction("send");
    try {
      const response = await sessionFetch(expectedUserId, CODE_URL, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: email.trim() }),
      });
      if (!response.ok) {
        const refusal = await readRefusal(response);
        addToast({ type: "error", message: refusalSentence(refusal, words.sendFailed, language) });
        openCodeBoxForLiveCode(refusal);
        return;
      }
      const payload = (await response.json()) as { organizationEmailCode: { email: string } };
      const sentAt = Date.now();
      setNow(sentAt);
      setLastSentAt(sentAt);
      setCode("");
      setSentTo(payload.organizationEmailCode.email);
    } catch {
      addToast({ type: "error", message: words.requestNotSent });
    } finally {
      setPendingAction(null);
    }
  };

  const confirmCode = async (): Promise<void> => {
    setPendingAction("confirm");
    try {
      const response = await sessionFetch(expectedUserId, CONFIRM_URL, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ code }),
      });
      if (!response.ok) {
        const refusal = await readRefusal(response);
        addToast({
          type: "error",
          message: refusalSentence(refusal, words.confirmFailed, language),
        });
        return;
      }
      const payload = (await response.json()) as {
        organizationEmail: { email: string; trustSource: string | null };
      };
      setConfirmedEmail(payload.organizationEmail.email);
      onConfirmed?.(payload.organizationEmail.trustSource !== null);
    } catch {
      addToast({ type: "error", message: words.requestNotSent });
    } finally {
      setPendingAction(null);
    }
  };

  const onSubmitEmail = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void sendCode();
  };

  const onSubmitCode = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void confirmCode();
  };

  if (confirmedEmail !== null) {
    return <Feedback tone="success">{words.confirmedNotice(confirmedEmail)}</Feedback>;
  }

  return (
    <div className="stack-md">
      <form onSubmit={onSubmitEmail} className="form-field">
        <FormLabel htmlFor="organization-email" optional>
          {words.fieldLabel}
        </FormLabel>
        <div className="field-with-action">
          <FormInput
            id="organization-email"
            name="organizationEmail"
            type="email"
            autoComplete="email"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            placeholder={words.placeholder}
            aria-describedby={showsHelp ? "organization-email-help" : undefined}
          />
          <IconButton
            type="submit"
            icon="arrow-right"
            variant="outline"
            label={sendCodeLabelOf(typedAddressWasSent, secondsUntilResend, words)}
            loading={pendingAction === "send"}
            disabled={secondsUntilResend > 0 || pendingAction === "confirm"}
          />
        </div>
        {showsHelp ? (
          <p id="organization-email-help" className="form-help">
            {words.help}{" "}
            <Link href={addressInLanguage(language, "/panduan#tepercaya")}>
              {words.trustGuideLinkName}
            </Link>
            .
          </p>
        ) : null}
      </form>

      {sentTo !== null ? (
        <form onSubmit={onSubmitCode} className="form-field">
          <FormLabel htmlFor="organization-email-code" required>
            {words.codeLabel}
          </FormLabel>
          <div className="field-with-action">
            <FormInput
              ref={codeInputRef}
              id="organization-email-code"
              name="organizationEmailCode"
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="[0-9]{6}"
              maxLength={6}
              required
              value={code}
              onChange={(event) => setCode(event.target.value.replace(/\D/g, ""))}
              aria-describedby="organization-email-code-help"
            />
            <Button
              type="submit"
              variant="outline"
              size="sm"
              loading={pendingAction === "confirm"}
              disabled={pendingAction === "send"}
            >
              {words.confirmCodeButton}
            </Button>
          </div>
          <p id="organization-email-code-help" className="form-help">
            {words.codeSentHelp(sentTo)}
          </p>
        </form>
      ) : null}
    </div>
  );
}
