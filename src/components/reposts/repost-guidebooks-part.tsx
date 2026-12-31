"use client";

// The guidebooks of the whole repost, one row per link or file.

import { useEffect, useRef, useState, type ChangeEvent } from "react";
import { useLanguage } from "@/components/language/language-context";
import { useWords } from "@/components/language/use-words";
import {
  Button,
  FormError,
  FormField,
  FormInput,
  FormInputWithLimit,
  FormLabel,
  Icon,
  IconButton,
  InfoHint,
  SideScrollRow,
  UploadProgressBar,
} from "@/components/ui";
import { LocalDate } from "@/components/ui/local-date";
import { useToast } from "@/components/ui/primitives";
import {
  describedByOf,
  FieldError,
  fieldIdOf,
  joinIds,
  type RepostFieldErrors,
} from "@/components/reposts/repost-field-controls";
import {
  newGuidebookKey,
  type RepostGuidebookFileValues,
  type RepostGuidebookValues,
} from "@/components/reposts/repost-form-values";
import { uploadGuidebookFile } from "@/components/reposts/repost-guidebook-upload";
import { DOCUMENT_ACCEPT, documentRefusalOf } from "@/components/reposts/repost-reading-control";
import { COMPETITION_REFUSAL_WORDS } from "@/lib/language/words/competition-refusal-words";
import { DOCUMENT_REQUEST_WORDS } from "@/lib/language/words/document-request-words";
import { REPOST_FORM_WORDS } from "@/lib/language/words/repost-form-words";
import { useUploadProgress } from "@/lib/media/upload-progress";
import { guidebookFieldKey } from "@/lib/reposts/repost-field-labels";
import {
  MAX_REPOST_GUIDEBOOK_NAME_LENGTH,
  MAX_REPOST_GUIDEBOOKS,
} from "@/lib/reposts/repost-limits";

export type RepostGuidebookUploadRoute = {
  apiBasePath: string;
  expectedUserId: string | null;
  // The repost the file is attached to. A form without a saved repost creates its draft here, and
  // resolves to null when that was refused and the form shows why.
  resolveCompetitionId: () => Promise<string | null>;
};

const HEADING_ID = "repost-guidebooks-heading";
const ADD_LINK_ID = "repost-guidebooks-add-link";
const UPLOAD_ID = "repost-guidebooks-upload";
const RULES_ID = `${UPLOAD_ID}-rules`;
const LIMIT_ID = `${UPLOAD_ID}-limit`;
const FAILURE_ID = `${UPLOAD_ID}-error`;

function StoredGuidebookFile({
  number,
  file,
}: {
  number: number;
  file: RepostGuidebookFileValues;
}) {
  const words = useWords(REPOST_FORM_WORDS).guidebooks;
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
              aria-label={words.numberedViewName(number)}
            >
              <Icon name="eye" size="sm" aria-hidden="true" />
              <span>{viewFile}</span>
            </a>
          )}
          <span className="record-meta">
            {words.uploadedLead} <LocalDate value={file.uploadedAt} format="shortDate" />
          </span>
        </div>
      </div>
    </div>
  );
}

function GuidebookRow({
  position,
  guidebook,
  errors,
  onChange,
  onRemove,
}: {
  position: number;
  guidebook: RepostGuidebookValues;
  errors: RepostFieldErrors;
  onChange: (patch: Partial<RepostGuidebookValues>) => void;
  onRemove: () => void;
}) {
  const words = useWords(REPOST_FORM_WORDS).guidebooks;
  const nameKey = guidebookFieldKey(position, "name");
  const urlKey = guidebookFieldKey(position, "url");
  const fileKey = guidebookFieldKey(position, "fileId");
  const number = position + 1;
  return (
    <li className="edit-contact-entry">
      <span className="edit-number-mark" aria-hidden="true">
        {number}
      </span>
      <div className="edit-contact-fields">
        <FormField>
          <FormLabel htmlFor={fieldIdOf(nameKey)} optional>
            {words.nameLabel}
          </FormLabel>
          <FormInputWithLimit
            id={fieldIdOf(nameKey)}
            value={guidebook.name}
            maxLength={MAX_REPOST_GUIDEBOOK_NAME_LENGTH}
            placeholder={words.namePlaceholder}
            aria-invalid={errors[nameKey] ? true : undefined}
            aria-describedby={describedByOf(nameKey, errors)}
            onChange={(event) => onChange({ name: event.target.value })}
          />
          <FieldError errorKey={nameKey} errors={errors} />
        </FormField>
        {guidebook.file === null ? (
          <FormField>
            <FormLabel htmlFor={fieldIdOf(urlKey)} required>
              {words.linkLabel}
            </FormLabel>
            <FormInput
              id={fieldIdOf(urlKey)}
              type="url"
              value={guidebook.url}
              aria-invalid={errors[urlKey] ? true : undefined}
              aria-describedby={describedByOf(urlKey, errors)}
              onChange={(event) => onChange({ url: event.target.value })}
            />
            <FieldError errorKey={urlKey} errors={errors} />
          </FormField>
        ) : (
          <div
            className="stack-xs repost-guidebook-file"
            aria-invalid={errors[fileKey] ? true : undefined}
            aria-describedby={describedByOf(fileKey, errors)}
          >
            <StoredGuidebookFile number={number} file={guidebook.file} />
            <FieldError errorKey={fileKey} errors={errors} />
          </div>
        )}
      </div>
      <IconButton
        variant="outline"
        icon="trash"
        className="remove-row-button"
        label={words.removeName(number)}
        onClick={onRemove}
      />
    </li>
  );
}

// The two actions under the rows. A chosen file is uploaded at once and handed to onUploaded.
function GuidebookActions({
  isFull,
  uploadRoute,
  onAddLink,
  onUploaded,
}: {
  isFull: boolean;
  uploadRoute: RepostGuidebookUploadRoute;
  onAddLink: () => void;
  onUploaded: (file: RepostGuidebookFileValues) => void;
}) {
  const language = useLanguage();
  const words = useWords(REPOST_FORM_WORDS).guidebooks;
  const { requestNotSent } = useWords(COMPETITION_REFUSAL_WORDS);
  const progress = useUploadProgress();
  const inputRef = useRef<HTMLInputElement>(null);
  const [isUploading, setIsUploading] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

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
      onUploaded(upload.value);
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

  return (
    <div className="stack-sm">
      <input
        id={`${UPLOAD_ID}-input`}
        ref={inputRef}
        type="file"
        hidden
        accept={DOCUMENT_ACCEPT}
        onChange={chooseFile}
      />
      <div className="cluster">
        <Button
          id={ADD_LINK_ID}
          variant="outline"
          leadingIcon={<Icon name="plus" />}
          disabled={isFull}
          aria-describedby={isFull ? LIMIT_ID : undefined}
          onClick={onAddLink}
        >
          {words.addLink}
        </Button>
        <Button
          id={UPLOAD_ID}
          variant="outline"
          leadingIcon={<Icon name="upload" />}
          loading={isUploading}
          disabled={isFull}
          aria-describedby={joinIds(
            RULES_ID,
            isFull ? LIMIT_ID : undefined,
            failure ? FAILURE_ID : undefined,
          )}
          onClick={() => inputRef.current?.click()}
        >
          {words.uploadFile}
        </Button>
        <p className="form-help" id={RULES_ID}>
          {words.rules}
        </p>
      </div>
      {isFull ? (
        <p className="form-help" id={LIMIT_ID}>
          {words.limit(MAX_REPOST_GUIDEBOOKS)}
        </p>
      ) : null}
      <UploadProgressBar progress={progress} />
      {failure ? <FormError id={FAILURE_ID}>{failure}</FormError> : null}
    </div>
  );
}

export function RepostGuidebooksPart({
  guidebooks,
  errors,
  uploadRoute,
  onChange,
}: {
  guidebooks: RepostGuidebookValues[];
  errors: RepostFieldErrors;
  uploadRoute: RepostGuidebookUploadRoute;
  onChange: (guidebooks: RepostGuidebookValues[]) => void;
}) {
  const words = useWords(REPOST_FORM_WORDS).guidebooks;
  const { addToast } = useToast();
  const sectionRef = useRef<HTMLElement>(null);
  const [removal, setRemoval] = useState<{ row: number } | null>(null);
  const isFull = guidebooks.length >= MAX_REPOST_GUIDEBOOKS;

  // An upload ends in a handler of the render that started it, so the list the form holds by then
  // is read from this ref.
  const guidebooksRef = useRef(guidebooks);
  useEffect(() => {
    guidebooksRef.current = guidebooks;
  }, [guidebooks]);

  // The bin that was pressed is gone, so focus goes to the bin now in its place, to the one before
  // it, or to the add button once no row is left.
  useEffect(() => {
    if (removal === null) return;
    const section = sectionRef.current;
    if (!section) return;
    const bins = section.querySelectorAll<HTMLButtonElement>(".remove-row-button");
    const addButton = section.querySelector<HTMLButtonElement>(`#${ADD_LINK_ID}`);
    const target = bins[Math.min(removal.row, bins.length - 1)] ?? addButton;
    target?.focus();
  }, [removal]);

  // The add that fills the list disables both actions, so focus goes to the row it made.
  const [fillingAdd, setFillingAdd] = useState<{ row: number } | null>(null);
  useEffect(() => {
    if (fillingAdd === null) return;
    const rows = sectionRef.current?.querySelectorAll(".edit-contact-entry");
    const firstField = rows?.[fillingAdd.row]?.querySelector("input");
    firstField?.focus();
  }, [fillingAdd]);
  const focusRowThatFillsList = (row: number) => {
    if (row + 1 >= MAX_REPOST_GUIDEBOOKS) setFillingAdd({ row });
  };

  const changeRow = (row: number, patch: Partial<RepostGuidebookValues>) => {
    onChange(guidebooks.map((entry, at) => (at === row ? { ...entry, ...patch } : entry)));
  };
  const removeRow = (row: number) => {
    onChange(guidebooks.filter((_, at) => at !== row));
    setRemoval({ row });
  };
  const addLink = () => {
    onChange([...guidebooks, { key: newGuidebookKey(), name: "", url: "", file: null }]);
    focusRowThatFillsList(guidebooks.length);
  };
  // An upload ends on its own time, so it takes the focus from nothing the person has moved to.
  const addUploadedFile = (file: RepostGuidebookFileValues) => {
    const current = guidebooksRef.current;
    if (current.length >= MAX_REPOST_GUIDEBOOKS) {
      const message = words.notKept(file.fileName, MAX_REPOST_GUIDEBOOKS);
      addToast({ type: "error", message });
      return;
    }
    onChange([...current, { key: newGuidebookKey(), name: "", url: "", file }]);
    const active = document.activeElement;
    const isOnAddAction = active?.id === ADD_LINK_ID || active?.id === UPLOAD_ID;
    if (active === document.body || isOnAddAction) focusRowThatFillsList(current.length);
  };

  return (
    <section ref={sectionRef} className="stack-md repost-lomba-group" aria-labelledby={HEADING_ID}>
      <div className="section-heading cabang-card-heading">
        <span className="form-label-row">
          <h3 className="section-title" id={HEADING_ID}>
            {words.heading}
          </h3>
          <InfoHint text={words.hint} />
        </span>
        <span className="cabang-card-actions">
          <span className="form-counter">{`${guidebooks.length}/${MAX_REPOST_GUIDEBOOKS}`}</span>
        </span>
      </div>
      {/* Marked as a whole on a refusal of the list, so its first control takes the focus. */}
      <div
        className="stack-md"
        aria-invalid={errors.guidebooks ? true : undefined}
        aria-describedby={describedByOf("guidebooks", errors)}
      >
        {guidebooks.length === 0 ? null : (
          <ol className="edit-contact-list">
            {guidebooks.map((guidebook, position) => (
              <GuidebookRow
                key={guidebook.key}
                position={position}
                guidebook={guidebook}
                errors={errors}
                onChange={(patch) => changeRow(position, patch)}
                onRemove={() => removeRow(position)}
              />
            ))}
          </ol>
        )}
        <GuidebookActions
          isFull={isFull}
          uploadRoute={uploadRoute}
          onAddLink={addLink}
          onUploaded={addUploadedFile}
        />
      </div>
      <FieldError errorKey="guidebooks" errors={errors} />
    </section>
  );
}
