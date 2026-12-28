"use client";

import { useRef, useState, type ChangeEvent } from "react";
import { useLanguage } from "@/components/language/language-context";
import { useWords } from "@/components/language/use-words";
import {
  Button,
  FormError,
  FormLabelText,
  Icon,
  IconButton,
  SideScrollRow,
  UploadProgressBar,
} from "@/components/ui";
import { LocalDate } from "@/components/ui/local-date";
import {
  describedByOf,
  FieldError,
  fieldIdOf,
  joinIds,
  type RepostFieldErrors,
} from "@/components/reposts/repost-field-controls";
import type { RepostGuidebookFileValues } from "@/components/reposts/repost-form-values";
import { uploadGuidebookFile } from "@/components/reposts/repost-guidebook-upload";
import { DOCUMENT_ACCEPT, documentRefusalOf } from "@/components/reposts/repost-reading-control";
import { AI_FILL_WORDS } from "@/lib/language/words/ai-fill-words";
import { COMPETITION_REFUSAL_WORDS } from "@/lib/language/words/competition-refusal-words";
import { DOCUMENT_REQUEST_WORDS } from "@/lib/language/words/document-request-words";
import { REPOST_FORM_WORDS } from "@/lib/language/words/repost-form-words";
import { useUploadProgress } from "@/lib/media/upload-progress";
import { categoryFieldKey } from "@/lib/reposts/repost-field-labels";

export type RepostGuidebookUploadRoute = {
  apiBasePath: string;
  expectedUserId: string | null;
  // The repost the file is attached to. A form without a saved repost creates its draft here, and
  // resolves to null when that was refused and the form shows why.
  resolveCompetitionId: () => Promise<string | null>;
};

function StoredGuidebookFile({
  file,
  isRemoveDisabled,
  onRemove,
}: {
  file: RepostGuidebookFileValues;
  isRemoveDisabled: boolean;
  onRemove: () => void;
}) {
  const words = useWords(REPOST_FORM_WORDS).branches.guidebookFile;
  const { viewFile } = useWords(DOCUMENT_REQUEST_WORDS);
  return (
    <div className="file-row">
      <span className="file-row-tile" aria-hidden="true">
        <Icon name="file" />
      </span>
      <div className="file-row-text">
        <SideScrollRow as="p" className="file-row-name">
          {file.fileName}
        </SideScrollRow>
        <div className="file-row-actions">
          {file.openPath === null ? null : (
            <a
              className="ui-button"
              data-variant="link"
              data-size="sm"
              href={file.openPath}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={words.viewName}
            >
              <Icon name="eye" size="sm" aria-hidden="true" />
              <span>{viewFile}</span>
            </a>
          )}
          <IconButton
            variant="plain"
            icon="trash"
            label={words.deleteName}
            disabled={isRemoveDisabled}
            onClick={onRemove}
          />
          <span className="record-meta">
            {words.uploadedLead} <LocalDate value={file.uploadedAt} format="shortDate" />
          </span>
        </div>
      </div>
    </div>
  );
}

/**
 * The guidebook file of one cabang. A chosen file is uploaded at once and handed to onChange, and
 * the cabang names it from the next save on.
 */
export function RepostGuidebookFile({
  position,
  file,
  errors,
  uploadRoute,
  onChange,
}: {
  position: number;
  file: RepostGuidebookFileValues | null;
  errors: RepostFieldErrors;
  uploadRoute: RepostGuidebookUploadRoute;
  onChange: (file: RepostGuidebookFileValues | null) => void;
}) {
  const language = useLanguage();
  const words = useWords(REPOST_FORM_WORDS).branches.guidebookFile;
  const { chooseDocumentButton } = useWords(AI_FILL_WORDS);
  const { requestNotSent } = useWords(COMPETITION_REFUSAL_WORDS);
  const progress = useUploadProgress();
  const inputRef = useRef<HTMLInputElement>(null);
  const [isUploading, setIsUploading] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const errorKey = categoryFieldKey(position, "guidebookFileId");
  const buttonId = fieldIdOf(errorKey);
  const labelId = `${buttonId}-label`;
  const rulesId = `${buttonId}-rules`;
  const failureId = `${buttonId}-upload-error`;

  const uploadChosenFile = async (chosen: File) => {
    setIsUploading(true);
    progress.begin([chosen]);
    try {
      const competitionId = await uploadRoute.resolveCompetitionId();
      if (competitionId === null) return;
      const { apiBasePath, expectedUserId } = uploadRoute;
      const route = { apiBasePath, expectedUserId, competitionId };
      const upload = await uploadGuidebookFile(route, chosen, progress, language);
      if ("refusal" in upload) {
        setFailure(upload.refusal);
        return;
      }
      onChange(upload.value);
    } catch {
      setFailure(requestNotSent);
    } finally {
      progress.end();
      setIsUploading(false);
    }
  };

  const chooseFile = (event: ChangeEvent<HTMLInputElement>) => {
    const chosen = event.target.files?.[0] ?? null;
    event.target.value = "";
    if (chosen === null) return;
    const refusal = documentRefusalOf(chosen, language);
    setFailure(refusal);
    if (refusal !== null) return;
    void uploadChosenFile(chosen);
  };

  const removeFile = () => {
    onChange(null);
    document.getElementById(buttonId)?.focus();
  };

  return (
    <div className="stack-sm" role="group" aria-labelledby={labelId}>
      <FormLabelText id={labelId} optional>
        {words.fileLabel}
      </FormLabelText>
      <input
        id={`${buttonId}-input`}
        ref={inputRef}
        type="file"
        hidden
        accept={DOCUMENT_ACCEPT}
        onChange={chooseFile}
      />
      {file === null ? null : (
        <StoredGuidebookFile file={file} isRemoveDisabled={isUploading} onRemove={removeFile} />
      )}
      <div className="cluster">
        <Button
          id={buttonId}
          variant="outline"
          leadingIcon={<Icon name="upload" />}
          loading={isUploading}
          aria-label={words.uploadName}
          aria-invalid={errors[errorKey] ? true : undefined}
          aria-describedby={joinIds(
            rulesId,
            failure ? failureId : undefined,
            describedByOf(errorKey, errors),
          )}
          onClick={() => inputRef.current?.click()}
        >
          {chooseDocumentButton}
        </Button>
        <p className="form-help" id={rulesId}>
          {words.rules}
        </p>
      </div>
      <UploadProgressBar progress={progress} />
      {failure ? <FormError id={failureId}>{failure}</FormError> : null}
      <FieldError errorKey={errorKey} errors={errors} />
    </div>
  );
}
