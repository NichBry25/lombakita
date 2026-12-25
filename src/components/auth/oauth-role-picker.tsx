"use client";

import { FormEvent, useState } from "react";
import { signIn } from "next-auth/react";
import { Button, FormInput, FormLabel, SelectField, usePageTransition } from "@/components/ui";
import { useToast } from "@/components/ui/primitives";
import { AuthPageFrame } from "@/components/auth/auth-page-frame";
import { AssentNotice } from "@/components/legal/assent-notice";
import { readGoogleReturnPath } from "@/components/auth/google-return-path";
import { useLanguage } from "@/components/language/language-context";
import { useWords } from "@/components/language/use-words";
import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { CANDIDATE_ONBOARDING_WORDS } from "@/lib/language/words/candidate-onboarding-words";
import { ROLE_STEP_WORDS } from "@/lib/language/words/role-step-words";
import { SIGN_IN_WORDS } from "@/lib/language/words/sign-in-words";
import type { CandidateOccupation } from "@/server/db/schema";

// The details form of a brand-new Google user, rendered on /auth/login?oauth=<carrier>. The carrier
// is the server's HMAC-signed Google identity. This component never parses it: it forwards it with
// the four participant details to the oauth-finalize credentials provider, which verifies the
// carrier, creates the account and signs the person in.
type OAuthRolePickerProps = {
  carrier: string;
  email: string;
  name: string | null;
};

const OCCUPATION_VALUES: readonly CandidateOccupation[] = [
  "school_student",
  "college_student",
  "new_graduate",
  "professional",
  "other",
];

const mapFinalizeError = (error: string | null | undefined, language: AppLanguage): string => {
  const signInWords = wordsIn(SIGN_IN_WORDS, language);
  const roleStepWords = wordsIn(ROLE_STEP_WORDS, language);
  const normalized = error?.toUpperCase() ?? "";
  if (normalized.includes("EMAIL_UNVERIFIED")) {
    return signInWords.googleEmailUnverified;
  }
  // Single-use carrier. A replayed carrier (already redeemed) and a fail-closed
  // "cannot confirm single-use" both mean the same user action: start Google sign-in again.
  if (normalized.includes("REPLAYED") || normalized.includes("UNAVAILABLE")) {
    return signInWords.googleSignUpSessionUsed;
  }
  if (normalized.includes("INVALID_CARRIER")) {
    return roleStepWords.googleSessionExpired;
  }
  if (normalized.includes("CANDIDATE_PROFILE")) {
    return roleStepWords.candidateDetailsIncomplete;
  }
  if (normalized.includes("ACCOUNT_CONFLICT")) {
    return roleStepWords.googleAccountConflict;
  }
  return roleStepWords.googleSignUpFailed;
};

export const OAuthRolePicker = ({ carrier, email, name }: OAuthRolePickerProps) => {
  const [isSubmitting, setIsSubmitting] = useState(false);
  const { begin: beginPageTransition } = usePageTransition();
  const { addToast } = useToast();
  const language = useLanguage();
  const words = useWords(ROLE_STEP_WORDS);
  const candidateWords = useWords(CANDIDATE_ONBOARDING_WORDS);
  const occupationOptions = OCCUPATION_VALUES.map((value) => ({
    value,
    label: candidateWords.occupationNames[value],
  }));

  // The Google display name when the provider sent one, empty otherwise. Never the email, because
  // the field asks for a name. It stays editable.
  const [fullName, setFullName] = useState(() => name?.trim() || "");
  const [phoneNumber, setPhoneNumber] = useState("");
  const [occupation, setOccupation] = useState("");
  const [dateOfBirth, setDateOfBirth] = useState("");

  const finalize = async (details: Record<string, string>) => {
    setIsSubmitting(true);

    try {
      const result = await signIn(OAUTH_FINALIZE_PROVIDER, {
        carrier,
        ...details,
        callbackUrl: readGoogleReturnPath(),
        redirect: false,
      });

      if (result?.ok && result.url) {
        // A full document navigation into the signed-in app; hold the blocking screen until the
        // browser leaves rather than dropping the user back onto a finished-looking form.
        beginPageTransition(candidateWords.accountSetupMessage);
        window.location.assign(result.url);
        return;
      }

      addToast({ type: "error", message: mapFinalizeError(result?.error, language) });
    } catch {
      addToast({ type: "error", message: words.googleSignUpFailedOffline });
    } finally {
      setIsSubmitting(false);
    }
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

    void finalize({
      fullName: fullName.trim(),
      phoneNumber: phoneNumber.trim(),
      occupation,
      dateOfBirth,
    });
  };

  return (
    <AuthPageFrame>
      <div className="auth-entry">
        <header className="auth-entry-header">
          <h1>{words.googleSignUpHeading}</h1>
        </header>
        <p className="auth-intro-copy">
          {words.googleSignedInNotice.beforeEmail}
          <span className="auth-email-emphasis">{email}</span>
          {words.googleSignedInNotice.afterEmail}
        </p>

        <form onSubmit={onSubmitCandidateOnboarding} className="auth-form">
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
            />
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

          <AssentNotice />

          <div className="auth-form-actions">
            <Button type="submit" loading={isSubmitting} variant="primary" size="md">
              {candidateWords.finishButton}
            </Button>
          </div>
        </form>
      </div>
    </AuthPageFrame>
  );
};

// The oauth-finalize provider id must match OAUTH_FINALIZE_PROVIDER_ID in oauth-account.ts. Kept as
// a local literal because this is a client component and may not import server-only modules.
const OAUTH_FINALIZE_PROVIDER = "oauth-finalize";
