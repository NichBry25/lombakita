"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { useSession } from "next-auth/react";
import { useLanguageChangeQuestion } from "@/components/language/language-change-question";
import { useLanguage } from "@/components/language/language-context";
import { useWords } from "@/components/language/use-words";
import {
  Button,
  CheckboxField,
  Feedback,
  FormInput,
  FormLabel,
  Icon,
  IconButton,
  StepIndicator,
  usePageTransition,
} from "@/components/ui";
import { useToast } from "@/components/ui/primitives";
import { SIGN_IN_WORDS } from "@/lib/language/words/sign-in-words";
import { TWO_STEP_WORDS } from "@/lib/language/words/two-step-words";
import {
  describeMfaLockout,
  presentMfaError,
  readMfaErrorPayload,
} from "@/lib/mfa/mfa-error-response";
import { sessionFetch } from "@/lib/session/session-fetch";

type MfaEnrollFormProps = {
  secretBase32: string;
  otpauthUri: string;
  qrDataUrl: string;
  callbackUrl: string;
};

type Stage = "code" | "recovery-codes";

export function MfaEnrollForm({
  secretBase32,
  otpauthUri,
  qrDataUrl,
  callbackUrl,
}: MfaEnrollFormProps) {
  const { data: sessionData, update } = useSession();
  const { addToast, removeToast } = useToast();
  const { begin } = usePageTransition();
  const language = useLanguage();
  const words = useWords(TWO_STEP_WORDS);
  const signInWords = useWords(SIGN_IN_WORDS);
  const [stage, setStage] = useState<Stage>("code");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [recoveryCodes, setRecoveryCodes] = useState<string[]>([]);
  const [elevationGrantId, setElevationGrantId] = useState<string | null>(null);
  const [savedAcknowledged, setSavedAcknowledged] = useState(false);
  const [lockoutSeconds, setLockoutSeconds] = useState<number | null>(null);
  const lastToastIdRef = useRef<string | null>(null);

  const expectedUserId = sessionData?.user?.id;

  // A change of the language draws this page again from the server, which drops the recovery codes.
  // Until they are on screen, the language switch refuses the change by the address of this page.
  useLanguageChangeQuestion(
    stage === "recovery-codes"
      ? {
          title: words.unsavedCodesLanguageTitle,
          body: words.unsavedCodesLanguageBody(words.continueButton),
          allowsChange: false,
        }
      : null,
  );

  // One toast at a time, so repeated failures replace the previous notice instead of stacking over
  // the very controls the operator needs next.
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

  // Clears itself when the server would start accepting codes again, so the notice never outlives
  // the lock it describes.
  useEffect(() => {
    if (lockoutSeconds === null) return;
    const handle = setTimeout(() => setLockoutSeconds(null), lockoutSeconds * 1000);
    return () => clearTimeout(handle);
  }, [lockoutSeconds]);

  // The recovery codes are shown once, so the browser asks before a reload or a closed tab drops
  // codes that are not yet marked as saved.
  const codesAreUnsaved = stage === "recovery-codes" && !savedAcknowledged;
  useEffect(() => {
    if (!codesAreUnsaved) return;
    const handler = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [codesAreUnsaved]);

  const copySecret = async () => {
    try {
      await navigator.clipboard.writeText(secretBase32);
      addToast({ type: "success", message: words.keyCopied });
    } catch {
      showError(words.keyCopyFailed);
    }
  };

  const onSubmitCode = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy || !expectedUserId) return;

    if (!/^\d{6}$/.test(code)) {
      showError(words.authenticatorCodeRequired);
      return;
    }

    setBusy(true);
    try {
      const response = await sessionFetch(expectedUserId, "/api/v1/auth/mfa/enroll/confirm", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ code }),
      });

      if (!response.ok) {
        const payload = await readMfaErrorPayload(response);
        const presentation = presentMfaError(payload, language);

        // A lockout holds for fifteen minutes and names the only way out, so it is page state rather
        // than a five-second toast. A throttle also carries a wait but is not a lockout, so the
        // branch is on the classified presentation rather than on `retryAfterSeconds` alone.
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

      const payload = (await response.json()) as {
        recoveryCodes: string[];
        elevationGrantId: string | null;
      };
      setRecoveryCodes(payload.recoveryCodes);
      setElevationGrantId(payload.elevationGrantId);
      setStage("recovery-codes");
      setBusy(false);
    } catch {
      showError(words.connectionProblem);
      setBusy(false);
    }
  };

  const onCopyRecoveryCodes = async () => {
    try {
      await navigator.clipboard.writeText(recoveryCodes.join("\n"));
      addToast({ type: "success", message: words.recoveryCodesCopied });
    } catch {
      showError(words.recoveryCodesCopyFailed);
    }
  };

  const onContinue = async () => {
    if (busy) return;
    setBusy(true);
    begin(words.finishingSetup);
    try {
      if (elevationGrantId) {
        await update({ mfaElevationGrant: elevationGrantId });
      } else {
        await update();
      }
    } finally {
      window.location.assign(callbackUrl);
    }
  };

  if (stage === "recovery-codes") {
    return (
      <div className="stack-md">
        <StepIndicator
          currentStep={2}
          totalSteps={2}
          stepName={words.saveCodesStepName}
          language={language}
        />
        {/* The QR is scanned and gone by this point, so the heading belongs to this stage rather
            than the page. A page-level "Pindai kode QR" would sit above a screen asking the
            operator to save ten recovery codes. */}
        <header className="auth-entry-header">
          <h1>{words.saveCodesHeading}</h1>
        </header>
        <Feedback tone="warning">
          <p>{words.saveCodesWarning}</p>
        </Feedback>
        <pre className="diagnostic-code stack-xs" aria-label={words.recoveryCodesListName}>
          {recoveryCodes.map((recoveryCode) => (
            <div key={recoveryCode}>{recoveryCode}</div>
          ))}
        </pre>
        <Button
          variant="outline"
          onClick={onCopyRecoveryCodes}
          leadingIcon={<Icon name="copy" size="sm" />}
        >
          {words.copyCodesButton}
        </Button>
        <CheckboxField
          id="mfa-recovery-ack"
          checked={savedAcknowledged}
          onChange={(event) => setSavedAcknowledged(event.target.checked)}
        >
          {words.codesSavedConfirmation}
        </CheckboxField>
        <Button
          type="button"
          onClick={onContinue}
          loading={busy}
          disabled={!savedAcknowledged}
          data-testid="mfa-enroll-continue"
        >
          {words.continueButton}
        </Button>
      </div>
    );
  }

  return (
    <form onSubmit={onSubmitCode} className="auth-form stack-md">
      <StepIndicator
        currentStep={1}
        totalSteps={2}
        stepName={words.connectStepName}
        language={language}
      />
      <header className="auth-entry-header">
        <h1>{words.turnOnHeading}</h1>
      </header>
      <p>{words.authenticatorAppInstructions}</p>

      {lockoutSeconds === null ? null : (
        <Feedback tone="error">
          <p>{describeMfaLockout(lockoutSeconds, language)}</p>
        </Feedback>
      )}

      {/* Two ways to register the same key, presented as a labelled choice rather than a primary
          path with a fallback tucked underneath it. Real headings, styled down to label size: an
          operator scanning for "the manual one" should be able to jump straight to it. */}
      <section className="mfa-method">
        <h2 className="mfa-method-title">{words.qrWayHeading}</h2>
        <div className="mfa-qr">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={qrDataUrl} width={240} height={240} alt={words.qrImageDescription} />
        </div>
        {/* The same key the QR encodes, as a link the operating system hands to the authenticator
            app. It is the only path that needs neither a second device to scan with nor 32
            characters typed by hand, which makes it the one that matters on a phone. */}
        <a href={otpauthUri} className="mfa-method-link" data-testid="mfa-otpauth-link">
          {words.openInAppLink}
        </a>
      </section>

      <section className="mfa-method">
        <h2 className="mfa-method-title" id="mfa-secret-label">
          {words.manualKeyWayHeading}
        </h2>
        <div className="mfa-key">
          <code className="mfa-key-value" aria-labelledby="mfa-secret-label">
            {secretBase32}
          </code>
          <IconButton
            icon="copy"
            variant="outline"
            label={words.copyKeyButton}
            onClick={copySecret}
          />
        </div>
      </section>

      <hr className="form-separator" />

      <div className="form-field">
        <FormLabel htmlFor="mfa-enroll-code" required>
          {signInWords.verificationCodeLabel}
        </FormLabel>
        <FormInput
          id="mfa-enroll-code"
          type="text"
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={6}
          value={code}
          onChange={(event) => setCode(event.target.value.replace(/\D/g, ""))}
          placeholder="123456"
          aria-describedby="mfa-enroll-code-hint"
        />
        <p id="mfa-enroll-code-hint" className="form-help">
          {words.currentCodeHint}
        </p>
      </div>

      <Button
        type="submit"
        loading={busy}
        disabled={lockoutSeconds !== null}
        data-testid="mfa-enroll-confirm"
      >
        {words.turnOnButton}
      </Button>
    </form>
  );
}
