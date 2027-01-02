"use client";

import {
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { useLanguage } from "@/components/language/language-context";
import { useWords } from "@/components/language/use-words";
import { Button, Icon, IconButton, InfoHint } from "@/components/ui";
import { useModal, useToast, type ModalOutcome } from "@/components/ui/primitives";
import { repostApiFetch } from "@/components/reposts/repost-api-fetch";
import {
  RepostTextField,
  type RepostFieldErrors,
} from "@/components/reposts/repost-field-controls";
import { jsonRequest, toRefusal } from "@/components/reposts/repost-form-refusal";
import type {
  RepostFormValues,
  RepostGuidebookFileValues,
} from "@/components/reposts/repost-form-values";
import type { RepostCheckNotes } from "@/components/reposts/repost-reading-check-rows";
import {
  READING_DIALOG_FORM_ID,
  RepostReadingDialogForm,
} from "@/components/reposts/repost-reading-dialog";
import {
  guidebookChangesOf,
  newStagesOf,
  proposalToFormValues,
} from "@/components/reposts/repost-reading-fill";
import {
  RepostReadingPanel,
  unreadGuidebooksLineOf,
  websiteSkipLineOf,
} from "@/components/reposts/repost-reading-panel";
import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { AI_FILL_WORDS } from "@/lib/language/words/ai-fill-words";
import { BRANCH_EDITOR_WORDS } from "@/lib/language/words/branch-editor-words";
import { COMPETITION_FIELD_WORDS } from "@/lib/language/words/competition-field-words";
import { COMPETITION_REFUSAL_WORDS } from "@/lib/language/words/competition-refusal-words";
import { REPOST_REFUSAL_WORDS } from "@/lib/language/words/repost-refusal-words";
import { sendFileToStorage } from "@/lib/media/send-file-to-storage";
import { type UploadProgress } from "@/lib/media/upload-progress";
import { READING_DOCUMENT_RULES } from "@/lib/reposts/repost-reading-document-rules";
import type { ReadingGuidebookFile } from "@/server/reposts/repost-reading-request";
import type { RepostReadingResult } from "@/server/reposts/repost-reading-service";

const DOCUMENT_EXTENSIONS_BY_MIME_TYPE = Object.entries(READING_DOCUMENT_RULES.extensions);
const DOCUMENT_MIME_TYPES = DOCUMENT_EXTENSIONS_BY_MIME_TYPE.map(([mimeType]) => mimeType);
export const DOCUMENT_ACCEPT = [
  ...DOCUMENT_EXTENSIONS_BY_MIME_TYPE.map(([, extension]) => `.${extension}`),
  ...DOCUMENT_MIME_TYPES,
].join(",");

export { NOTHING_FOUND_MESSAGE } from "@/components/institution/dokumen-lomba-texts";

const READ_BUTTON_ID = "repost-reading-button";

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
export const documentMimeTypeOf = (file: File): string => {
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
    const refusal = await toRefusal(grantResponse, documentUploadFailed, language, {
      surfaceWords: hostedFileRefusals,
    });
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
  documentKey?: string;
  guidebookFiles?: ReadingGuidebookFile[];
  websiteUrl?: string;
  sourcePostUrl?: string;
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
    const refusal = await toRefusal(response, fallback, language, {
      surfaceWords: hostedFileRefusals,
    });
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

// The inputs of the hosted reader: the optional document and the optional website link.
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

// The hosted reader closes its panel with this row, the hint beside the button.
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
  unreadGuidebooks: RepostReadingResult["unreadGuidebooks"];
  websiteSkipReason: RepostReadingResult["websiteSkipReason"];
  checks: RepostReadingResult["checks"];
  notFilledIn: RepostReadingResult["notFilledIn"];
  stagesWithYearToCheck: RepostReadingResult["stagesWithYearToCheck"];
  pricesOver: RepostReadingResult["pricesOver"];
  ranksNotInPrizes: RepostReadingResult["ranksNotInPrizes"];
  imageCutOff: boolean;
  sourcePostNeeded: boolean;
};

type RepostReadingControlProps = {
  // The h2 of the card, which shares its line with the Isian AI button.
  heading: ReactNode;
  apiBasePath: string;
  // The repost a reading is filed under. A form without a saved repost creates its draft here, and
  // resolves to null when that was refused and the form shows why.
  resolveCompetitionId: () => Promise<string | null>;
  expectedUserId: string | null;
  caption: string;
  onCaptionChange: (caption: string) => void;
  currentValues: RepostFormValues;
  isOrganizerNameLocked: boolean;
  areSourceFieldsLocked?: boolean;
  onUseValues: (chosen: Partial<RepostFormValues>, notes: RepostCheckNotes) => void;
};

// What the reading request takes from the form as it stands when the dialog opens.
type ReadingSources = {
  guidebooks: (ReadingGuidebookFile & { file: RepostGuidebookFileValues })[];
  websiteUrl: string | undefined;
  // Never read by the model: it is the link of a cabang where people register on the post itself.
  sourcePostUrl: string | undefined;
};

const guidebooksOf = (guidebooks: RepostFormValues["guidebooks"]): ReadingSources["guidebooks"] =>
  guidebooks.flatMap(({ name, file }) => (file === null ? [] : [{ fileId: file.id, file, name }]));

const typedOrUndefined = (value: string): string | undefined => {
  const trimmedValue = value.trim();
  return trimmedValue === "" ? undefined : trimmedValue;
};

const readingSourcesOf = (values: RepostFormValues): ReadingSources => ({
  guidebooks: guidebooksOf(values.guidebooks),
  websiteUrl: typedOrUndefined(values.organizerWebsiteUrl),
  sourcePostUrl: typedOrUndefined(values.originalPostUrl),
});

const guidebookFilesToSend = (
  guidebooks: ReadingSources["guidebooks"],
): ReadingGuidebookFile[] | undefined => {
  if (guidebooks.length === 0) return undefined;
  return guidebooks.map(({ fileId, name }) => ({ fileId, name }));
};

// A guidebook with no name yet is named by its file. The position counts over the files sent.
const withFileNameWhereUnnamed = (
  unreadGuidebooks: RepostReadingResult["unreadGuidebooks"],
  guidebooks: ReadingSources["guidebooks"],
): RepostReadingResult["unreadGuidebooks"] =>
  unreadGuidebooks.map(({ position, title }) => ({
    position,
    title: title.trim() === "" ? (guidebooks[position]?.file.fileName ?? title) : title,
  }));

// The dialog names one sentence for the whole request, so a refused website says which field it is.
const dialogRefusalOf = (
  outcome: { refusal: string; fieldErrors?: RepostFieldErrors },
  language: AppLanguage,
): string => {
  if (!outcome.fieldErrors?.[WEBSITE_FIELD_KEY]) return outcome.refusal;
  const { organizerWebsiteUrl } = wordsIn(COMPETITION_FIELD_WORDS, language).repost;
  return `${organizerWebsiteUrl}: ${outcome.refusal}`;
};

// Reads the caption typed in the Isian AI dialog, the stored poster images, the guidebook files and
// the organiser website, and offers what was read in a panel. The form is filled only by Pakai, and
// nothing is saved.
export function RepostReadingControl({
  heading,
  apiBasePath,
  resolveCompetitionId,
  expectedUserId,
  caption,
  onCaptionChange,
  currentValues,
  isOrganizerNameLocked,
  areSourceFieldsLocked = false,
  onUseValues,
}: RepostReadingControlProps) {
  const language = useLanguage();
  const words = useWords(AI_FILL_WORDS);
  const { openModal } = useModal();
  const { addToast } = useToast();
  const finishedReadingRef = useRef<OpenReading | null>(null);
  const [readingToOpen, setReadingToOpen] = useState<OpenReading | null>(null);
  const [openReading, setOpenReading] = useState<OpenReading | null>(null);
  const [readingNumber, setReadingNumber] = useState(0);

  // The dialog hands focus back to Isian AI in the cleanup of an effect, and the panel takes focus
  // as it is drawn. The panel is opened by an effect, because the effects of a commit run after its
  // cleanups.
  useEffect(() => {
    if (readingToOpen === null) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the later commit is the point
    setOpenReading(readingToOpen);
  }, [readingToOpen]);

  const keepResult = (result: RepostReadingResult, sources: ReadingSources) => {
    const unreadGuidebooks = withFileNameWhereUnnamed(result.unreadGuidebooks, sources.guidebooks);
    const guidebookFiles = sources.guidebooks.map((guidebook) => guidebook.file);
    const proposed = proposalToFormValues(result.proposal, {
      areSourceFieldsLocked,
      guidebookFiles,
    });
    if (isOrganizerNameLocked) delete proposed.organizerDisplayName;
    const { guidebooks = [], stages = [], ...otherProposed } = proposed;
    const holdsNothingToShow =
      Object.keys(otherProposed).length === 0 &&
      guidebookChangesOf(currentValues.guidebooks, guidebooks).length === 0 &&
      newStagesOf(currentValues.stages, stages).length === 0 &&
      result.checks.length === 0 &&
      result.notFilledIn.length === 0 &&
      result.pricesOver.length === 0 &&
      result.ranksNotInPrizes.length === 0 &&
      !result.imageCutOff &&
      !result.sourcePostNeeded;
    if (holdsNothingToShow) {
      const lines = [
        words.nothingFound,
        unreadGuidebooksLineOf(unreadGuidebooks, language),
        websiteSkipLineOf(result.websiteSkipReason, language),
      ];
      addToast({ type: "info", message: lines.filter((line) => line !== null).join(" ") });
      return;
    }
    finishedReadingRef.current = {
      proposed,
      leftOutImagePositions: result.leftOutImagePositions,
      unreadGuidebooks,
      websiteSkipReason: result.websiteSkipReason,
      checks: result.checks,
      notFilledIn: result.notFilledIn,
      stagesWithYearToCheck: result.stagesWithYearToCheck,
      pricesOver: result.pricesOver,
      ranksNotInPrizes: result.ranksNotInPrizes,
      imageCutOff: result.imageCutOff,
      sourcePostNeeded: result.sourcePostNeeded,
    };
  };

  const readPost = async (typedCaption: string, sources: ReadingSources): Promise<ModalOutcome> => {
    try {
      const competitionId = await resolveCompetitionId();
      if (competitionId === null) return { ok: false, message: words.draftNotCreated };
      const route: ReadingRoute = { expectedUserId, apiBasePath, competitionId };
      const body = {
        caption: typedCaption,
        guidebookFiles: guidebookFilesToSend(sources.guidebooks),
        websiteUrl: sources.websiteUrl,
        sourcePostUrl: sources.sourcePostUrl,
      };
      const reading = await requestReading<RepostReadingResult>(route, body, language);
      if ("refusal" in reading) {
        return { ok: false, message: dialogRefusalOf(reading, language) };
      }
      keepResult(reading.value, sources);
      return { ok: true };
    } catch {
      const { requestNotSent } = wordsIn(COMPETITION_REFUSAL_WORDS, language);
      return { ok: false, message: requestNotSent };
    }
  };

  const openFinishedReading = () => {
    setReadingNumber((previous) => previous + 1);
    setReadingToOpen(finishedReadingRef.current);
    finishedReadingRef.current = null;
  };

  const openReadingDialog = () => {
    setOpenReading(null);
    const sources = readingSourcesOf(currentValues);
    openModal({
      title: words.readButton,
      wide: true,
      formId: READING_DIALOG_FORM_ID,
      onClose: openFinishedReading,
      body: (
        <RepostReadingDialogForm
          initialCaption={caption}
          onCaptionChange={onCaptionChange}
          sources={{
            guidebookFileNames: sources.guidebooks.map((guidebook) => guidebook.file.fileName),
            hasOrganizerWebsite: sources.websiteUrl !== undefined,
          }}
          onRead={(typedCaption) => readPost(typedCaption, sources)}
        />
      ),
      actions: [{ label: words.cancelButton }, { label: words.startButton, variant: "primary" }],
    });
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
      <div className="section-heading cabang-card-heading">
        <span className="form-label-row">{heading}</span>
        {/* A heading row that ends in this span stays one line on a phone. */}
        <span className="cabang-card-actions">
          <InfoHint text={words.repostReadHint} />
          <Button id={READ_BUTTON_ID} variant="primary" onClick={openReadingDialog}>
            {words.readButton}
          </Button>
        </span>
      </div>
      {openReading ? (
        <RepostReadingPanel
          key={readingNumber}
          proposed={openReading.proposed}
          currentValues={currentValues}
          leftOutImagePositions={openReading.leftOutImagePositions}
          unreadGuidebooks={openReading.unreadGuidebooks}
          websiteSkipReason={openReading.websiteSkipReason}
          checks={openReading.checks}
          notFilledIn={openReading.notFilledIn}
          stagesWithYearToCheck={openReading.stagesWithYearToCheck}
          pricesOver={openReading.pricesOver}
          ranksNotInPrizes={openReading.ranksNotInPrizes}
          imageCutOff={openReading.imageCutOff}
          sourcePostNeeded={openReading.sourcePostNeeded}
          onUse={useChosenValues}
          onDismiss={closePanel}
        />
      ) : null}
    </div>
  );
}
