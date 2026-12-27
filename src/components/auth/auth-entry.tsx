"use client";

import { FormEvent, useEffect, useRef, useState } from "react";
import Image from "next/image";
import { signIn } from "next-auth/react";
import {
  Button,
  ButtonLink,
  Feedback,
  FormInput,
  FormLabel,
  Icon,
  IconButton,
  PasswordField,
  SelectField,
  StepIndicator,
  usePageTransition,
} from "@/components/ui";
import { AssentNotice } from "@/components/legal/assent-notice";
import { useToast } from "@/components/ui/primitives";
import { useLanguage } from "@/components/language/language-context";
import { useWords } from "@/components/language/use-words";
import { rememberGoogleReturnPath } from "@/components/auth/google-return-path";
import { errorMessageFor, refusalCopyKey } from "@/lib/errors/error-copy";
import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import {
  CANDIDATE_ONBOARDING_WORDS,
  candidateFieldRefusalCopy,
} from "@/lib/language/words/candidate-onboarding-words";
import { SIGN_IN_WORDS } from "@/lib/language/words/sign-in-words";
import type { CandidateOccupation } from "@/server/db/schema";

// Method-first single-page auth entry. Replaces the earlier two-page login/register
// toggle. The user first picks a sign-in method; then:
//   - Google: full redirect; the signIn callback decides everything server-side (existing →
//     signed in; new → /auth/login?oauth=<carrier> details form; new with an address Google has
//     not verified → email-and-code notice; suspended → /suspended; unverified same-email → deny
//     notice). The page this tab started from is kept for the details form (google-return-path.ts).
//   - Email & password: the user enters email + password. We classify the email server-side
//     (/api/v1/auth/identify) and branch:
//       • verified  → attempt the password sign-in (path a). Wrong/absent password → generic
//                     "email atau password salah" (a Google-only account lands here too).
//       • unverified→ show the verify notice. The person completes the sign-up form, or keeps
//                     the one register just refused, and gets a code through the resend
//                     endpoint; the details sent with the code replace an earlier sign-up's.
//                     Register is never called here (it refuses an existing address).
//       • none      → details form; create the account via the existing register endpoint,
//                     which sends a verification code (path b). Account usable once the code is
//                     typed.
// Suspension is enforced in `authorize` regardless of this shell; we route the
// ACCOUNT_SUSPENDED signal to /suspended.

type AuthEntryProps = {
  googleEnabled: boolean;
  verificationEnabled: boolean;
  callbackUrl?: string;
  reasonLine?: string;
  // True inside an in-app browser where Google refuses sign-in: shows the note under the heading.
  inAppBrowserNotice?: boolean;
  initialEmail?: string;
  // True when arriving from the email-verification success redirect (?verified=1). Opens the
  // credentials method directly with a confirmation message.
  verifiedNotice?: boolean;
  // True when arriving from a completed password reset or change (?passwordChanged=1). Opens the
  // credentials method directly with a confirmation message.
  passwordChangedNotice?: boolean;
  // Server-resolved message for a `?error=` query param (e.g. a failed sign-in redirect, or the
  // safe-link deny notice). Fired as a toast once on mount.
  initialErrorMessage?: string;
};

type Method = "choose" | "credentials";
type CredentialStage = "entry" | "verifyNotice" | "verifyCode" | "signup" | "candidateOnboarding";

// Candidate onboarding option list. Values must match the `candidate_occupation` DB enum exactly.
const OCCUPATION_VALUES: readonly CandidateOccupation[] = [
  "school_student",
  "college_student",
  "new_graduate",
  "professional",
  "other",
];

const signupRefusalMessage = (
  code: string | undefined,
  field: string | undefined,
  language: AppLanguage,
): string => {
  const words = wordsIn(SIGN_IN_WORDS, language);
  const { finishButton } = wordsIn(CANDIDATE_ONBOARDING_WORDS, language);
  const refusalCopy: Partial<Record<string, string>> = {
    ...candidateFieldRefusalCopy(language),
    rate_limited: words.tooManyAttempts,
    invalid_name: words.signUpNameRequired,
    invalid_email: words.invalidEmail,
    invalid_password: words.passwordLength,
    candidate_profile_invalid_value: words.candidateDetailsRefused,
    email_exists: words.accountExists,
    verification_email_failed: words.verificationEmailFailed(finishButton),
    username_generation_failed: words.accountNotCreatedYet,
  };
  const copyKey = refusalCopyKey(code, field, refusalCopy);
  return errorMessageFor(copyKey, refusalCopy, words.signUpFailed, language);
};

const verificationFailureMessage = (
  status: number,
  errorCode: string | undefined,
  language: AppLanguage,
): string => {
  const words = wordsIn(SIGN_IN_WORDS, language);
  if (errorCode === "verification_code_invalid") {
    return words.wrongCode;
  }
  if (errorCode === "verification_code_daily_limit") {
    return words.codeDailyLimit;
  }
  if (errorCode === "verification_code_attempts_exceeded") {
    return words.codeAttemptsExceeded;
  }
  if (status === 429) {
    return words.tooManyNetworkRequests;
  }
  if (errorCode === "email_exists") {
    return words.emailAlreadyVerified;
  }
  if (errorCode === "invalid_password") {
    return words.passwordLengthGoBack;
  }
  if (status === 503) {
    return words.verificationUnavailable;
  }
  return words.verificationFailed;
};

// The server first checks the details at the code stage on the unverified path, so a refusal
// must send the person back to the form.
const SIGNUP_DETAILS_ERROR_CODES = new Set([
  "invalid_name",
  "candidate_profile_invalid_payload",
  "candidate_profile_invalid_fields",
  "candidate_profile_invalid_value",
]);

export const AuthEntry = ({
  googleEnabled,
  verificationEnabled,
  callbackUrl,
  reasonLine,
  inAppBrowserNotice,
  initialEmail,
  verifiedNotice,
  passwordChangedNotice,
  initialErrorMessage,
}: AuthEntryProps) => {
  const [method, setMethod] = useState<Method>(
    verifiedNotice || passwordChangedNotice ? "credentials" : "choose",
  );
  const [stage, setStage] = useState<CredentialStage>("entry");

  const [email, setEmail] = useState(initialEmail ?? "");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");

  // The participant details, sent with the account creation request. fullName is also sent as the
  // account name.
  const [fullName, setFullName] = useState("");
  const [phoneNumber, setPhoneNumber] = useState("");
  const [occupation, setOccupation] = useState("");
  const [dateOfBirth, setDateOfBirth] = useState("");

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isResending, setIsResending] = useState(false);
  const [verificationCode, setVerificationCode] = useState("");
  const [isVerifying, setIsVerifying] = useState(false);
  const [signupDetails, setSignupDetails] = useState<Record<string, unknown> | null>(null);
  const [completingUnverified, setCompletingUnverified] = useState(false);
  const stagePanelRef = useRef<HTMLDivElement>(null);
  const verificationCodeInputRef = useRef<HTMLInputElement>(null);
  const { begin: beginPageTransition } = usePageTransition();
  const { addToast } = useToast();
  const language = useLanguage();
  const words = useWords(SIGN_IN_WORDS);
  const candidateWords = useWords(CANDIDATE_ONBOARDING_WORDS);
  const occupationOptions = OCCUPATION_VALUES.map((value) => ({
    value,
    label: candidateWords.occupationNames[value],
  }));

  useEffect(() => {
    if (verifiedNotice) {
      addToast({ type: "success", message: words.emailVerified });
    }
    if (passwordChangedNotice) {
      addToast({ type: "success", message: words.passwordChanged });
    }
    if (initialErrorMessage) {
      addToast({ type: "error", message: initialErrorMessage });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The form that held focus unmounts at these stages, so focus moves to what replaced it: the
  // verify notice's message, or the code box.
  useEffect(() => {
    if (stage === "verifyNotice") {
      stagePanelRef.current?.focus();
    }
    if (stage === "verifyCode") {
      verificationCodeInputRef.current?.focus();
    }
  }, [stage]);

  const startGoogle = () => {
    rememberGoogleReturnPath(callbackUrl);
    // Hands off to Google's consent screen. That is a full document navigation, so the blocking
    // screen stays up until the browser leaves this page.
    beginPageTransition(words.connectingToGoogle);
    void signIn("google", { callbackUrl: callbackUrl ?? "/" });
  };

  const finishLogin = (url: string) => {
    beginPageTransition(candidateWords.accountSetupMessage);
    window.location.assign(url);
  };

  const attemptCredentialSignIn = async () => {
    const result = await signIn("credentials", {
      email: email.trim().toLowerCase(),
      password,
      callbackUrl: callbackUrl ?? "/",
      redirect: false,
    });

    // Suspended accounts are blocked in `authorize`; route the distinct signal to the
    // public /suspended page.
    if (result?.error?.toUpperCase().includes("ACCOUNT_SUSPENDED")) {
      beginPageTransition(words.redirecting);
      window.location.assign("/suspended");
      return;
    }

    // Failed-attempt lockout. `authorize` throws RATE_LIMITED once too many failed
    // logins for this IP+email accumulate; surface a distinct, non-enumerating message.
    if (result?.error?.toUpperCase().includes("RATE_LIMITED")) {
      addToast({ type: "error", message: words.tooManyFailedSignIns });
      return;
    }

    if (result?.ok && result.url) {
      finishLogin(result.url);
      return;
    }

    // Defensive: a `verified` classification should not yield email_not_verified, but if it does,
    // surface the verify notice rather than a generic error.
    if (result?.error?.toUpperCase().includes("EMAIL_NOT_VERIFIED")) {
      setStage("verifyNotice");
      return;
    }

    // Show a "did you use Google?" hint only when Google is available — this is the verified path,
    // so an account exists; a Google-only account has no password and always reaches this branch.
    addToast({
      type: "error",
      message: googleEnabled
        ? words.wrongPasswordWithGoogle(words.changeMethodButton, words.googleButton)
        : words.wrongPassword,
    });
  };

  const onSubmitEntry = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!email.trim() || !password.trim()) {
      return;
    }

    clearSignupForm();
    setIsSubmitting(true);

    try {
      const response = await fetch("/api/v1/auth/identify", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: email.trim().toLowerCase() }),
      });

      // The identify endpoint is per-IP rate-limited; a 429 is distinct from a
      // validation failure and must not be reported as a bad email format.
      if (response.status === 429) {
        addToast({ type: "error", message: words.tooManyAttempts });
        return;
      }

      if (!response.ok) {
        addToast({ type: "error", message: words.invalidEmail });
        return;
      }

      const payload = (await response.json()) as { state?: "none" | "unverified" | "verified" };

      if (payload.state === "verified") {
        await attemptCredentialSignIn();
        return;
      }

      if (payload.state === "unverified") {
        setStage("verifyNotice");
        return;
      }

      // state === "none": no account for this email, so the sign-up asks for the details.
      setStage("signup");
    } catch {
      addToast({ type: "error", message: words.connectionProblem });
    } finally {
      setIsSubmitting(false);
    }
  };

  const onResend = async () => {
    if (!email.trim()) {
      return;
    }
    setIsResending(true);

    try {
      const response = await fetch("/api/v1/auth/register/resend", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: email.trim().toLowerCase() }),
      });

      if (response.status === 429) {
        addToast({ type: "error", message: words.tooManyCodeRequests });
        return;
      }

      if (!response.ok) {
        addToast({ type: "error", message: words.codeNotSent });
        return;
      }

      setVerificationCode("");
      setStage("verifyCode");
      addToast({ type: "success", message: words.codeSent });
    } catch {
      addToast({ type: "error", message: words.codeNotSentOffline });
    } finally {
      setIsResending(false);
    }
  };

  // The code verification sets this password, so a password the server would refuse must not spend a code.
  const sendCodeForUnverifiedAddress = (details: Record<string, unknown>) => {
    if (password.trim().length < 8 || password.trim().length > 72) {
      addToast({ type: "error", message: words.passwordLengthGoBack });
      return;
    }
    setSignupDetails(details);
    void onResend();
  };

  // Creates the account with the participant details. The register route sends the verification
  // code.
  const registerAccount = async (details: Record<string, unknown>) => {
    setSignupDetails(details);
    setIsSubmitting(true);

    try {
      const response = await fetch("/api/v1/auth/register", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: fullName.trim(),
          email: email.trim().toLowerCase(),
          password,
          ...details,
        }),
      });

      if (!response.ok) {
        const payload = (await response.json().catch(() => null)) as {
          error?: { code?: string; details?: { fields?: string[] } };
        } | null;
        const code = payload?.error?.code;
        const firstField = payload?.error?.details?.fields?.[0];

        if (code === "email_not_verified") {
          setStage("verifyNotice");
          return;
        }

        addToast({ type: "error", message: signupRefusalMessage(code, firstField, language) });
        return;
      }

      setVerificationCode("");
      setStage("verifyCode");
    } catch {
      addToast({ type: "error", message: words.signUpFailedOffline });
    } finally {
      setIsSubmitting(false);
    }
  };

  // Plain fetch rather than sessionFetch: no session exists before the address is verified.
  const onSubmitVerificationCode = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!signupDetails) {
      setStage("verifyNotice");
      return;
    }
    setIsVerifying(true);

    try {
      const response = await fetch("/api/v1/auth/register/verify", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          email: email.trim().toLowerCase(),
          code: verificationCode.trim(),
          password,
          name: fullName.trim(),
          ...signupDetails,
        }),
      });

      if (!response.ok) {
        const payload = (await response.json().catch(() => null)) as {
          error?: { code?: string };
        } | null;
        const errorCode = payload?.error?.code;
        if (errorCode && SIGNUP_DETAILS_ERROR_CODES.has(errorCode)) {
          addToast({ type: "error", message: words.signUpDetailsRefused });
          setStage("candidateOnboarding");
          return;
        }
        addToast({
          type: "error",
          message: verificationFailureMessage(response.status, errorCode, language),
        });
        if (errorCode === "email_exists") {
          clearSignupForm();
          setStage("entry");
        }
        return;
      }

      // The address is verified at this point, so a failed sign-in must not read as a failed
      // verification.
      try {
        await attemptCredentialSignIn();
      } catch {
        addToast({ type: "success", message: words.emailVerified });
        clearSignupForm();
        setStage("entry");
      }
    } catch {
      addToast({ type: "error", message: words.verificationFailedOffline });
    } finally {
      setIsVerifying(false);
    }
  };

  // Checks the password confirmation, then opens the participant details form.
  const onSubmitSignupPassword = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!verificationEnabled) {
      addToast({ type: "error", message: words.signUpUnavailable });
      return;
    }
    if (password !== confirmPassword) {
      addToast({ type: "error", message: words.passwordMismatch });
      return;
    }
    setStage("candidateOnboarding");
  };

  const onSubmitCandidateOnboarding = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    if (fullName.trim().length < 2) {
      addToast({ type: "error", message: candidateWords.fieldRefusals.fullName });
      return;
    }
    if (phoneNumber.replace(/\D/g, "").length < 8) {
      addToast({ type: "error", message: candidateWords.fieldRefusals.phoneNumber });
      return;
    }
    if (!occupation) {
      addToast({ type: "error", message: candidateWords.fieldRefusals.occupation });
      return;
    }
    if (!dateOfBirth) {
      addToast({ type: "error", message: candidateWords.fieldRefusals.dateOfBirth });
      return;
    }

    const body = {
      fullName: fullName.trim(),
      phoneNumber: phoneNumber.trim(),
      occupation,
      dateOfBirth,
    };

    if (completingUnverified) {
      sendCodeForUnverifiedAddress(body);
      return;
    }
    void registerAccount(body);
  };

  // A return to the email step may hand the tab to another person, so no sign-up detail stays.
  const clearSignupForm = () => {
    setSignupDetails(null);
    setCompletingUnverified(false);
    setConfirmPassword("");
    setFullName("");
    setPhoneNumber("");
    setOccupation("");
    setDateOfBirth("");
    setVerificationCode("");
  };

  const backToChoose = () => {
    clearSignupForm();
    setPassword("");
    setMethod("choose");
    setStage("entry");
  };

  const backToEntry = () => {
    clearSignupForm();
    setPassword("");
    setStage("entry");
  };

  const backToSignup = () => {
    setStage("signup");
  };

  return (
    <div className="auth-entry" data-has-back={method === "credentials" && stage === "entry"}>
      {method === "credentials" && stage === "entry" ? (
        <IconButton
          icon="arrow-left"
          variant="plain"
          size="back"
          label={words.changeMethodButton}
          className="auth-entry-back"
          onClick={backToChoose}
        />
      ) : null}
      <header className="auth-entry-header" data-align="center">
        <h1>{words.heading}</h1>
        {reasonLine ? <p>{reasonLine}</p> : null}
        {inAppBrowserNotice ? <p>{words.inAppBrowserNote}</p> : null}
      </header>

      {method === "choose" ? (
        <div className="auth-method-list">
          {googleEnabled ? (
            <button type="button" onClick={startGoogle} className="auth-method-button">
              <span className="auth-provider-mark" data-provider="google" aria-hidden="true">
                <Image src="/brand/google-g.svg" alt="" width={20} height={20} />
              </span>
              <span>
                <strong>{words.googleButton}</strong>
                <small>{words.googleButtonHint}</small>
              </span>
              <Icon name="chevron-down" className="auth-method-button-chevron" />
            </button>
          ) : null}
          <button
            type="button"
            onClick={() => {
              setMethod("credentials");
            }}
            className="auth-method-button"
          >
            <span className="auth-provider-mark" aria-hidden="true">
              @
            </span>
            <span>
              <strong>{words.emailMethodButton}</strong>
              <small>{words.emailMethodHint}</small>
            </span>
            <Icon name="chevron-down" className="auth-method-button-chevron" />
          </button>
        </div>
      ) : null}

      {method === "credentials" && stage === "entry" ? (
        <form onSubmit={onSubmitEntry} className="auth-form">
          <div className="form-field">
            <FormLabel htmlFor="auth-email" required>
              Email
            </FormLabel>
            <FormInput
              id="auth-email"
              name="email"
              type="email"
              required
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              placeholder={words.emailPlaceholder}
            />
          </div>

          <div className="form-field">
            <div className="auth-label-row">
              <FormLabel htmlFor="auth-password" required>
                Password
              </FormLabel>
              <ButtonLink
                variant="link"
                size="sm"
                href={`/auth/forgot-password?email=${encodeURIComponent(email.trim().toLowerCase())}`}
              >
                {words.forgotPasswordLink}
              </ButtonLink>
            </div>
            <PasswordField
              id="auth-password"
              name="password"
              required
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              placeholder={words.passwordPlaceholder}
              aria-describedby="auth-password-help"
            />
            <p id="auth-password-help" className="form-help">
              {words.passwordRule}
            </p>
          </div>

          <div className="auth-form-actions">
            <Button type="submit" loading={isSubmitting} variant="primary" size="lg" fullWidth>
              {words.continueButton}
              <Icon name="arrow-right" size="md" />
            </Button>
          </div>
          <p className="form-help">{words.noAccountHint}</p>
        </form>
      ) : null}

      {method === "credentials" && stage === "verifyNotice" && signupDetails ? (
        <div className="auth-stage-panel" ref={stagePanelRef} tabIndex={-1} role="status">
          <p>
            {words.unverifiedSendCode.beforeEmail}
            <span className="font-medium">{email}</span>
            {words.unverifiedSendCode.afterEmail}
          </p>
          <div className="auth-form-actions">
            <Button type="button" onClick={backToEntry} variant="outline" size="sm">
              {words.backButton}
            </Button>
            <Button
              type="button"
              loading={isResending}
              disabled={!verificationEnabled}
              onClick={() => {
                sendCodeForUnverifiedAddress(signupDetails);
              }}
              variant="primary"
              size="sm"
            >
              {words.sendCodeButton}
            </Button>
          </div>
        </div>
      ) : null}

      {method === "credentials" && stage === "verifyNotice" && !signupDetails ? (
        <div
          className="auth-stage-panel"
          data-width="actions"
          ref={stagePanelRef}
          tabIndex={-1}
          role="status"
        >
          <p>
            {words.unverifiedCompleteDetails.beforeEmail}
            <span className="font-medium">{email}</span>
            {words.unverifiedCompleteDetails.afterEmail}
          </p>
          <div className="auth-form-actions" data-layout="together">
            <Button type="button" onClick={backToEntry} variant="outline" size="sm">
              {words.backButton}
            </Button>
            <Button
              type="button"
              disabled={!verificationEnabled}
              onClick={() => {
                setCompletingUnverified(true);
                setStage("signup");
              }}
              variant="primary"
              size="sm"
            >
              {words.completeButton}
            </Button>
          </div>
        </div>
      ) : null}

      {method === "credentials" && stage === "verifyCode" ? (
        <form onSubmit={onSubmitVerificationCode} className="auth-form">
          <p id="auth-verification-code-status" role="status">
            {words.codeSentNotice.beforeEmail}
            <span className="font-medium">{email}</span>
            {words.codeSentNotice.afterEmail}
          </p>

          <div className="form-field">
            <FormLabel htmlFor="auth-verification-code" required>
              {words.verificationCodeLabel}
            </FormLabel>
            <div className="field-with-action">
              <FormInput
                ref={verificationCodeInputRef}
                id="auth-verification-code"
                name="code"
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="[0-9]{6}"
                maxLength={6}
                required
                value={verificationCode}
                onChange={(event) => setVerificationCode(event.target.value.replace(/\D/g, ""))}
                aria-describedby="auth-verification-code-status"
              />
              <IconButton
                type="button"
                icon="refresh"
                variant="plain"
                label={words.resendCodeButton}
                loading={isResending}
                disabled={isVerifying}
                onClick={() => {
                  void onResend();
                }}
              />
            </div>
          </div>

          <div className="auth-form-actions">
            <Button type="button" onClick={backToEntry} variant="outline" size="sm">
              {words.backButton}
            </Button>
            <Button
              type="submit"
              loading={isVerifying}
              disabled={isResending}
              variant="primary"
              size="md"
            >
              {words.verifyButton}
            </Button>
          </div>
        </form>
      ) : null}

      {method === "credentials" && stage === "signup" ? (
        <form onSubmit={onSubmitSignupPassword} className="auth-form">
          <StepIndicator
            currentStep={2}
            totalSteps={3}
            stepName={words.confirmStepName}
            language={language}
          />
          {!verificationEnabled ? (
            <Feedback tone="warning">{words.signUpUnavailable}</Feedback>
          ) : null}
          {completingUnverified ? (
            <p>
              {words.unverifiedRepeatPassword.beforeEmail}
              <span className="font-medium">{email}</span>
              {words.unverifiedRepeatPassword.afterEmail}
            </p>
          ) : (
            <p>
              {words.noAccountRepeatPassword.beforeEmail}
              <span className="font-medium">{email}</span>
              {words.noAccountRepeatPassword.afterEmail}
            </p>
          )}

          <div className="form-field">
            <FormLabel htmlFor="auth-confirm-password" required>
              {words.confirmPasswordLabel}
            </FormLabel>
            <PasswordField
              id="auth-confirm-password"
              name="confirmPassword"
              autoComplete="new-password"
              value={confirmPassword}
              onChange={(event) => setConfirmPassword(event.target.value)}
              placeholder={words.confirmPasswordPlaceholder}
            />
          </div>

          <AssentNotice />

          <div className="auth-form-actions">
            <Button type="button" onClick={backToEntry} variant="outline" size="sm">
              {words.backButton}
            </Button>
            <Button type="submit" variant="primary" size="md">
              {words.continueButton}
            </Button>
          </div>
        </form>
      ) : null}

      {method === "credentials" && stage === "candidateOnboarding" ? (
        <form onSubmit={onSubmitCandidateOnboarding} className="auth-form">
          <StepIndicator
            currentStep={3}
            totalSteps={3}
            stepName={words.profileStepName}
            language={language}
          />
          <p>{candidateWords.intro}</p>

          <div className="form-field">
            <FormLabel htmlFor="candidate-full-name" required>
              {candidateWords.fullNameLabel}
            </FormLabel>
            <FormInput
              id="candidate-full-name"
              type="text"
              autoComplete="name"
              value={fullName}
              onChange={(event) => setFullName(event.target.value)}
              placeholder={candidateWords.fullNamePlaceholder}
              aria-describedby="candidate-full-name-help"
            />
            <p className="form-help" id="candidate-full-name-help">
              {words.publicNameHint}
            </p>
          </div>

          <div className="form-field">
            <FormLabel htmlFor="candidate-phone" required>
              {candidateWords.phoneNumberLabel}
            </FormLabel>
            <FormInput
              id="candidate-phone"
              type="tel"
              value={phoneNumber}
              onChange={(event) => setPhoneNumber(event.target.value)}
              placeholder={candidateWords.phoneNumberPlaceholder}
            />
          </div>

          <div className="form-field">
            <FormLabel htmlFor="candidate-occupation" required>
              {candidateWords.occupationLabel}
            </FormLabel>
            <SelectField
              id="candidate-occupation"
              label={candidateWords.occupationLabel}
              required
              value={occupation}
              placeholder={candidateWords.occupationPlaceholder}
              options={occupationOptions}
              onChange={setOccupation}
            />
          </div>

          <div className="form-field">
            <FormLabel htmlFor="candidate-dob" required>
              {candidateWords.dateOfBirthLabel}
            </FormLabel>
            <FormInput
              id="candidate-dob"
              type="date"
              value={dateOfBirth}
              onChange={(event) => setDateOfBirth(event.target.value)}
            />
          </div>

          <div className="auth-form-actions">
            <Button type="button" onClick={backToSignup} variant="outline" size="sm">
              {words.backButton}
            </Button>
            <Button type="submit" loading={isSubmitting || isResending} variant="primary" size="md">
              {candidateWords.finishButton}
            </Button>
          </div>
        </form>
      ) : null}
    </div>
  );
};
