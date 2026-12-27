"use client";

import { useCallback, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  Button,
  CheckboxField,
  Icon,
  IconButton,
  InfoHint,
  SideScrollRow,
  Spinner,
  UploadProgressBar,
} from "@/components/ui";
import { useModal, useToast, type ModalOutcome } from "@/components/ui/primitives";
import { useLanguage } from "@/components/language/language-context";
import { useWords } from "@/components/language/use-words";
import { PROFILE_FILE_WORDS } from "@/lib/language/words/profile-file-words";
import { CroppedImageUpload } from "@/components/media/cropped-image-upload";
import { AVATAR_FRAME, BANNER_FRAME } from "@/lib/media/image-frames";
import { useUploadProgress } from "@/lib/media/upload-progress";
import {
  PROFILE_FILE_RULES,
  RESUME_DOCX_MIME_TYPE,
  RESUME_PDF_MIME_TYPE,
} from "@/server/user-profile/profile-files-core";
import type { OwnerResume } from "@/server/user-profile/profile-collections-core";
import { CvReadingPanel } from "./cv-reading-panel";
import { ownerFetch, uploadProfileFile } from "./profile-file-upload";

const PROFILE_UPLOAD_BASE = "/api/v1/users/me/profile";
const RESUME_ACCEPT = `${RESUME_PDF_MIME_TYPE},${RESUME_DOCX_MIME_TYPE},.pdf,.docx`;

type ResumeAction = "upload" | "remove" | "visibility";

function formatBytes(bytes: number | null): string {
  if (!bytes) return "";
  const mb = bytes / (1024 * 1024);
  return mb >= 1 ? `${mb.toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

// ── Avatar ──────────────────────────────────────────────────────────────────

export function AvatarUpload({
  expectedUserId,
  currentUrl,
}: {
  expectedUserId: string;
  currentUrl: string | null;
}) {
  const { media: words } = useWords(PROFILE_FILE_WORDS);
  return (
    <div className="pf-media pf-media-photo">
      <CroppedImageUpload
        expectedUserId={expectedUserId}
        currentUrl={currentUrl}
        controls="icons"
        copy={{
          frame: AVATAR_FRAME,
          shape: "blob",
          rules: PROFILE_FILE_RULES.avatar,
          basePath: `${PROFILE_UPLOAD_BASE}/uploads/avatar`,
          modalTitle: words.avatarCropTitle,
          saveLabel: words.saveButton,
          uploadLabel: words.avatarChangeButton,
          removeLabel: words.avatarRemoveName,
          uploadedMessage: words.avatarUploaded,
          removedMessage: words.avatarRemoved,
          hint: words.avatarHint,
        }}
        preview={
          <span className="pf-media-avatar">
            {currentUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={currentUrl} alt="" />
            ) : (
              <Icon name="user" size="lg" aria-hidden="true" />
            )}
          </span>
        }
      />
    </div>
  );
}

// ── Banner ──────────────────────────────────────────────────────────────────

export function BannerUpload({
  expectedUserId,
  currentUrl,
}: {
  expectedUserId: string;
  currentUrl: string | null;
}) {
  const { media: words } = useWords(PROFILE_FILE_WORDS);
  return (
    <div className="pf-media pf-media-cover">
      <CroppedImageUpload
        expectedUserId={expectedUserId}
        currentUrl={currentUrl}
        controls="icons"
        copy={{
          frame: BANNER_FRAME,
          shape: "rect",
          rules: PROFILE_FILE_RULES.banner,
          basePath: `${PROFILE_UPLOAD_BASE}/uploads/banner`,
          modalTitle: words.bannerCropTitle,
          saveLabel: words.saveButton,
          uploadLabel: words.bannerChangeButton,
          removeLabel: words.bannerRemoveName,
          uploadedMessage: words.bannerUploaded,
          removedMessage: words.bannerRemoved,
          hint: words.bannerHint(BANNER_FRAME),
        }}
        preview={
          <span className="pf-media-banner">
            {currentUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={currentUrl} alt="" />
            ) : null}
          </span>
        }
      />
    </div>
  );
}

// ── Resume ────────────────────────────────────────────────────────────────────

export function ResumeSection({
  expectedUserId,
  resume,
  onImported,
  hasOpenInput,
  onImportStarted,
  onImportFailed,
  isCvImportPending,
}: {
  expectedUserId: string;
  resume: OwnerResume | null;
  onImported: (importedBio: string | undefined) => void;
  hasOpenInput: () => boolean;
  onImportStarted: () => void;
  onImportFailed: () => void;
  // While true the stored resume is neither replaced nor removed. A second reading that fails
  // would free the page's forms before the first import ends.
  isCvImportPending: boolean;
}) {
  const router = useRouter();
  const { addToast } = useToast();
  const { openModal } = useModal();
  const language = useLanguage();
  const fileWords = useWords(PROFILE_FILE_WORDS);
  const words = fileWords.resume;
  const inputRef = useRef<HTMLInputElement>(null);
  const [runningAction, setRunningAction] = useState<ResumeAction | null>(null);
  // Pending until the page rendered again by the server, with the saved value, is on screen.
  const [isShowingSavedVisibility, startShowingSavedVisibility] = useTransition();
  const uploadProgress = useUploadProgress();
  const isSavingVisibility = runningAction === "visibility" || isShowingSavedVisibility;
  const isBusy = runningAction !== null || isShowingSavedVisibility;
  const isPickDisabled = isCvImportPending || (isBusy && runningAction !== "upload");
  const isRemoveDisabled = isCvImportPending || (isBusy && runningAction !== "remove");
  // Counts the uploads whose text has been sent to be read; the panel of each one is its own mount.
  const [readingCount, setReadingCount] = useState(0);
  const [isReadingOpen, setIsReadingOpen] = useState(false);

  const refresh = () => router.refresh();
  const closeReading = useCallback(() => setIsReadingOpen(false), []);

  const uploadResume = async (file: File): Promise<ModalOutcome> => {
    setRunningAction("upload");
    uploadProgress.begin([file]);
    try {
      const result = await uploadProfileFile(
        expectedUserId,
        "resume",
        { uploadUrlPath: "/uploads/resume/upload-url", recordPath: "/uploads/resume" },
        file,
        uploadProgress,
        language,
      );
      if (!result.ok) return result;
      addToast({ type: "success", message: words.uploaded });
      setReadingCount((count) => count + 1);
      setIsReadingOpen(true);
      refresh();
      return { ok: true };
    } finally {
      uploadProgress.end();
      setRunningAction(null);
    }
  };

  const uploadFirstResume = async (file: File) => {
    const outcome = await uploadResume(file);
    if (!outcome.ok) addToast({ type: "error", message: outcome.message });
  };

  // The stored resume is gone once the new one is saved, so replacing it asks first.
  const confirmReplacingResume = (current: OwnerResume, file: File) => {
    openModal({
      title: words.replaceTitle,
      body: (
        <div className="stack-sm">
          <p>{words.replaceBody(current.fileName, file.name)}</p>
          <UploadProgressBar progress={uploadProgress} />
        </div>
      ),
      actions: [
        { label: words.cancelButton },
        { label: words.replaceButton, variant: "primary", onClick: () => uploadResume(file) },
      ],
    });
  };

  const onFile = (file: File | undefined) => {
    if (inputRef.current) inputRef.current.value = "";
    if (!file) return;
    if (resume) {
      confirmReplacingResume(resume, file);
      return;
    }
    void uploadFirstResume(file);
  };

  const onRemove = async () => {
    setRunningAction("remove");
    const result = await ownerFetch(
      expectedUserId,
      "/uploads/resume",
      { method: "DELETE" },
      fileWords.removeFailed,
      language,
    );
    setRunningAction(null);
    if (!result.ok) {
      addToast({ type: "error", message: result.message });
      return;
    }
    addToast({ type: "success", message: words.removed });
    refresh();
  };

  const onToggleVisibility = async (isPublic: boolean) => {
    setRunningAction("visibility");
    const result = await ownerFetch(
      expectedUserId,
      "/uploads/resume",
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isPublic }),
      },
      fileWords.visibilityFailed,
      language,
    );
    setRunningAction(null);
    if (!result.ok) {
      addToast({ type: "error", message: result.message });
      return;
    }
    startShowingSavedVisibility(refresh);
  };

  return (
    <section className="page-card">
      <div className="page-card-head">
        <h2 className="heading-with-hint">
          {words.heading}
          <InfoHint text={words.overwriteNote} label={words.overwriteHintName} tone="warning" />
        </h2>
      </div>

      {resume ? (
        <>
          <div className="file-row pf-resume-row">
            <span className="file-row-tile" aria-hidden="true">
              <Icon name="file" />
            </span>
            <div className="file-row-text">
              <SideScrollRow as="p" className="file-row-name">
                {resume.fileName}
              </SideScrollRow>
              <div className="file-row-actions">
                {resume.downloadUrl ? (
                  <a
                    className="ui-button"
                    data-variant="link"
                    data-size="sm"
                    href={resume.downloadUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    <Icon name="eye" size="sm" aria-hidden="true" />
                    <span>{words.viewLink}</span>
                  </a>
                ) : null}
                <span className="record-meta">{formatBytes(resume.sizeBytes)}</span>
              </div>
            </div>
            <div className="pf-resume-actions">
              <Button
                type="button"
                variant="outline"
                size="sm"
                loading={runningAction === "upload"}
                disabled={isPickDisabled}
                onClick={() => inputRef.current?.click()}
                leadingIcon={<Icon name="upload" size="sm" aria-hidden="true" />}
              >
                {words.pickButton}
              </Button>
              <IconButton
                icon="trash"
                label={words.removeName}
                variant="outline"
                loading={runningAction === "remove"}
                disabled={isRemoveDisabled}
                onClick={onRemove}
              />
            </div>
          </div>
          <div className="pf-resume-check">
            <CheckboxField
              className="pf-editor-check"
              checked={resume.isPublic}
              disabled={isBusy}
              aria-busy={isSavingVisibility || undefined}
              onChange={(e) => onToggleVisibility(e.target.checked)}
            >
              {words.publicCheckbox}
            </CheckboxField>
            {/* The spinner takes the place of the ⓘ so that the label does not wrap on a phone. */}
            {isSavingVisibility ? (
              <Spinner size="sm" />
            ) : (
              <InfoHint text={words.privacyNote} label={words.privacyHintName} />
            )}
          </div>
        </>
      ) : (
        <div className="pf-media-actions">
          <Button
            type="button"
            variant="outline"
            size="sm"
            loading={runningAction === "upload"}
            disabled={isPickDisabled}
            onClick={() => inputRef.current?.click()}
            leadingIcon={<Icon name="upload" size="sm" aria-hidden="true" />}
          >
            {words.pickButton}
          </Button>
          <UploadProgressBar progress={uploadProgress} />
          <p className="pf-media-hint">{words.fileRule}</p>
        </div>
      )}

      {isReadingOpen ? (
        <CvReadingPanel
          key={readingCount}
          expectedUserId={expectedUserId}
          onImported={onImported}
          onFinished={closeReading}
          hasOpenInput={hasOpenInput}
          onImportStarted={onImportStarted}
          onImportFailed={onImportFailed}
        />
      ) : null}

      <input
        ref={inputRef}
        type="file"
        accept={RESUME_ACCEPT}
        className="pf-visually-hidden"
        onChange={(e) => onFile(e.target.files?.[0])}
      />
    </section>
  );
}
