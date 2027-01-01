"use client";

import { ChangeEvent, useEffect, useRef, useState } from "react";
import {
  Button,
  FormLabel,
  FormTextarea,
  Icon,
  SideScrollRow,
  StepCard,
  StepCardNote,
  TextWithLinks,
  UploadProgressBar,
} from "@/components/ui";
import { useToast } from "@/components/ui/primitives";
import { useLanguage } from "@/components/language/language-context";
import { useWords } from "@/components/language/use-words";
import { shownStoredText } from "@/lib/accounts/shown-stored-text";
import { errorMessageFor } from "@/lib/errors/error-copy";
import {
  CANDIDATE_PAYMENT_WORDS,
  type CandidatePaymentWords,
} from "@/lib/language/words/candidate-payment-words";
import { COMPETITION_ACTION_WORDS } from "@/lib/language/words/competition-action-words";
import { COMPETITION_PAGE_WORDS } from "@/lib/language/words/competition-page-words";
import { DOCUMENT_REQUEST_WORDS } from "@/lib/language/words/document-request-words";
import { REGISTRATION_PAGE_WORDS } from "@/lib/language/words/registration-page-words";
import { SUBMISSION_WORDS } from "@/lib/language/words/submission-words";
import { sendFileToStorage } from "@/lib/media/send-file-to-storage";
import { useUploadProgress } from "@/lib/media/upload-progress";
import { readErrorCode, sessionFetch } from "@/lib/session/session-fetch";
import {
  preValidateSubmissionFile,
  SUBMISSION_ACCEPT_ATTRIBUTE,
  SUBMISSION_FORMAT_HINT,
  SUBMISSION_MAX_BYTES,
} from "@/lib/submissions/submission-file";
import type { CandidateSubmission } from "@/server/submissions/submission-core";

type ClientSubmission = CandidateSubmission | null;

type SubmissionShellProps = {
  // The place of this card among the steps of the page.
  step: number;
  expectedUserId: string;
  competitionId: string;
  registrationId: string;
  windowOpen: boolean;
  windowClosedMessage: string | null;
  registrationCancelled: boolean;
  uploadsPaused: boolean;
  initialSubmission: ClientSubmission;
};

const SUBMISSION_MAX_MEGABYTES = SUBMISSION_MAX_BYTES / (1024 * 1024);

type SurfaceCopy = Partial<Record<string, string>>;

type SubmissionRefusalSources = {
  words: (typeof SUBMISSION_WORDS)["id"];
  documentWords: (typeof DOCUMENT_REQUEST_WORDS)["id"];
  sendingWords: CandidatePaymentWords;
  registrationWords: (typeof REGISTRATION_PAGE_WORDS)["id"];
};

const submissionErrorCopyOf = ({
  words,
  documentWords,
  sendingWords,
  registrationWords,
}: SubmissionRefusalSources): SurfaceCopy => ({
  ...words.refusals,
  forbidden: sendingWords.refusals.forbidden,
  submission_invalid_payload: documentWords.refusals.document_request_invalid_value,
  submission_registration_not_found: registrationWords.refusals.registration_not_found,
  submission_file_missing: documentWords.finalizeRefusals.document_request_file_not_found,
  submission_upload_unavailable: sendingWords.refusals.manual_proof_upload_unavailable,
  competition_frozen: documentWords.uploadsPaused,
});

const uploadUrlErrorCopyOf = (sources: SubmissionRefusalSources): SurfaceCopy => ({
  ...submissionErrorCopyOf(sources),
  ...sources.sendingWords.uploadAddressRefusals,
  submission_invalid_payload: sources.words.uploadAddressRefusals.submission_invalid_payload,
  submission_invalid_file_type:
    sources.words.uploadAddressRefusals.submission_invalid_file_type(SUBMISSION_FORMAT_HINT),
});

const recordErrorCopyOf = (sources: SubmissionRefusalSources): SurfaceCopy => ({
  ...submissionErrorCopyOf(sources),
  submission_invalid_file_type:
    sources.words.recordRefusals.submission_invalid_file_type(SUBMISSION_MAX_MEGABYTES),
});

// DEC-0344: at most 2,000 characters, and any active member may edit it until the window closes.
const DESCRIPTION_MAX_LENGTH = 2000;

const baseUrl = (competitionId: string, registrationId: string): string =>
  `/api/v1/competitions/${competitionId}/registrations/${registrationId}/submission`;

const toClientSubmission = (raw: unknown): ClientSubmission => {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  return {
    fileName: String(r.fileName ?? ""),
    fileErased: r.fileErased === true,
    version: typeof r.version === "number" ? r.version : Number(r.version ?? 1),
    submittedAt: String(r.submittedAt ?? ""),
    description: typeof r.description === "string" ? r.description : null,
  };
};

export const SubmissionShell = ({
  step,
  expectedUserId,
  competitionId,
  registrationId,
  windowOpen,
  windowClosedMessage,
  registrationCancelled,
  uploadsPaused,
  initialSubmission,
}: SubmissionShellProps) => {
  const [submission, setSubmission] = useState<ClientSubmission>(initialSubmission);
  const { addToast } = useToast();
  const language = useLanguage();
  const words = useWords(SUBMISSION_WORDS);
  const documentWords = useWords(DOCUMENT_REQUEST_WORDS);
  const sendingWords = useWords(CANDIDATE_PAYMENT_WORDS);
  const registrationWords = useWords(REGISTRATION_PAGE_WORDS);
  const { send, saveChanges } = useWords(COMPETITION_ACTION_WORDS).reviewForm;
  const { description: descriptionName } = useWords(COMPETITION_PAGE_WORDS);
  const refusalSources = { words, documentWords, sendingWords, registrationWords };
  const [uploading, setUploading] = useState(false);
  const uploadProgress = useUploadProgress();
  const fileName = submission === null ? "" : shownStoredText(submission.fileName, language);

  useEffect(() => {
    if (registrationCancelled) {
      addToast({
        type: "error",
        message: words.refusals.submission_registration_cancelled,
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [registrationCancelled]);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  // shownDescription is the text the box last took. A save names it, so the server refuses a save
  // that would replace a text the person never saw.
  const [{ descriptionDraft, shownDescription }, setDescriptionBox] = useState({
    descriptionDraft: initialSubmission?.description ?? "",
    shownDescription: initialSubmission?.description ?? null,
  });
  const [savingDescription, setSavingDescription] = useState(false);
  const [openingFile, setOpeningFile] = useState(false);
  const trimmedDescription = descriptionDraft.trim();
  const descriptionChanged = trimmedDescription !== (shownDescription ?? "");

  const url = baseUrl(competitionId, registrationId);
  const fileInputId = `submission-file-${registrationId}`;

  const surfaceError = async (res: Response, surfaceCopy: SurfaceCopy, fallback: string) => {
    const code = await readErrorCode(res);
    addToast({ type: "error", message: errorMessageFor(code, surfaceCopy, fallback, language) });
  };

  const handleFileSelect = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0] ?? null;
    if (file) {
      const problem = preValidateSubmissionFile({ name: file.name, size: file.size }, language);
      if (problem) {
        addToast({ type: "error", message: problem });
        event.target.value = "";
        setSelectedFile(null);
        return;
      }
    }
    setSelectedFile(file);
  };

  // Presign, PUT the bytes to R2, then record the metadata. The server confirms the stored file
  // against its own bytes in that last step, so a file the browser accepted can still be refused.
  const uploadFile = async () => {
    if (!selectedFile || uploading) return;

    const draftAtStart = descriptionDraft;
    const sendsText = descriptionChanged;
    // An untouched box names no text, so the upload keeps what a teammate saved since the load.
    const textChange = sendsText
      ? { description: trimmedDescription || null, shownDescription }
      : {};

    setUploading(true);
    uploadProgress.begin([selectedFile]);
    try {
      const presign = await sessionFetch(expectedUserId, `${url}/upload-url`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ fileName: selectedFile.name, sizeBytes: selectedFile.size }),
      });
      if (!presign.ok) {
        const uploadUrlRefusals = uploadUrlErrorCopyOf(refusalSources);
        await surfaceError(presign, uploadUrlRefusals, sendingWords.uploadAddressFailed);
        return;
      }
      const { uploadUrl, fileKey, contentType } = (await presign.json()) as {
        uploadUrl: string;
        fileKey: string;
        contentType: string;
      };

      // The content type must match the one bound into the signed URL or R2 rejects the signature.
      const put = await sendFileToStorage({
        uploadUrl,
        contentType,
        file: selectedFile,
        progress: uploadProgress,
      });
      if (!put.ok) {
        addToast({ type: "error", message: sendingWords.storageUploadFailed });
        return;
      }

      const record = await sessionFetch(expectedUserId, url, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          fileKey,
          fileName: selectedFile.name,
          fileSizeBytes: selectedFile.size,
          ...textChange,
        }),
      });
      if (!record.ok) {
        await surfaceError(record, recordErrorCopyOf(refusalSources), words.saveFileFailed);
        return;
      }

      const body = (await record.json()) as { submission: unknown };
      const saved = toClientSubmission(body.submission);
      setSubmission(saved);
      const savedDescription = saved?.description ?? null;
      setDescriptionBox((box) => {
        if (box.descriptionDraft === draftAtStart) {
          return {
            descriptionDraft: savedDescription ?? "",
            shownDescription: savedDescription,
          };
        }
        // Text typed while the file was sent stays. It was typed over the answered text only when
        // this upload sent that text.
        return sendsText ? { ...box, shownDescription: savedDescription } : box;
      });
      setSelectedFile(null);
      if (fileInputRef.current) fileInputRef.current.value = "";
      addToast({ type: "success", message: words.uploaded });
    } catch {
      addToast({ type: "error", message: words.connectionFailed });
    } finally {
      uploadProgress.end();
      setUploading(false);
    }
  };

  const saveDescription = async () => {
    if (savingDescription || submission === null) return;
    setSavingDescription(true);
    try {
      const response = await sessionFetch(expectedUserId, url, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          description: trimmedDescription || null,
          version: submission.version,
          submittedAt: submission.submittedAt,
          shownDescription,
        }),
      });
      if (!response.ok) {
        const recordRefusals = recordErrorCopyOf(refusalSources);
        await surfaceError(response, recordRefusals, words.saveDescriptionFailed);
        return;
      }
      const body = (await response.json()) as { submission: unknown };
      const saved = toClientSubmission(body.submission);
      setSubmission(saved);
      setDescriptionBox((box) => ({ ...box, shownDescription: saved?.description ?? null }));
      addToast({ type: "success", message: words.descriptionSaved });
    } catch {
      addToast({ type: "error", message: words.connectionFailed });
    } finally {
      setSavingDescription(false);
    }
  };

  // The server opens a safe type in a new tab and sends anything else as a download (DEC-0347).
  const openOwnFile = async () => {
    if (openingFile) return;
    setOpeningFile(true);
    try {
      const response = await fetch(`${url}/file`, { credentials: "include" });
      if (!response.ok) {
        const recordRefusals = recordErrorCopyOf(refusalSources);
        await surfaceError(response, recordRefusals, documentWords.openFileFailed);
        return;
      }
      const { url: fileUrl } = (await response.json()) as { url: string };
      window.open(fileUrl, "_blank", "noopener,noreferrer");
    } catch {
      addToast({ type: "error", message: documentWords.openFileConnectionFailed });
    } finally {
      setOpeningFile(false);
    }
  };

  const canUpload = !registrationCancelled && windowOpen && !uploadsPaused;
  // With no new file chosen, the one action is saving a changed description of the current file.
  const savesDescriptionOnly = !selectedFile && submission !== null && descriptionChanged;
  const showsClosedNote = !registrationCancelled && !windowOpen;
  // A closed window already says why nothing can be uploaded, so the pause note shows only while
  // the window would otherwise be open.
  const showsPausedNote = uploadsPaused && !registrationCancelled && windowOpen;

  const footer = canUpload ? (
    <div className="stack-xs">
      <div className="step-card-actions">
        {savesDescriptionOnly ? (
          <Button
            type="button"
            onClick={() => void saveDescription()}
            loading={savingDescription}
            variant="outline"
            size="md"
          >
            {saveChanges}
          </Button>
        ) : (
          <Button
            type="button"
            onClick={() => void uploadFile()}
            loading={uploading}
            disabled={!selectedFile}
            variant="primary"
            size="md"
          >
            {send}
          </Button>
        )}
      </div>
      <UploadProgressBar progress={uploadProgress} />
    </div>
  ) : showsClosedNote || showsPausedNote ? (
    <div className="stack-xs">
      {showsClosedNote ? (
        <StepCardNote icon="lock">
          {windowClosedMessage ??
            (submission ? words.entryLocked : words.refusals.submission_window_closed)}
        </StepCardNote>
      ) : null}
      {showsPausedNote ? (
        <StepCardNote icon="pause-circle">{documentWords.uploadsPaused}</StepCardNote>
      ) : null}
    </div>
  ) : undefined;

  return (
    <StepCard
      step={step}
      title={words.cardTitle}
      headingId={`submission-heading-${registrationId}`}
      description={words.cardDescription}
      footer={footer}
    >
      {submission ? (
        <dl className="submission-summary">
          <div>
            <dt>{words.fileNameTerm}</dt>
            <dd className="file-row">
              <span className="file-row-tile" aria-hidden="true">
                <Icon name="file" />
              </span>
              <div className="file-row-text">
                <SideScrollRow as="p" className="file-row-name">
                  {fileName}
                </SideScrollRow>
                {submission.fileErased ? null : (
                  <div className="file-row-actions">
                    <Button
                      type="button"
                      variant="link"
                      size="sm"
                      loading={openingFile}
                      aria-label={words.viewFileName(fileName)}
                      leadingIcon={<Icon name="eye" size="sm" aria-hidden="true" />}
                      onClick={() => void openOwnFile()}
                    >
                      {documentWords.viewFile}
                    </Button>
                  </div>
                )}
              </div>
            </dd>
          </div>
          <div>
            <dt>{words.versionTerm}</dt>
            <dd className="submission-summary-version data-text">{submission.version}</dd>
          </div>
          {submission.description && !canUpload ? (
            <div>
              <dt>{descriptionName}</dt>
              <dd>
                <TextWithLinks className="submission-description" text={submission.description} />
              </dd>
            </div>
          ) : null}
        </dl>
      ) : (
        <p className="step-card-empty">
          <Icon name="file" size="sm" aria-hidden="true" />
          {words.noSubmission}
        </p>
      )}

      {canUpload ? (
        <div className="upload-row">
          <Icon name="upload" size="sm" aria-hidden="true" />
          <div className="upload-row-text">
            <FormLabel htmlFor={fileInputId} required>
              {submission ? words.replaceFile : words.uploadSubmission}
            </FormLabel>
            <p className="form-help" id={`${fileInputId}-hint`}>
              {words.formatsAndSizeLimit(SUBMISSION_FORMAT_HINT)}
            </p>
            {submission ? <p className="form-help">{words.replacementNote}</p> : null}
          </div>
          <div className="upload-row-actions">
            <span className="form-help upload-row-file" title={selectedFile?.name}>
              {selectedFile ? selectedFile.name : sendingWords.noFileChosen}
            </span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => fileInputRef.current?.click()}
              leadingIcon={<Icon name="upload" size="sm" aria-hidden="true" />}
            >
              {sendingWords.chooseFile}
            </Button>
          </div>
          <input
            id={fileInputId}
            ref={fileInputRef}
            type="file"
            accept={SUBMISSION_ACCEPT_ATTRIBUTE}
            onChange={handleFileSelect}
            className="sr-only"
            aria-describedby={`${fileInputId}-hint`}
          />
        </div>
      ) : null}

      {canUpload ? (
        <div className="form-field">
          <FormLabel htmlFor={`${fileInputId}-description`} optional>
            {descriptionName}
          </FormLabel>
          <FormTextarea
            id={`${fileInputId}-description`}
            rows={3}
            value={descriptionDraft}
            maxLength={DESCRIPTION_MAX_LENGTH}
            aria-describedby={`${fileInputId}-description-hint`}
            onChange={(event) => {
              const typed = event.target.value;
              setDescriptionBox((box) => ({ ...box, descriptionDraft: typed }));
            }}
          />
          <p className="form-help" id={`${fileInputId}-description-hint`}>
            {words.descriptionHint}
          </p>
        </div>
      ) : null}
    </StepCard>
  );
};
