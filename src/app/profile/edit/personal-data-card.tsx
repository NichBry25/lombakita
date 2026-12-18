"use client";

import { useEffect, useImperativeHandle, useState, type KeyboardEvent, type Ref } from "react";
import { useRouter } from "next/navigation";
import { FormInput, FormLabel, InfoHint, SelectField } from "@/components/ui";
import { useToast } from "@/components/ui/primitives";
import {
  readErrorCode,
  sessionFetch,
  SESSION_MISMATCH_CODE,
  SESSION_MISMATCH_MESSAGE,
} from "@/lib/session/session-fetch";

// The address /profile/edit#data-pribadi opens the page at this card.
export const PERSONAL_DATA_CARD_ID = "data-pribadi";

const PERSONAL_DATA_HINT = "Data ini tidak pernah tampil di profil publik Anda.";

const OCCUPATION_OPTIONS = [
  { value: "school_student", label: "Pelajar (SMA/SMK/sederajat)" },
  { value: "college_student", label: "Mahasiswa" },
  { value: "new_graduate", label: "Lulusan baru" },
  { value: "professional", label: "Profesional / bekerja" },
  { value: "other", label: "Lainnya" },
] as const;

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
          code === SESSION_MISMATCH_CODE
            ? SESSION_MISMATCH_MESSAGE
            : "Gagal menyimpan data. Periksa kembali isian Anda.";
        addToast({ type: "error", message });
        return "stopped";
      }

      setSaved(current);
      addToast({ type: "success", message: "Data pribadi berhasil disimpan." });
      router.refresh();
      return "saved";
    } catch {
      addToast({ type: "error", message: "Gagal menyimpan data karena gangguan koneksi." });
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
          <h2 id="personal-data-heading">Data pribadi</h2>
          <InfoHint text={PERSONAL_DATA_HINT} label="Info data pribadi" />
        </span>
      </div>
      <div className="profile-edit-form" onKeyDown={requestSaveOnEnter}>
        <div className="pf-field-pair">
          <div className="form-field profile-edit-field">
            <FormLabel htmlFor="candidate-full-name" required>
              Nama lengkap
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
              Nomor telepon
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
              Status saat ini
            </FormLabel>
            <SelectField
              id="candidate-occupation"
              label="Status saat ini"
              required
              value={occupation}
              placeholder="Pilih status Anda"
              options={[...OCCUPATION_OPTIONS]}
              onChange={setOccupation}
            />
          </div>
          <div className="form-field profile-edit-field">
            <FormLabel htmlFor="candidate-dob" required>
              Tanggal lahir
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
