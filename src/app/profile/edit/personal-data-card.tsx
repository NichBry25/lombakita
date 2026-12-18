"use client";

import { FormEvent, useState } from "react";
import { useRouter } from "next/navigation";
import { BarNote, Button, FormInput, FormLabel, InfoHint, SelectField } from "@/components/ui";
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

type Props = {
  expectedUserId: string;
  initial: PersonalDataValues;
};

/** The four private fields of a candidate, saved on their own with the card's Simpan. */
export function PersonalDataCard({ expectedUserId, initial }: Props) {
  const router = useRouter();
  const { addToast } = useToast();

  const [fullName, setFullName] = useState(initial.fullName);
  const [phoneNumber, setPhoneNumber] = useState(initial.phoneNumber);
  const [occupation, setOccupation] = useState(initial.occupation);
  const [dateOfBirth, setDateOfBirth] = useState(initial.dateOfBirth);
  const [isSaving, setIsSaving] = useState(false);
  const [saved, setSaved] = useState(initial);
  const current = { fullName, phoneNumber, occupation, dateOfBirth };
  const hasUnsavedChanges = (Object.keys(saved) as (keyof PersonalDataValues)[]).some(
    (key) => saved[key] !== current[key],
  );

  const savePersonalData = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setIsSaving(true);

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
        return;
      }

      setSaved(current);
      addToast({ type: "success", message: "Data pribadi berhasil disimpan." });
      router.refresh();
    } catch {
      addToast({ type: "error", message: "Gagal menyimpan data karena gangguan koneksi." });
    } finally {
      setIsSaving(false);
    }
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
      <form className="profile-edit-form" onSubmit={savePersonalData}>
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
        <div className="pf-editor-form-actions">
          {hasUnsavedChanges ? <BarNote>Belum disimpan</BarNote> : null}
          <Button type="submit" variant="outline" size="sm" loading={isSaving}>
            Simpan
          </Button>
        </div>
      </form>
    </section>
  );
}
