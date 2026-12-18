"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { OwnerProfileResponse, ProfileFieldValue } from "@/server/user-profile/profile-core";
import { errorMessageFor } from "@/lib/errors/error-copy";
import { sessionFetch } from "@/lib/session/session-fetch";
import { hasUnsavedFields } from "@/lib/ui/unsaved-fields";
import {
  BarNote,
  Button,
  FormActionBar,
  FormInput,
  FormLabel,
  FormLabelText,
  FormTextarea,
  Icon,
  IconButton,
  InfoHint,
} from "@/components/ui";
import { useToast } from "@/components/ui/primitives";
import {
  PersonalDataCard,
  type PersonalDataCardHandle,
  type PersonalDataValues,
} from "./personal-data-card";
import { ProfileCollectionsEditor } from "./profile-collections-editor";
import {
  AVATAR_HINT,
  AvatarUpload,
  BANNER_HINT,
  BannerUpload,
  ResumeSection,
} from "./profile-media-controls";

// A key "<code>.<field>" holds the sentence for a refusal about one field.
const PROFILE_ERROR_COPY: Partial<Record<string, string>> = {
  "profile_invalid_value.username":
    "Username tidak valid. Gunakan 3 sampai 30 huruf kecil, angka, atau garis bawah.",
  "profile_invalid_value.displayName": "Nama tampil maksimal 120 karakter.",
  "profile_invalid_value.location": "Lokasi maksimal 120 karakter.",
  "profile_invalid_value.bio": "Bio maksimal 300 karakter.",
  profile_username_reserved: "Username ini tidak tersedia.",
  profile_username_taken: "Username sudah dipakai akun lain.",
  profile_username_conflicts_with_institution:
    "Username ini sudah dipakai oleh institusi. Pilih username lain.",
};

const PROFILE_SAVE_FALLBACK = "Gagal menyimpan profil. Coba lagi.";

const refusalCopyKey = (
  code: string | undefined,
  field: string | undefined,
): string | undefined => {
  const fieldKey = `${code}.${field}`;
  return field && PROFILE_ERROR_COPY[fieldKey] ? fieldKey : code;
};

type Props = {
  profile: OwnerProfileResponse;
  expectedUserId: string;
  // The private fields of a candidate, or null for an account that has none to edit.
  personalData: PersonalDataValues | null;
};

const fieldValue = (f: ProfileFieldValue<string | number>): string => {
  if (f.status === "populated") return String(f.value);
  return "";
};

function FieldInput({
  label,
  name,
  value,
  onChange,
  multiline,
}: {
  label: string;
  name: string;
  value: string;
  onChange: (v: string) => void;
  multiline?: boolean;
}) {
  return (
    <div className="form-field profile-edit-field">
      <FormLabel htmlFor={`profile-${name}`} optional>
        {label}
      </FormLabel>
      {multiline ? (
        <FormTextarea
          id={`profile-${name}`}
          name={name}
          value={value}
          onChange={(e) => onChange(e.target.value)}
        />
      ) : (
        <FormInput
          id={`profile-${name}`}
          name={name}
          type="text"
          value={value}
          onChange={(e) => onChange(e.target.value)}
        />
      )}
    </div>
  );
}

export function ProfileEditShell({ profile, expectedUserId, personalData }: Props) {
  const router = useRouter();
  const { addToast } = useToast();
  // The profile page titles itself with the saved display name, or the handle when there is none.
  const profilePageName = fieldValue(profile.displayName) || `@${profile.username}`;

  const [username, setUsername] = useState(profile.username);
  const [displayName, setDisplayName] = useState(fieldValue(profile.displayName));
  const [bio, setBio] = useState(fieldValue(profile.bio));
  const [location, setLocation] = useState(fieldValue(profile.location));
  const currentAvatarUrl =
    profile.avatarUrl.status === "populated" ? profile.avatarUrl.value : null;
  const currentBannerUrl =
    profile.bannerUrl.status === "populated" ? profile.bannerUrl.value : null;

  const [isSavingAll, setIsSavingAll] = useState(false);
  const [savedFields, setSavedFields] = useState({
    username: profile.username,
    displayName: fieldValue(profile.displayName),
    bio: fieldValue(profile.bio),
    location: fieldValue(profile.location),
  });
  const personalDataRef = useRef<PersonalDataCardHandle>(null);
  const [personalDataHasUnsavedChanges, setPersonalDataHasUnsavedChanges] = useState(false);
  const hasUnsavedChanges =
    hasUnsavedFields({ username, displayName, bio, location }, savedFields) ||
    personalDataHasUnsavedChanges;

  // The collections editor keeps its entries in state from the first render, so after a CV import
  // it is mounted again when the refreshed collections arrive.
  const [collectionsEditorKey, setCollectionsEditorKey] = useState(0);
  const isAwaitingImportedCollections = useRef(false);
  useEffect(() => {
    if (!isAwaitingImportedCollections.current) return;
    isAwaitingImportedCollections.current = false;
    setCollectionsEditorKey((key) => key + 1);
  }, [profile.collections]);

  // The import saved the bio on the server when it carried one, so the form shows it as saved.
  const showImportedProfile = (importedBio: string | undefined) => {
    isAwaitingImportedCollections.current = true;
    if (importedBio === undefined) return;
    setBio(importedBio);
    setSavedFields((fields) => ({ ...fields, bio: importedBio }));
  };

  const saveProfileFields = async (): Promise<"saved" | "stopped"> => {
    const sentFields = { username, displayName, bio, location };

    const payload = {
      username: username.trim(),
      displayName: displayName.trim() || null,
      bio: bio.trim() || null,
      location: location.trim() || null,
    };

    try {
      const res = await sessionFetch(expectedUserId, "/api/v1/users/me/profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as {
          error?: { code?: string; details?: { fields?: string[] } };
        } | null;
        const copyKey = refusalCopyKey(data?.error?.code, data?.error?.details?.fields?.[0]);
        addToast({
          type: "error",
          message: errorMessageFor(copyKey, PROFILE_ERROR_COPY, PROFILE_SAVE_FALLBACK),
        });
        return "stopped";
      }

      // A success answer whose body is not JSON still ends in the connection catch below.
      await res.json();
      setSavedFields(sentFields);
      addToast({ type: "success", message: "Profil berhasil disimpan." });
      // Re-fetch the /profile server component so it shows the just-saved values.
      router.refresh();
      return "saved";
    } catch {
      addToast({ type: "error", message: "Gagal terhubung ke server. Coba lagi." });
      return "stopped";
    }
  };

  // The bar's one Simpan saves the profile fields, changed or not, then the personal data when it
  // has unsaved changes. It stops at the first section that is refused, whose own toast says which
  // it was, and a section it did not reach keeps its typed values.
  const saveAll = async () => {
    if (isSavingAll) return;
    setIsSavingAll(true);
    try {
      if ((await saveProfileFields()) !== "saved") return;
      if (personalDataRef.current?.hasUnsavedChanges()) await personalDataRef.current.save();
    } finally {
      setIsSavingAll(false);
    }
  };

  return (
    <div className="profile-edit">
      {personalData ? (
        <PersonalDataCard
          expectedUserId={expectedUserId}
          initial={personalData}
          handleRef={personalDataRef}
          onUnsavedChange={setPersonalDataHasUnsavedChanges}
          onSaveRequested={() => void saveAll()}
        />
      ) : null}

      <form
        className="profile-edit-form"
        onSubmit={(event) => {
          event.preventDefault();
          void saveAll();
        }}
      >
        <section className="page-card">
          <div className="page-card-head">
            <h2>Alamat profil publik</h2>
          </div>
          <div className="form-field profile-edit-field">
            <FormLabel htmlFor="profile-username" required>
              Username
            </FormLabel>
            <FormInput
              id="profile-username"
              type="text"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
            />
          </div>
        </section>

        <section className="page-card">
          <div className="page-card-head">
            <h2>Identitas publik</h2>
          </div>
          <div className="pf-identity-media">
            <BannerUpload expectedUserId={expectedUserId} currentUrl={currentBannerUrl} />
            <div className="pf-identity-media-row">
              <AvatarUpload expectedUserId={expectedUserId} currentUrl={currentAvatarUrl} />
              <p className="pf-identity-media-labels">
                <span>
                  <FormLabelText optional>Foto profil</FormLabelText>
                  <InfoHint text={AVATAR_HINT} label="Info foto profil" />
                </span>
                <span>
                  <FormLabelText optional>Sampul profil</FormLabelText>
                  <InfoHint text={BANNER_HINT} label="Info sampul profil" />
                </span>
              </p>
            </div>
          </div>
          <div className="pf-field-pair">
            <FieldInput
              label="Nama tampil"
              name="displayName"
              value={displayName}
              onChange={setDisplayName}
            />
            <FieldInput label="Lokasi" name="location" value={location} onChange={setLocation} />
          </div>
          <FieldInput label="Bio" name="bio" value={bio} onChange={setBio} multiline />
        </section>
      </form>

      <ResumeSection
        expectedUserId={expectedUserId}
        resume={profile.resume}
        onImported={showImportedProfile}
      />

      <ProfileCollectionsEditor
        key={collectionsEditorKey}
        expectedUserId={expectedUserId}
        initial={profile.collections}
      />

      <FormActionBar>
        <IconButton
          variant="plain"
          size="back"
          icon="arrow-left"
          label={`Kembali ke ${profilePageName}`}
          onClick={() => router.push("/profile")}
        />
        <div className="form-action-bar-end">
          {hasUnsavedChanges ? <BarNote>Belum disimpan</BarNote> : null}
          <Button
            type="button"
            onClick={() => void saveAll()}
            loading={isSavingAll}
            leadingIcon={<Icon name="save" />}
          >
            Simpan
          </Button>
        </div>
      </FormActionBar>
    </div>
  );
}
