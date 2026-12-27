"use client";

import {
  useRef,
  useState,
  type ChangeEvent,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { useLanguage } from "@/components/language/language-context";
import { useWords } from "@/components/language/use-words";
import {
  Button,
  FormError,
  Icon,
  IconButton,
  InfoHint,
  Spinner,
  UploadProgressBar,
} from "@/components/ui";
import { useToast } from "@/components/ui/primitives";
import { repostApiFetch } from "@/components/reposts/repost-api-fetch";
import {
  RepostTextField,
  type RepostFieldErrors,
} from "@/components/reposts/repost-field-controls";
import { jsonRequest, toRefusal } from "@/components/reposts/repost-form-refusal";
import type { RepostFormValues } from "@/components/reposts/repost-form-values";
import type { RepostCheckNotes } from "@/components/reposts/repost-reading-check-rows";
import { proposalToFormValues } from "@/components/reposts/repost-reading-fill";
import { RepostReadingPanel, websiteSkipLineOf } from "@/components/reposts/repost-reading-panel";
import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { AI_FILL_WORDS } from "@/lib/language/words/ai-fill-words";
import { BRANCH_EDITOR_WORDS } from "@/lib/language/words/branch-editor-words";
import { COMPETITION_REFUSAL_WORDS } from "@/lib/language/words/competition-refusal-words";
import { COMPETITION_SECTION_WORDS } from "@/lib/language/words/competition-section-words";
import { REPOST_REFUSAL_WORDS } from "@/lib/language/words/repost-refusal-words";
import { sendFileToStorage } from "@/lib/media/send-file-to-storage";
import { useUploadProgress, type UploadProgress } from "@/lib/media/upload-progress";
import { READING_DOCUMENT_RULES } from "@/lib/reposts/repost-reading-document-rules";
import type { RepostReadingResult } from "@/server/reposts/repost-reading-service";

const DOCUMENT_EXTENSIONS_BY_MIME_TYPE = Object.entries(READING_DOCUMENT_RULES.extensions);
const DOCUMENT_MIME_TYPES = DOCUMENT_EXTENSIONS_BY_MIME_TYPE.map(([mimeType]) => mimeType);
const DOCUMENT_ACCEPT = [
  ...DOCUMENT_EXTENSIONS_BY_MIME_TYPE.map(([, extension]) => `.${extension}`),
  ...DOCUMENT_MIME_TYPES,
].join(",");

export { NOTHING_FOUND_MESSAGE } from "@/components/institution/dokumen-lomba-texts";

const READ_BUTTON_ID = "repost-reading-button";
const DOCUMENT_INPUT_ID = "repost-reading-document";
const PRIVACY_PAGE_SECTION = "/kebijakan-privasi#info-lomba-pihak-lain";

export type ReadingRoute = {
  expectedUserId: string | null;
  apiBasePath: string;
  competitionId: string;
};

export type ReadingOutcome<Value> =
  | { value: Value }
  | { refusal: string; fieldErrors?: RepostFieldErrors };

export const WEBSITE_FIELD_KEY = "websiteUrl";

// Some browsers give a PDF or a DOCX no type, and the server signs the upload with the exact type,
// so a typeless file takes the type its extension names.
const documentMimeTypeOf = (file: File): string => {
  if (file.type !== "") return file.type;
  const lowerCaseName = file.name.toLowerCase();
  const match = DOCUMENT_EXTENSIONS_BY_MIME_TYPE.find(([, extension]) =>
    lowerCaseName.endsWith(`.${extension}`),
  );
  return match ? match[0] : "";
};

export const documentRefusalOf = (file: File, language: AppLanguage): string | null => {
  const words = wordsIn(AI_FILL_WORDS, language);
  if (!DOCUMENT_MIME_TYPES.includes(documentMimeTypeOf(file))) return words.documentWrongType;
  if (file.size > READING_DOCUMENT_RULES.maxBytes) return words.documentTooLarge;
  return null;
};

// The grant is signed with the declared size, so it must be the file's exact byte length.
export const uploadReadingDocument = async (
  route: ReadingRoute,
  file: File,
  progress: UploadProgress,
  language: AppLanguage,
): Promise<ReadingOutcome<string>> => {
  const { documentUploadFailed } = wordsIn(AI_FILL_WORDS, language);
  const mimeType = documentMimeTypeOf(file);
  const grantResponse = await repostApiFetch(
    route.expectedUserId,
    `${route.apiBasePath}/${route.competitionId}/reading-document-upload-url`,
    jsonRequest("POST", { mimeType, sizeBytes: file.size }),
  );
  if (!grantResponse.ok) {
    const { hostedFileRefusals } = wordsIn(BRANCH_EDITOR_WORDS, language);
    const refusal = await toRefusal(
      grantResponse,
      documentUploadFailed,
      undefined,
      hostedFileRefusals,
      language,
    );
    return { refusal: refusal.message };
  }
  const grant = (await grantResponse.json()) as { uploadUrl: string; fileKey: string };
  const put = await sendFileToStorage({
    uploadUrl: grant.uploadUrl,
    contentType: mimeType,
    file,
    progress,
  });
  if (!put.ok) return { refusal: documentUploadFailed };
  return { value: grant.fileKey };
};

export type ReadingRequestBody = {
  caption?: string;
  documentKey: string | undefined;
  websiteUrl: string | undefined;
};

export async function requestReading<Result>(
  route: ReadingRoute,
  body: ReadingRequestBody,
  language: AppLanguage,
): Promise<ReadingOutcome<Result>> {
  const response = await repostApiFetch(
    route.expectedUserId,
    `${route.apiBasePath}/${route.competitionId}/reading`,
    jsonRequest("POST", body),
  );
  if (!response.ok) {
    const fallback = wordsIn(REPOST_REFUSAL_WORDS, language).refusals.repost_reading_failed;
    const { hostedFileRefusals } = wordsIn(BRANCH_EDITOR_WORDS, language);
    const refusal = await toRefusal(response, fallback, undefined, hostedFileRefusals, language);
    return { refusal: refusal.message, fieldErrors: refusal.fieldErrors };
  }
  return { value: (await response.json()) as Result };
}

type ReadingSourceFieldsProps = {
  documentInputId: string;
  documentInputRef: RefObject<HTMLInputElement | null>;
  documentFile: File | null;
  websiteUrl: string;
  fieldErrors: RepostFieldErrors;
  isReading: boolean;
  onChooseDocument: (event: ChangeEvent<HTMLInputElement>) => void;
  onReleaseDocument: () => void;
  onChangeWebsiteUrl: (value: string) => void;
  onReadOnEnter: (event: KeyboardEvent<HTMLInputElement>) => void;
};

// The inputs both readers share: the optional document and the optional website link. Each reader
// draws its own start button with ReadingStartRow, as the last thing in its panel.
export function ReadingSourceFields({
  documentInputId,
  documentInputRef,
  documentFile,
  websiteUrl,
  fieldErrors,
  isReading,
  onChooseDocument,
  onReleaseDocument,
  onChangeWebsiteUrl,
  onReadOnEnter,
}: ReadingSourceFieldsProps) {
  const words = useWords(AI_FILL_WORDS);
  return (
    <>
      <input
        id={documentInputId}
        ref={documentInputRef}
        type="file"
        hidden
        accept={DOCUMENT_ACCEPT}
        onChange={onChooseDocument}
      />
      <div className="cluster">
        <Button
          variant="outline"
          leadingIcon={<Icon name="upload" />}
          disabled={isReading}
          onClick={() => documentInputRef.current?.click()}
        >
          {words.chooseDocumentButton}
        </Button>
        {documentFile ? (
          <>
            <span className="repost-reading-file">{documentFile.name}</span>
            <IconButton
              variant="outline"
              icon="close"
              label={words.releaseDocumentName}
              disabled={isReading}
              onClick={onReleaseDocument}
            />
          </>
        ) : null}
      </div>
      <p className="form-help">{words.documentRules}</p>
      <RepostTextField
        errorKey={WEBSITE_FIELD_KEY}
        errors={fieldErrors}
        label={words.websiteLabel}
        value={websiteUrl}
        onChange={onChangeWebsiteUrl}
        onKeyDown={onReadOnEnter}
        disabled={isReading}
        type="url"
        inputMode="url"
        help={words.websiteHelp}
      />
    </>
  );
}

// Both readers close their panel with this row so that the hint sits beside the button the same way.
export function ReadingStartRow({ children }: { children: ReactNode }) {
  const words = useWords(AI_FILL_WORDS);
  return (
    <div className="record-actions record-actions-end">
      <InfoHint text={words.readHint} />
      {children}
    </div>
  );
}

type OpenReading = {
  proposed: Partial<RepostFormValues>;
  leftOutImagePositions: number[];
  websiteSkipReason: RepostReadingResult["websiteSkipReason"];
  checks: RepostReadingResult["checks"];
  imageCutOff: boolean;
};

type RepostReadingControlProps = {
  apiBasePath: string;
  // The repost a reading is filed under. A form without a saved repost creates its draft here, and
  // resolves to null when that was refused and the form shows why.
  resolveCompetitionId: () => Promise<string | null>;
  expectedUserId: string | null;
  caption: string;
  currentValues: RepostFormValues;
  isOrganizerNameLocked: boolean;
  areSourceFieldsLocked?: boolean;
  onUseValues: (chosen: Partial<RepostFormValues>, notes: RepostCheckNotes) => void;
};

// Reads the caption typed in the form, the stored poster images and an optional document, and
// offers what was read in a panel. The form is filled only by Pakai, and nothing is saved.
export function RepostReadingControl({
  apiBasePath,
  resolveCompetitionId,
  expectedUserId,
  caption,
  currentValues,
  isOrganizerNameLocked,
  areSourceFieldsLocked = false,
  onUseValues,
}: RepostReadingControlProps) {
  const language = useLanguage();
  const words = useWords(AI_FILL_WORDS);
  const readerHeading = useWords(COMPETITION_SECTION_WORDS).documentsPart.readerHeading;
  const { addToast } = useToast();
  const documentInputRef = useRef<HTMLInputElement>(null);
  const [documentFile, setDocumentFile] = useState<File | null>(null);
  const [isReading, setIsReading] = useState(false);
  const documentProgress = useUploadProgress();
  const [websiteUrl, setWebsiteUrl] = useState("");
  const [fieldErrors, setFieldErrors] = useState<RepostFieldErrors>({});
  const [refusal, setRefusal] = useState<string | null>(null);
  const [openReading, setOpenReading] = useState<OpenReading | null>(null);
  const [readingNumber, setReadingNumber] = useState(0);

  const chooseDocument = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0] ?? null;
    event.target.value = "";
    if (file === null) return;
    const documentRefusal = documentRefusalOf(file, language);
    setRefusal(documentRefusal);
    setDocumentFile(documentRefusal === null ? file : null);
  };

  const changeWebsiteUrl = (value: string) => {
    setWebsiteUrl(value);
    setFieldErrors({});
  };

  // A refused website address is shown on its own field, so the same sentence is not shown twice.
  const showReadingRefusal = (outcome: { refusal: string; fieldErrors?: RepostFieldErrors }) => {
    const refusedFields = outcome.fieldErrors ?? {};
    setFieldErrors(refusedFields);
    setRefusal(refusedFields[WEBSITE_FIELD_KEY] ? null : outcome.refusal);
  };

  const showResult = (result: RepostReadingResult) => {
    const proposed = proposalToFormValues(result.proposal, { areSourceFieldsLocked });
    if (isOrganizerNameLocked) delete proposed.organizerDisplayName;
    const holdsNothingToShow =
      Object.keys(proposed).length === 0 && result.checks.length === 0 && !result.imageCutOff;
    if (holdsNothingToShow) {
      const skipLine = websiteSkipLineOf(result.websiteSkipReason, language);
      addToast({
        type: "info",
        message: skipLine === null ? words.nothingFound : `${words.nothingFound} ${skipLine}`,
      });
      return;
    }
    setReadingNumber((previous) => previous + 1);
    setOpenReading({
      proposed,
      leftOutImagePositions: result.leftOutImagePositions,
      websiteSkipReason: result.websiteSkipReason,
      checks: result.checks,
      imageCutOff: result.imageCutOff,
    });
  };

  const readPost = async () => {
    setRefusal(null);
    setFieldErrors({});
    setOpenReading(null);
    setIsReading(true);
    if (documentFile !== null) documentProgress.begin([documentFile]);
    try {
      const competitionId = await resolveCompetitionId();
      if (competitionId === null) return;
      const route: ReadingRoute = { expectedUserId, apiBasePath, competitionId };
      let documentKey: string | undefined;
      if (documentFile !== null) {
        const upload = await uploadReadingDocument(route, documentFile, documentProgress, language);
        documentProgress.end();
        if ("refusal" in upload) {
          setRefusal(upload.refusal);
          return;
        }
        documentKey = upload.value;
      }
      const trimmedWebsiteUrl = websiteUrl.trim();
      const body = {
        caption,
        documentKey,
        websiteUrl: trimmedWebsiteUrl === "" ? undefined : trimmedWebsiteUrl,
      };
      const reading = await requestReading<RepostReadingResult>(route, body, language);
      if ("refusal" in reading) {
        showReadingRefusal(reading);
        return;
      }
      showResult(reading.value);
    } catch {
      setRefusal(wordsIn(COMPETITION_REFUSAL_WORDS, language).requestNotSent);
    } finally {
      documentProgress.end();
      setIsReading(false);
    }
  };

  // Enter in the website field reads the post: it must not submit the repost form around it.
  const readOnEnter = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    void readPost();
  };

  const closePanel = () => {
    setOpenReading(null);
    document.getElementById(READ_BUTTON_ID)?.focus();
  };

  const useChosenValues = (chosen: Partial<RepostFormValues>, notes: RepostCheckNotes) => {
    onUseValues(chosen, notes);
    closePanel();
  };

  return (
    <div className="repost-reading-control stack-md">
      <div className="stack-md">
        <h4 className="dokumen-part-title">{readerHeading}</h4>
        <ReadingSourceFields
          documentInputId={DOCUMENT_INPUT_ID}
          documentInputRef={documentInputRef}
          documentFile={documentFile}
          websiteUrl={websiteUrl}
          fieldErrors={fieldErrors}
          isReading={isReading}
          onChooseDocument={chooseDocument}
          onReleaseDocument={() => setDocumentFile(null)}
          onChangeWebsiteUrl={changeWebsiteUrl}
          onReadOnEnter={readOnEnter}
        />
        <p className="form-help">
          {words.privacyNote}{" "}
          <a href={PRIVACY_PAGE_SECTION} target="_blank" rel="noopener noreferrer">
            {words.privacyLink}
          </a>
        </p>
        {isReading ? (
          <p className="repost-reading-pending" role="status">
            <Spinner size="sm" />
            {words.readingPost}
          </p>
        ) : null}
        {refusal ? <FormError id="repost-reading-error">{refusal}</FormError> : null}
      </div>
      <ReadingStartRow>
        <Button
          id={READ_BUTTON_ID}
          variant="primary"
          loading={isReading}
          onClick={() => void readPost()}
        >
          {words.readButton}
        </Button>
      </ReadingStartRow>
      <UploadProgressBar progress={documentProgress} />
      {openReading ? (
        <RepostReadingPanel
          key={readingNumber}
          proposed={openReading.proposed}
          currentValues={currentValues}
          leftOutImagePositions={openReading.leftOutImagePositions}
          websiteSkipReason={openReading.websiteSkipReason}
          checks={openReading.checks}
          imageCutOff={openReading.imageCutOff}
          onUse={useChosenValues}
          onDismiss={closePanel}
        />
      ) : null}
    </div>
  );
}
