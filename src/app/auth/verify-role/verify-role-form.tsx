"use client";

import { FormEvent, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useSession } from "next-auth/react";
import {
  Button,
  ButtonLink,
  Feedback,
  FormInput,
  FormLabel,
  Icon,
  SelectField,
  usePageTransition,
} from "@/components/ui";
import type { VerifiableRole } from "@/server/auth/role-verification";
import { useToast } from "@/components/ui/primitives";
import { OrganizationEmailField } from "@/components/host/organization-email-field";
import { useLanguage } from "@/components/language/language-context";
import { useWords } from "@/components/language/use-words";
import { errorMessageFor, refusalCopyKey } from "@/lib/errors/error-copy";
import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import {
  CANDIDATE_ONBOARDING_WORDS,
  candidateFieldRefusalCopy,
} from "@/lib/language/words/candidate-onboarding-words";
import { ROLE_STEP_WORDS } from "@/lib/language/words/role-step-words";
import { SIGN_IN_WORDS } from "@/lib/language/words/sign-in-words";
import type { CandidateOccupation } from "@/server/db/schema";
import { sessionFetch } from "@/lib/session/session-fetch";

const verifyRoleRefusalCopy = (language: AppLanguage): Partial<Record<string, string>> => {
  const words = wordsIn(ROLE_STEP_WORDS, language);
  return {
    role_already_verified: words.roleAlreadyVerified,
    ...candidateFieldRefusalCopy(language),
    candidate_profile_invalid_value: wordsIn(SIGN_IN_WORDS, language).candidateDetailsRefused,
    user_not_found: words.accountNotFound,
    forbidden: words.roleNotAllowed,
  };
};

export type RegisteredContact = { fullName: string; phoneNumber: string };

type VerifyRoleFormProps = {
  role: VerifiableRole;
  expectedUserId: string;
  // A path on this site that the page has already checked, or null for the dashboard the API names.
  returnPath: string | null;
  // The name and phone the account gave at sign-up, shown read only on the host step.
  registeredContact: RegisteredContact | null;
};

// Candidate onboarding option list. Values must match the `candidate_occupation` DB enum exactly.
const OCCUPATION_VALUES: readonly CandidateOccupation[] = [
  "school_student",
  "college_student",
  "new_graduate",
  "professional",
  "other",
];

// Calls the completion API and refreshes the session JWT so the new verifiedRoles entry is
// reflected without a manual re-login. The participant step sends the four details, the same as the
// sign-up form. The host step sends only the role, and a host whose account is trusted once the
// step commits is told so before going on.
export function VerifyRoleForm({
  role,
  expectedUserId,
  returnPath,
  registeredContact,
}: VerifyRoleFormProps) {
  const { update } = useSession();
  const { addToast } = useToast();
  const { begin: beginPageTransition } = usePageTransition();
  const language = useLanguage();
  const words = useWords(ROLE_STEP_WORDS);
  const signInWords = useWords(SIGN_IN_WORDS);
  const candidateWords = useWords(CANDIDATE_ONBOARDING_WORDS);
  const occupationOptions = OCCUPATION_VALUES.map((value) => ({
    value,
    label: candidateWords.occupationNames[value],
  }));
  const [busy, setBusy] = useState(false);
  const [trustedContinueHref, setTrustedContinueHref] = useState<string | null>(null);
  const trustedNoticeRef = useRef<HTMLDivElement>(null);
  // Once the Email organisasi is confirmed, the staff check sentence no longer holds for this host.
  const [organizationEmailConfirmed, setOrganizationEmailConfirmed] = useState(false);

  const [fullName, setFullName] = useState("");
  const [phoneNumber, setPhoneNumber] = useState("");
  const [occupation, setOccupation] = useState("");
  const [dateOfBirth, setDateOfBirth] = useState("");

  // The host step's button unmounts when the trusted notice replaces it, so focus moves to the
  // notice.
  useEffect(() => {
    if (trustedContinueHref !== null) {
      trustedNoticeRef.current?.focus();
    }
  }, [trustedContinueHref]);

  const submit = async (body: Record<string, unknown>) => {
    setBusy(true);
    try {
      const response = await sessionFetch(expectedUserId, "/api/v1/auth/verify-role", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });

      if (!response.ok) {
        const payload = (await response.json().catch(() => null)) as {
          error?: { code?: string; details?: { fields?: string[] } };
        } | null;
        const refusalCopy = verifyRoleRefusalCopy(language);
        const copyKey = refusalCopyKey(
          payload?.error?.code,
          payload?.error?.details?.fields?.[0],
          refusalCopy,
        );
        addToast({
          type: "error",
          message: errorMessageFor(copyKey, refusalCopy, signInWords.verificationFailed, language),
        });
        setBusy(false);
        return;
      }

      const payload = (await response.json()) as { redirectTo: string; hostTrusted?: boolean };

      // Refresh the JWT so the next page render sees the updated verifiedRoles. We MUST await
      // this before navigating — otherwise the destination dashboard's server-side check would
      // read a stale session.
      await update();

      const nextHref = returnPath ?? payload.redirectTo;
      if (role === "recruiter" && payload.hostTrusted === true) {
        setTrustedContinueHref(nextHref);
        setBusy(false);
        return;
      }

      beginPageTransition(candidateWords.accountSetupMessage);
      window.location.assign(nextHref);
    } catch {
      addToast({ type: "error", message: words.verificationFailedOffline });
      setBusy(false);
    }
  };

  if (role === "recruiter") {
    if (trustedContinueHref !== null) {
      return (
        <div ref={trustedNoticeRef} tabIndex={-1} className="stack-md">
          <Feedback tone="success">{words.trustedAccountNotice}</Feedback>
          <ButtonLink href={trustedContinueHref} variant="primary" size="md">
            {signInWords.continueButton}
            <Icon name="arrow-right" size="sm" />
          </ButtonLink>
        </div>
      );
    }

    return (
      <div className="stack-md">
        {registeredContact ? (
          <>
            <p>{words.registeredContactNote}</p>
            <div className="form-field">
              <FormLabel htmlFor="host-step-full-name">{words.registeredNameLabel}</FormLabel>
              <FormInput
                id="host-step-full-name"
                type="text"
                value={registeredContact.fullName}
                readOnly
              />
            </div>
            <div className="form-field">
              <FormLabel htmlFor="host-step-phone">{words.registeredPhoneLabel}</FormLabel>
              <FormInput
                id="host-step-phone"
                type="tel"
                value={registeredContact.phoneNumber}
                readOnly
              />
            </div>
          </>
        ) : null}

        <OrganizationEmailField
          expectedUserId={expectedUserId}
          onConfirmed={() => setOrganizationEmailConfirmed(true)}
          showsHelp={false}
        />

        {/* Once the organisation email is confirmed, only the link still applies. */}
        <p className="form-help">
          {organizationEmailConfirmed ? null : words.staffCheckHelp}
          {words.beforeTrustGuideLink}
          <Link href="/panduan#tepercaya">{words.trustGuideLinkName}</Link>.
        </p>

        <Button
          type="button"
          loading={busy}
          onClick={() => void submit({ role })}
          data-testid="verify-role-recruiter"
        >
          {words.startOrganizingButton}
        </Button>
      </div>
    );
  }

  const onSubmitCandidate = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;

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

    void submit({
      role,
      fullName: fullName.trim(),
      phoneNumber: phoneNumber.trim(),
      occupation,
      dateOfBirth,
    });
  };

  return (
    <form onSubmit={onSubmitCandidate} className="auth-form">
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

      <Button type="submit" loading={busy} data-testid="verify-role-candidate">
        {candidateWords.finishButton}
      </Button>
    </form>
  );
}
