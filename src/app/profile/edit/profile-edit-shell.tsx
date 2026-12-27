"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { OwnerProfileResponse, ProfileFieldValue } from "@/server/user-profile/profile-core";
import { useLanguage } from "@/components/language/language-context";
import { useWords } from "@/components/language/use-words";
import { errorMessageFor, refusalCopyKey } from "@/lib/errors/error-copy";
import { PROFILE_EDIT_WORDS } from "@/lib/language/words/profile-edit-words";
import { PROFILE_FILE_WORDS } from "@/lib/language/words/profile-file-words";
import { UI_WORDS } from "@/lib/language/words/ui-words";
import { BANNER_FRAME } from "@/lib/media/image-frames";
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
import { ProfileCollectionsEditor, type OpenInputHandle } from "./profile-collections-editor";
import { AvatarUpload, BannerUpload, ResumeSection } from "./profile-media-controls";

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
  const language = useLanguage();
  const words = useWords(PROFILE_EDIT_WORDS);
  const { media: mediaWords } = useWords(PROFILE_FILE_WORDS);
  const { backArrow } = useWords(UI_WORDS);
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
  // it is mounted again when the refreshed collections arrive. Input typed into it in between would
  // be lost, so its forms rest from the start of the import until then. The resume buttons and the
  // page's Simpan rest for the same time.
  const [collectionsEditorKey, setCollectionsEditorKey] = useState(0);
  const [isCvImportPending, setIsCvImportPending] = useState(false);
  const collectionsRef = useRef<OpenInputHandle>(null);
  const isAwaitingImportedCollections = useRef(false);
  useEffect(() => {
    if (!isAwaitingImportedCollections.current) return;
    isAwaitingImportedCollections.current = false;
    setCollectionsEditorKey((key) => key + 1);
    setIsCvImportPending(false);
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
        const copyKey = refusalCopyKey(
          data?.error?.code,
          data?.error?.details?.fields?.[0],
          words.refusals,
        );
        addToast({
          type: "error",
          message: errorMessageFor(copyKey, words.refusals, words.profileSaveFailed, language),
        });
        return "stopped";
      }

      // A success answer whose body is not JSON still ends in the connection catch below.
      await res.json();
      setSavedFields(sentFields);
      addToast({ type: "success", message: words.profileSavedToast });
      // Re-fetch the /profile server component so it shows the just-saved values.
      router.refresh();
      return "saved";
    } catch {
      addToast({ type: "error", message: words.connectionFailed });
      return "stopped";
    }
  };

  // The bar's one Simpan saves the profile fields, changed or not, then the personal data when it
  // has unsaved changes. It stops at the first section that is refused, whose own toast says which
  // it was, and a section it did not reach keeps its typed values. Nothing is sent while a CV
  // import is pending, so the bio the form still holds cannot overwrite the imported one.
  const saveAll = async () => {
    if (isSavingAll || isCvImportPending) return;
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
            <h2>{words.addressHeading}</h2>
          </div>
          <div className="form-field profile-edit-field">
            <FormLabel htmlFor="profile-username" required>
              {words.usernameLabel}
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
            <h2>{words.identityHeading}</h2>
          </div>
          <div className="pf-identity-media">
            <BannerUpload expectedUserId={expectedUserId} currentUrl={currentBannerUrl} />
            <div className="pf-identity-media-row">
              <AvatarUpload expectedUserId={expectedUserId} currentUrl={currentAvatarUrl} />
              <p className="pf-identity-media-labels">
                <span>
                  <FormLabelText optional>{words.profilePhotoLabel}</FormLabelText>
                  <InfoHint text={mediaWords.avatarHint} label={words.profilePhotoHintName} />
                </span>
                <span>
                  <FormLabelText optional>{words.profileCoverLabel}</FormLabelText>
                  <InfoHint
                    text={mediaWords.bannerHint(BANNER_FRAME)}
                    label={words.profileCoverHintName}
                  />
                </span>
              </p>
            </div>
          </div>
          <div className="pf-field-pair">
            <FieldInput
              label={words.displayNameLabel}
              name="displayName"
              value={displayName}
              onChange={setDisplayName}
            />
            <FieldInput
              label={words.locationLabel}
              name="location"
              value={location}
              onChange={setLocation}
            />
          </div>
          <FieldInput label={words.bioLabel} name="bio" value={bio} onChange={setBio} multiline />
        </section>
      </form>

      <ResumeSection
        expectedUserId={expectedUserId}
        resume={profile.resume}
        onImported={showImportedProfile}
        hasOpenInput={() => collectionsRef.current?.hasOpenInput() === true}
        onImportStarted={() => setIsCvImportPending(true)}
        onImportFailed={() => setIsCvImportPending(false)}
        isCvImportPending={isCvImportPending}
      />

      <ProfileCollectionsEditor
        key={collectionsEditorKey}
        expectedUserId={expectedUserId}
        initial={profile.collections}
        handleRef={collectionsRef}
        isCvImportPending={isCvImportPending}
      />

      <FormActionBar>
        <IconButton
          variant="plain"
          size="back"
          icon="arrow-left"
          label={backArrow.nameWithPage(profilePageName)}
          onClick={() => router.push("/profile")}
        />
        <div className="form-action-bar-end">
          {hasUnsavedChanges ? <BarNote>{words.unsavedNote}</BarNote> : null}
          <Button
            type="button"
            onClick={() => void saveAll()}
            loading={isSavingAll}
            disabled={isCvImportPending}
            leadingIcon={<Icon name="save" />}
          >
            {words.saveButton}
          </Button>
        </div>
      </FormActionBar>
    </div>
  );
}
