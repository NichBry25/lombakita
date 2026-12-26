"use client";

import { useEffect, useImperativeHandle, useState, type KeyboardEvent, type Ref } from "react";
import { useRouter } from "next/navigation";
import { FormInput, FormLabel, InfoHint, SelectField } from "@/components/ui";
import { useToast } from "@/components/ui/primitives";
import { useWords } from "@/components/language/use-words";
import { CANDIDATE_ONBOARDING_WORDS } from "@/lib/language/words/candidate-onboarding-words";
import { COMPETITION_REFUSAL_WORDS } from "@/lib/language/words/competition-refusal-words";
import { PROFILE_EDIT_WORDS } from "@/lib/language/words/profile-edit-words";
import { readErrorCode, sessionFetch, SESSION_MISMATCH_CODE } from "@/lib/session/session-fetch";
import type { CandidateOccupation } from "@/server/db/schema";

// The address /profile/edit#data-pribadi opens the page at this card.
export const PERSONAL_DATA_CARD_ID = "data-pribadi";

const OCCUPATION_VALUES: readonly CandidateOccupation[] = [
  "school_student",
  "college_student",
  "new_graduate",
  "professional",
  "other",
];

export type PersonalDataValues = {
  fullName: string;
  phoneNumber: string;
  occupation: string;
  dateOfBirth: string;
};

/** What the page's bar asks of this card. */
export type PersonalDataCardHandle = {
  hasUnsavedChanges: () => boolean;
  // "saved" when the server took the fields, "stopped" when it refused or the connection failed.
  save: () => Promise<"saved" | "stopped">;
};

type Props = {
  expectedUserId: string;
  initial: PersonalDataValues;
  handleRef: Ref<PersonalDataCardHandle>;
  onUnsavedChange: (hasUnsavedChanges: boolean) => void;
  // Enter in a field of the card asks the page to run its one save.
  onSaveRequested: () => void;
};

/**
 * The four private fields of a candidate. The card has no Simpan of its own: the page's one Simpan
 * calls `save` through `handleRef` when the card has unsaved changes.
 */
export function PersonalDataCard({
  expectedUserId,
  initial,
  handleRef,
  onUnsavedChange,
  onSaveRequested,
}: Props) {
  const router = useRouter();
  const { addToast } = useToast();
  const { privateDetails: words } = useWords(PROFILE_EDIT_WORDS);
  const candidateWords = useWords(CANDIDATE_ONBOARDING_WORDS);
  const refusalWords = useWords(COMPETITION_REFUSAL_WORDS);
  const occupationOptions = OCCUPATION_VALUES.map((value) => ({
    value,
    label: candidateWords.occupationNames[value],
  }));

  const [fullName, setFullName] = useState(initial.fullName);
  const [phoneNumber, setPhoneNumber] = useState(initial.phoneNumber);
  const [occupation, setOccupation] = useState(initial.occupation);
  const [dateOfBirth, setDateOfBirth] = useState(initial.dateOfBirth);
  const [saved, setSaved] = useState(initial);
  const current = { fullName, phoneNumber, occupation, dateOfBirth };
  const hasUnsavedChanges = (Object.keys(saved) as (keyof PersonalDataValues)[]).some(
    (key) => saved[key] !== current[key],
  );

  const save = async (): Promise<"saved" | "stopped"> => {
    try {
      const res = await sessionFetch(expectedUserId, "/api/v1/candidate/me/profile", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          fullName: fullName.trim(),
          phoneNumber: phoneNumber.trim(),
          occupation,
          dateOfBirth,
        }),
      });

      if (!res.ok) {
        const code = (await readErrorCode(res)) ?? `http_${res.status}`;
        const message =
          code === SESSION_MISMATCH_CODE ? refusalWords.session_user_mismatch : words.saveRefused;
        addToast({ type: "error", message });
        return "stopped";
      }

      setSaved(current);
      addToast({ type: "success", message: words.savedToast });
      router.refresh();
      return "saved";
    } catch {
      addToast({ type: "error", message: words.connectionFailed });
      return "stopped";
    }
  };

  useImperativeHandle(handleRef, () => ({ hasUnsavedChanges: () => hasUnsavedChanges, save }));

  useEffect(() => {
    onUnsavedChange(hasUnsavedChanges);
  }, [hasUnsavedChanges, onUnsavedChange]);

  const requestSaveOnEnter = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "Enter" || !(event.target instanceof HTMLInputElement)) return;
    if (event.nativeEvent.isComposing) return;
    event.preventDefault();
    onSaveRequested();
  };

  return (
    <section
      className="page-card"
      id={PERSONAL_DATA_CARD_ID}
      aria-labelledby="personal-data-heading"
    >
      <div className="page-card-head">
        <span className="form-label-row">
          <h2 id="personal-data-heading">{words.heading}</h2>
          <InfoHint text={words.hint} label={words.hintName} />
        </span>
      </div>
      <div className="profile-edit-form" onKeyDown={requestSaveOnEnter}>
        <div className="pf-field-pair">
          <div className="form-field profile-edit-field">
            <FormLabel htmlFor="candidate-full-name" required>
              {candidateWords.fullNameLabel}
            </FormLabel>
            <FormInput
              id="candidate-full-name"
              type="text"
              autoComplete="name"
              value={fullName}
              onChange={(event) => setFullName(event.target.value)}
            />
          </div>
          <div className="form-field profile-edit-field">
            <FormLabel htmlFor="candidate-phone" required>
              {candidateWords.phoneNumberLabel}
            </FormLabel>
            <FormInput
              id="candidate-phone"
              type="tel"
              value={phoneNumber}
              onChange={(event) => setPhoneNumber(event.target.value)}
            />
          </div>
        </div>
        <div className="pf-field-pair">
          <div className="form-field profile-edit-field">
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
          <div className="form-field profile-edit-field">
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
        </div>
      </div>
    </section>
  );
}
