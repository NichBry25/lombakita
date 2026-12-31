"use client";

// The fields of the staff dialogs that correct a repost: its guidebook list, its stage list and what
// each cabang holds.

import { useEffect, useId, useRef } from "react";
import { StaffTextLanguageNote } from "@/components/admin/staff-text-language-note";
import { useLanguage } from "@/components/language/language-context";
import { useWords } from "@/components/language/use-words";
import { joinIds } from "@/components/reposts/repost-field-controls";
import { longDateOf } from "@/components/reposts/repost-reading-check-rows";
import {
  CheckboxField,
  FormError,
  FormField,
  FormInput,
  FormInputWithLimit,
  FormLabel,
  FormLabelText,
  FormTextareaWithLimit,
  Icon,
  IconButton,
} from "@/components/ui";
import { LocalDate } from "@/components/ui/local-date";
import { COMPETITION_FIELD_WORDS } from "@/lib/language/words/competition-field-words";
import { TAKEDOWN_QUEUE_WORDS } from "@/lib/language/words/takedown-queue-words";
import {
  MAX_FEE_WAVE_NAME_LENGTH,
  MAX_REGISTRATION_INSTRUCTIONS_LENGTH,
  MAX_REPOST_CABANG_DESCRIPTION_LENGTH,
  MAX_REPOST_GUIDEBOOK_NAME_LENGTH,
  MAX_REPOST_PLACE_LENGTH,
  MAX_REPOST_PRIZE_TEXT_LENGTH,
  MAX_REPOST_STAGE_TITLE_LENGTH,
} from "@/lib/reposts/repost-limits";
import { holdsLinkOrPhoneNumber, isRefusedGuidebookName } from "@/lib/reposts/repost-prize-text";

type PrizeRow = { title: string; description: string };

// One cabang as the queue routes answer it. JSON carries the date as an ISO string.
export type CabangCorrectionContent = {
  id: string;
  title: string;
  description: string | null;
  registrationUrl: string | null;
  registrationInstructions: string | null;
  prizes: PrizeRow[];
  locationCity: string | null;
  // One entry per price row, "" for a price without a name.
  feeWaveNames: string[];
};

// One stage as the queue routes answer it. A stage of one day has no last day.
export type StageCorrectionContent = { title: string; startDate: string; endDate: string | null };

type GuidebookFile = {
  id: string;
  fileName: string;
  uploadedAt: string;
  openPath: string | null;
};

// One entry of the guidebook list as the queue routes answer it, a link or a file.
export type GuidebookCorrectionContent = {
  name: string;
  url: string | null;
  file: GuidebookFile | null;
};

// One cabang of the categories of a decision. A key that is absent leaves that value as it is.
export type CabangCorrectionBody = {
  description?: string;
  registrationUrl?: string;
  registrationInstructions?: string;
  prizes?: PrizeRow[];
  locationCity?: string;
  feeWaveNames?: string[];
};

// One stage a decision takes out, or gives another title, named by its place in the list and by what
// staff saw there.
export type StageCorrectionBody = {
  position: number;
  storedTitle: string;
  storedStartDate: string;
  storedEndDate: string | null;
} & ({ remove: true } | { title: string });

// What staff changed in the stage list, each stage known by its position.
export type StageEdits = { removedPositions: number[]; titles: Record<number, string> };

export const NO_STAGE_EDITS: StageEdits = { removedPositions: [], titles: {} };

type GuidebookTarget = { url: string } | { fileId: string };

// One guidebook a decision takes out of the list, or gives another name.
export type GuidebookCorrectionBody = GuidebookTarget & ({ remove: true } | { name: string });

// What staff changed in the list, each entry known by its position.
export type GuidebookEdits = { removedPositions: number[]; names: Record<number, string> };

export const NO_GUIDEBOOK_EDITS: GuidebookEdits = { removedPositions: [], names: {} };

type EditedCabang = Record<string, CabangCorrectionBody>;

const URL_MAX_LENGTH = 2048;

// The two field groups stand in one pop-up and name one language note, which the cabang fields draw,
// so its id is fixed. It is undefined where no note is drawn.
const LANGUAGE_NOTE_ID = "repost-corrections-language-note";

const useCorrectionsLanguageNoteId = (): string | undefined =>
  useLanguage() === "en" ? LANGUAGE_NOTE_ID : undefined;

// The key of the sentence shown under a refused prize text.
type PrizeTextError = "prizeNameMissing" | "prizeTextMissing" | "prizeWithContact";

const TEXT_KEYS = [
  "registrationUrl",
  "registrationInstructions",
  "description",
  "locationCity",
] as const;

const correctionOfCabang = (
  category: CabangCorrectionContent,
  edited: CabangCorrectionBody = {},
): CabangCorrectionBody => {
  const body: CabangCorrectionBody = {};
  for (const key of TEXT_KEYS) {
    const value = edited[key];
    if (value !== undefined && value !== (category[key] ?? "")) body[key] = value;
  }
  const { prizes, feeWaveNames } = edited;
  if (prizes !== undefined && JSON.stringify(prizes) !== JSON.stringify(category.prizes)) {
    body.prizes = prizes;
  }
  const namesChanged = JSON.stringify(feeWaveNames) !== JSON.stringify(category.feeWaveNames);
  if (feeWaveNames !== undefined && namesChanged) body.feeWaveNames = feeWaveNames;
  return body;
};

/** Only the cabang and only the keys staff changed, as the request sends them. */
export const cabangCorrectionBodyOf = (
  categories: readonly CabangCorrectionContent[],
  edited: EditedCabang,
): Record<string, CabangCorrectionBody> =>
  Object.fromEntries(
    categories
      .map((category) => [category.id, correctionOfCabang(category, edited[category.id])] as const)
      .filter(([, body]) => Object.keys(body).length > 0),
  );

const guidebookTargetOf = ({ url, file }: GuidebookCorrectionContent): GuidebookTarget | null => {
  if (url !== null) return { url };
  return file === null ? null : { fileId: file.id };
};

/** Only the entries staff changed, each named by its link or its file as the request is. */
export const guidebookCorrectionBodyOf = (
  guidebooks: readonly GuidebookCorrectionContent[],
  { removedPositions, names }: GuidebookEdits,
): GuidebookCorrectionBody[] =>
  guidebooks.flatMap((guidebook, position): GuidebookCorrectionBody[] => {
    const target = guidebookTargetOf(guidebook);
    if (target === null) return [];
    if (removedPositions.includes(position)) return [{ ...target, remove: true }];
    const name = names[position];
    if (name === undefined || name === guidebook.name) return [];
    return [{ ...target, name }];
  });

/** Only the stages staff changed. What staff saw goes back exactly as the queue answered it. */
export const stageCorrectionBodyOf = (
  stages: readonly StageCorrectionContent[],
  { removedPositions, titles }: StageEdits,
): StageCorrectionBody[] =>
  stages.flatMap((stage, position): StageCorrectionBody[] => {
    const seen = {
      position,
      storedTitle: stage.title,
      storedStartDate: stage.startDate,
      storedEndDate: stage.endDate,
    };
    if (removedPositions.includes(position)) return [{ ...seen, remove: true }];
    const title = titles[position];
    if (title === undefined || title === stage.title) return [];
    return [{ ...seen, title }];
  });

const prizeTextErrorOf = (
  text: string,
  missingError: PrizeTextError,
): PrizeTextError | undefined => {
  if (text.trim() === "") return missingError;
  if (holdsLinkOrPhoneNumber(text)) return "prizeWithContact";
  return undefined;
};

// A row staff did not change is not checked.
const prizeRowErrorsOf = (category: CabangCorrectionContent, row: PrizeRow) => {
  const isStored = category.prizes.some(
    (stored) => stored.title === row.title && stored.description === row.description,
  );
  if (isStored) return { title: undefined, description: undefined };
  return {
    title: prizeTextErrorOf(row.title, "prizeNameMissing"),
    description: prizeTextErrorOf(row.description, "prizeTextMissing"),
  };
};

export const hasCabangCorrectionErrors = (
  categories: readonly CabangCorrectionContent[],
  edited: EditedCabang,
): boolean =>
  categories.some((category) =>
    (edited[category.id]?.prizes ?? []).some((row) => {
      const errors = prizeRowErrorsOf(category, row);
      return errors.title !== undefined || errors.description !== undefined;
    }),
  );

// A name staff did not change is not checked. The server trims a name before it checks it.
const holdsNewRefusedName = (
  guidebook: GuidebookCorrectionContent,
  editedName: string | undefined,
): boolean =>
  editedName !== undefined &&
  editedName !== guidebook.name &&
  isRefusedGuidebookName(editedName.trim());

export const hasGuidebookCorrectionErrors = (
  guidebooks: readonly GuidebookCorrectionContent[],
  { removedPositions, names }: GuidebookEdits,
): boolean =>
  guidebooks.some(
    (guidebook, position) =>
      !removedPositions.includes(position) && holdsNewRefusedName(guidebook, names[position]),
  );

type PrizeRowFieldsProps = {
  number: number;
  row: PrizeRow;
  errors: ReturnType<typeof prizeRowErrorsOf> | null;
  labelOf: (label: string) => string;
  idPrefix: string;
  removeButtonId: string;
  languageNoteId: string | undefined;
  onChange: (patch: Partial<PrizeRow>) => void;
  onRemove: () => void;
};

function PrizeRowFields({
  number,
  row,
  errors,
  labelOf,
  idPrefix,
  removeButtonId,
  languageNoteId,
  onChange,
  onRemove,
}: PrizeRowFieldsProps) {
  const words = useWords(TAKEDOWN_QUEUE_WORDS).content;
  const titleId = `${idPrefix}-title`;
  const titleErrorId = `${titleId}-error`;
  const descriptionId = `${idPrefix}-description`;
  return (
    <div className="stack-xs">
      <div className="fee-wave-row">
        <FormField>
          <FormLabel htmlFor={titleId}>{labelOf(words.prizeName(number))}</FormLabel>
          <FormInputWithLimit
            id={titleId}
            value={row.title}
            maxLength={MAX_REPOST_PRIZE_TEXT_LENGTH}
            aria-invalid={errors?.title ? true : undefined}
            aria-describedby={joinIds(languageNoteId, errors?.title ? titleErrorId : undefined)}
            onChange={(event) => onChange({ title: event.target.value })}
          />
        </FormField>
        <IconButton
          id={removeButtonId}
          variant="outline"
          icon="trash"
          label={labelOf(words.removePrize(number))}
          onClick={onRemove}
        />
      </div>
      {errors?.title ? <FormError id={titleErrorId}>{words[errors.title]}</FormError> : null}
      <FormField>
        <FormLabel htmlFor={descriptionId}>{labelOf(words.prizeText(number))}</FormLabel>
        <FormTextareaWithLimit
          id={descriptionId}
          value={row.description}
          maxLength={MAX_REPOST_PRIZE_TEXT_LENGTH}
          rows={2}
          aria-describedby={languageNoteId}
          error={errors?.description ? words[errors.description] : undefined}
          onChange={(event) => onChange({ description: event.target.value })}
        />
      </FormField>
    </div>
  );
}

function GuidebookFileLine({
  file,
  viewName,
}: {
  file: GuidebookFile;
  // The accessible name of the view link.
  viewName: string;
}) {
  const words = useWords(TAKEDOWN_QUEUE_WORDS).content;
  return (
    <>
      <p className="repost-reading-file">
        {file.fileName} · {words.uploadedLead}{" "}
        <LocalDate value={file.uploadedAt} format="shortDate" />
      </p>
      {file.openPath === null ? null : (
        <div className="record-actions">
          {/* A plain anchor, so the file is never prefetched. */}
          <a
            className="ui-button"
            data-variant="link"
            data-size="sm"
            href={file.openPath}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={viewName}
          >
            <Icon name="eye" size="sm" aria-hidden="true" />
            <span>{words.viewFile}</span>
          </a>
        </div>
      )}
    </>
  );
}

type GuidebookCorrectionRowProps = {
  number: number;
  guidebook: GuidebookCorrectionContent;
  // The stored name stands in the labels, so a label does not change while the name is typed.
  isOneOfSeveral: boolean;
  editedName: string | undefined;
  isRemoved: boolean;
  showsErrors: boolean;
  onNameChange: (name: string) => void;
  onToggle: (isRemoved: boolean) => void;
};

function GuidebookCorrectionRow({
  number,
  guidebook,
  isOneOfSeveral,
  editedName,
  isRemoved,
  showsErrors,
  onNameChange,
  onToggle,
}: GuidebookCorrectionRowProps) {
  const words = useWords(TAKEDOWN_QUEUE_WORDS).content;
  const languageNoteId = useCorrectionsLanguageNoteId();
  const nameId = useId();
  const nameErrorId = `${nameId}-error`;
  const showsNameError = showsErrors && !isRemoved && holdsNewRefusedName(guidebook, editedName);
  const { name, url, file } = guidebook;
  const labelOf = (label: string): string => (isOneOfSeveral ? `${label}: ${name}` : label);
  const removeLabel = url === null ? labelOf(words.removeFile) : words.removeLink(name);
  return (
    <div className="stack-xs">
      <FormField>
        <FormLabel htmlFor={nameId}>{words.guidebookName(number)}</FormLabel>
        <FormInputWithLimit
          id={nameId}
          value={editedName ?? name}
          maxLength={MAX_REPOST_GUIDEBOOK_NAME_LENGTH}
          disabled={isRemoved}
          aria-invalid={showsNameError ? true : undefined}
          aria-describedby={joinIds(languageNoteId, showsNameError ? nameErrorId : undefined)}
          onChange={(event) => onNameChange(event.target.value)}
        />
      </FormField>
      {showsNameError ? (
        <FormError id={nameErrorId}>{words.guidebookNameWithLink}</FormError>
      ) : null}
      {url === null ? null : <p className="repost-reading-file">{url}</p>}
      {file === null ? null : (
        <GuidebookFileLine file={file} viewName={labelOf(words.viewFileName)} />
      )}
      <CheckboxField checked={isRemoved} onChange={(event) => onToggle(event.target.checked)}>
        {removeLabel}
      </CheckboxField>
    </div>
  );
}

type GuidebookCorrectionFieldsProps = {
  guidebooks: readonly GuidebookCorrectionContent[];
  edits: GuidebookEdits;
  onChange: (edits: GuidebookEdits) => void;
  showsErrors: boolean;
};

export function GuidebookCorrectionFields({
  guidebooks,
  edits,
  onChange,
  showsErrors,
}: GuidebookCorrectionFieldsProps) {
  const words = useWords(TAKEDOWN_QUEUE_WORDS).content;
  const headingId = useId();
  if (guidebooks.length === 0) return null;

  const rename = (position: number, name: string) => {
    onChange({ ...edits, names: { ...edits.names, [position]: name } });
  };
  const toggle = (position: number, isRemoved: boolean) => {
    const others = edits.removedPositions.filter((removed) => removed !== position);
    const removedPositions = isRemoved ? [...others, position] : others;
    onChange({ ...edits, removedPositions });
  };

  return (
    <div className="stack-md" role="group" aria-labelledby={headingId}>
      <FormLabelText id={headingId}>{words.guidebooksHeading}</FormLabelText>
      {guidebooks.map((guidebook, position) => (
        <GuidebookCorrectionRow
          key={position}
          number={position + 1}
          guidebook={guidebook}
          isOneOfSeveral={guidebooks.length > 1}
          editedName={edits.names[position]}
          isRemoved={edits.removedPositions.includes(position)}
          showsErrors={showsErrors}
          onNameChange={(name) => rename(position, name)}
          onToggle={(isRemoved) => toggle(position, isRemoved)}
        />
      ))}
    </div>
  );
}

type StageCorrectionRowProps = {
  number: number;
  stage: StageCorrectionContent;
  editedTitle: string | undefined;
  isRemoved: boolean;
  onTitleChange: (title: string) => void;
  onToggle: (isRemoved: boolean) => void;
};

function StageCorrectionRow({
  number,
  stage,
  editedTitle,
  isRemoved,
  onTitleChange,
  onToggle,
}: StageCorrectionRowProps) {
  const language = useLanguage();
  const words = useWords(TAKEDOWN_QUEUE_WORDS).content;
  const languageNoteId = useCorrectionsLanguageNoteId();
  const titleId = useId();
  const firstDay = longDateOf(stage.startDate, language);
  const lastDay = stage.endDate === null ? null : longDateOf(stage.endDate, language);
  return (
    <div className="stack-xs">
      <FormField>
        <FormLabel htmlFor={titleId}>{words.stageName(number)}</FormLabel>
        <FormInputWithLimit
          id={titleId}
          value={editedTitle ?? stage.title}
          maxLength={MAX_REPOST_STAGE_TITLE_LENGTH}
          disabled={isRemoved}
          aria-describedby={languageNoteId}
          onChange={(event) => onTitleChange(event.target.value)}
        />
      </FormField>
      <p className="repost-reading-file">{words.stageDays(firstDay, lastDay)}</p>
      <CheckboxField checked={isRemoved} onChange={(event) => onToggle(event.target.checked)}>
        {words.removeStage(number)}
      </CheckboxField>
    </div>
  );
}

type StageCorrectionFieldsProps = {
  stages: readonly StageCorrectionContent[];
  edits: StageEdits;
  onChange: (edits: StageEdits) => void;
};

export function StageCorrectionFields({ stages, edits, onChange }: StageCorrectionFieldsProps) {
  const words = useWords(TAKEDOWN_QUEUE_WORDS).content;
  const headingId = useId();
  if (stages.length === 0) return null;

  const retitle = (position: number, title: string) => {
    onChange({ ...edits, titles: { ...edits.titles, [position]: title } });
  };
  const toggle = (position: number, isRemoved: boolean) => {
    const others = edits.removedPositions.filter((removed) => removed !== position);
    const removedPositions = isRemoved ? [...others, position] : others;
    onChange({ ...edits, removedPositions });
  };

  return (
    <div className="stack-md" role="group" aria-labelledby={headingId}>
      <FormLabelText id={headingId}>{words.stagesHeading}</FormLabelText>
      {stages.map((stage, position) => (
        <StageCorrectionRow
          key={position}
          number={position + 1}
          stage={stage}
          editedTitle={edits.titles[position]}
          isRemoved={edits.removedPositions.includes(position)}
          onTitleChange={(title) => retitle(position, title)}
          onToggle={(isRemoved) => toggle(position, isRemoved)}
        />
      ))}
    </div>
  );
}

type OneCabangFieldsProps = {
  category: CabangCorrectionContent;
  position: number;
  hasSiblings: boolean;
  edited: CabangCorrectionBody;
  onChange: (change: CabangCorrectionBody) => void;
  showsErrors: boolean;
  idPrefix: string;
  languageNoteId: string | undefined;
};

function OneCabangFields({
  category,
  position,
  hasSiblings,
  edited,
  onChange,
  showsErrors,
  idPrefix,
  languageNoteId,
}: OneCabangFieldsProps) {
  const words = useWords(TAKEDOWN_QUEUE_WORDS).content;
  const fieldLabels = useWords(COMPETITION_FIELD_WORDS).branch;
  const cabangName =
    category.title.trim() === "" ? words.unnamedBranch(position + 1) : category.title;
  const labelOf = (label: string): string => (hasSiblings ? `${label}: ${cabangName}` : label);
  const registrationUrlId = `${idPrefix}-registration-url`;
  const instructionsId = `${idPrefix}-registration-instructions`;
  const descriptionId = `${idPrefix}-description`;
  const venueId = `${idPrefix}-venue`;
  const removeButtonIdOf = (row: number): string => `${idPrefix}-prize-${row}-remove`;
  const prizes = edited.prizes ?? category.prizes;
  const feeWaveNames = edited.feeWaveNames ?? category.feeWaveNames;

  const changeFeeWaveName = (row: number, name: string) =>
    onChange({ feeWaveNames: feeWaveNames.map((held, at) => (at === row ? name : held)) });

  // A removed row takes its own button with it, so focus is moved after the render without it.
  const focusAfterRender = useRef<string | null>(null);
  useEffect(() => {
    if (focusAfterRender.current === null) return;
    document.getElementById(focusAfterRender.current)?.focus();
    focusAfterRender.current = null;
  });

  const changePrize = (row: number, patch: Partial<PrizeRow>) =>
    onChange({ prizes: prizes.map((prize, at) => (at === row ? { ...prize, ...patch } : prize)) });

  const removePrize = (row: number) => {
    const remaining = prizes.filter((_, at) => at !== row);
    const nextRow = Math.min(row, remaining.length - 1);
    focusAfterRender.current = remaining.length === 0 ? descriptionId : removeButtonIdOf(nextRow);
    onChange({ prizes: remaining });
  };

  return (
    <>
      <FormField>
        <FormLabel htmlFor={registrationUrlId}>{labelOf(fieldLabels.registrationUrl)}</FormLabel>
        <FormInput
          id={registrationUrlId}
          type="url"
          value={edited.registrationUrl ?? category.registrationUrl ?? ""}
          maxLength={URL_MAX_LENGTH}
          onChange={(event) => onChange({ registrationUrl: event.target.value })}
        />
      </FormField>
      <FormField>
        <FormLabel htmlFor={instructionsId}>
          {labelOf(fieldLabels.registrationInstructions)}
        </FormLabel>
        <FormTextareaWithLimit
          id={instructionsId}
          value={edited.registrationInstructions ?? category.registrationInstructions ?? ""}
          maxLength={MAX_REGISTRATION_INSTRUCTIONS_LENGTH}
          rows={4}
          aria-describedby={languageNoteId}
          onChange={(event) => onChange({ registrationInstructions: event.target.value })}
        />
      </FormField>
      <FormField>
        <FormLabel htmlFor={venueId}>{labelOf(words.venue)}</FormLabel>
        <FormInputWithLimit
          id={venueId}
          value={edited.locationCity ?? category.locationCity ?? ""}
          maxLength={MAX_REPOST_PLACE_LENGTH}
          aria-describedby={languageNoteId}
          onChange={(event) => onChange({ locationCity: event.target.value })}
        />
      </FormField>
      {feeWaveNames.map((name, index) => (
        <FormField key={index}>
          <FormLabel htmlFor={`${idPrefix}-price-${index}-name`}>
            {labelOf(words.priceName(index + 1))}
          </FormLabel>
          <FormInputWithLimit
            id={`${idPrefix}-price-${index}-name`}
            value={name}
            maxLength={MAX_FEE_WAVE_NAME_LENGTH}
            aria-describedby={languageNoteId}
            onChange={(event) => changeFeeWaveName(index, event.target.value)}
          />
        </FormField>
      ))}
      {prizes.map((row, index) => (
        <PrizeRowFields
          key={index}
          number={index + 1}
          row={row}
          errors={showsErrors ? prizeRowErrorsOf(category, row) : null}
          labelOf={labelOf}
          idPrefix={`${idPrefix}-prize-${index}`}
          removeButtonId={removeButtonIdOf(index)}
          languageNoteId={languageNoteId}
          onChange={(patch) => changePrize(index, patch)}
          onRemove={() => removePrize(index)}
        />
      ))}
      <FormField>
        <FormLabel htmlFor={descriptionId}>
          {hasSiblings ? words.branchDescription(cabangName) : words.shortDescription}
        </FormLabel>
        <FormTextareaWithLimit
          id={descriptionId}
          value={edited.description ?? category.description ?? ""}
          maxLength={MAX_REPOST_CABANG_DESCRIPTION_LENGTH}
          rows={4}
          aria-describedby={languageNoteId}
          onChange={(event) => onChange({ description: event.target.value })}
        />
      </FormField>
    </>
  );
}

type CabangCorrectionFieldsProps = {
  categories: readonly CabangCorrectionContent[];
  edited: EditedCabang;
  onChange: (edited: EditedCabang) => void;
  showsErrors: boolean;
  idPrefix: string;
};

export function CabangCorrectionFields({
  categories,
  edited,
  onChange,
  showsErrors,
  idPrefix,
}: CabangCorrectionFieldsProps) {
  const languageNoteId = useCorrectionsLanguageNoteId();
  return (
    <>
      <StaffTextLanguageNote id={languageNoteId} />
      {categories.map((category, position) => (
        <OneCabangFields
          key={category.id}
          category={category}
          position={position}
          hasSiblings={categories.length > 1}
          edited={edited[category.id] ?? {}}
          onChange={(change) =>
            onChange({ ...edited, [category.id]: { ...edited[category.id], ...change } })
          }
          showsErrors={showsErrors}
          idPrefix={`${idPrefix}-${category.id}`}
          languageNoteId={languageNoteId}
        />
      ))}
    </>
  );
}
