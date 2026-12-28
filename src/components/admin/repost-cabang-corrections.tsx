"use client";

// The fields of the staff dialogs that correct what each cabang of a repost holds.

import { useEffect, useRef } from "react";
import { useWords } from "@/components/language/use-words";
import {
  CheckboxField,
  FormError,
  FormField,
  FormInput,
  FormInputWithLimit,
  FormLabel,
  FormTextareaWithLimit,
  Icon,
  IconButton,
} from "@/components/ui";
import { LocalDate } from "@/components/ui/local-date";
import { COMPETITION_FIELD_WORDS } from "@/lib/language/words/competition-field-words";
import { TAKEDOWN_QUEUE_WORDS } from "@/lib/language/words/takedown-queue-words";
import {
  MAX_REGISTRATION_INSTRUCTIONS_LENGTH,
  MAX_REPOST_CABANG_DESCRIPTION_LENGTH,
  MAX_REPOST_PRIZE_TEXT_LENGTH,
} from "@/lib/reposts/repost-limits";
import { holdsLinkOrPhoneNumber } from "@/lib/reposts/repost-prize-text";

type PrizeRow = { title: string; description: string };

// One cabang as the queue routes answer it. JSON carries the date as an ISO string.
export type CabangCorrectionContent = {
  id: string;
  title: string;
  description: string | null;
  registrationUrl: string | null;
  registrationInstructions: string | null;
  prizes: PrizeRow[];
};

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
};

// One guidebook a decision takes out of the list.
export type GuidebookCorrectionBody = { remove: true } & ({ url: string } | { fileId: string });

type EditedCabang = Record<string, CabangCorrectionBody>;

const URL_MAX_LENGTH = 2048;

// The key of the sentence shown under a refused prize text.
type PrizeTextError = "prizeNameMissing" | "prizeTextMissing" | "prizeWithContact";

const TEXT_KEYS = ["registrationUrl", "registrationInstructions", "description"] as const;

const correctionOfCabang = (
  category: CabangCorrectionContent,
  edited: CabangCorrectionBody = {},
): CabangCorrectionBody => {
  const body: CabangCorrectionBody = {};
  for (const key of TEXT_KEYS) {
    const value = edited[key];
    if (value !== undefined && value !== (category[key] ?? "")) body[key] = value;
  }
  const { prizes } = edited;
  if (prizes !== undefined && JSON.stringify(prizes) !== JSON.stringify(category.prizes)) {
    body.prizes = prizes;
  }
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

/** The entries staff ticked, by position, each named by its link or its file as the request is. */
export const guidebookCorrectionBodyOf = (
  guidebooks: readonly GuidebookCorrectionContent[],
  removedPositions: readonly number[],
): GuidebookCorrectionBody[] =>
  guidebooks.flatMap(({ url, file }, position): GuidebookCorrectionBody[] => {
    if (!removedPositions.includes(position)) return [];
    if (url !== null) return [{ url, remove: true }];
    return file === null ? [] : [{ fileId: file.id, remove: true }];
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

type PrizeRowFieldsProps = {
  number: number;
  row: PrizeRow;
  errors: ReturnType<typeof prizeRowErrorsOf> | null;
  labelOf: (label: string) => string;
  idPrefix: string;
  removeButtonId: string;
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
            aria-describedby={errors?.title ? titleErrorId : undefined}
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
          error={errors?.description ? words[errors.description] : undefined}
          onChange={(event) => onChange({ description: event.target.value })}
        />
      </FormField>
    </div>
  );
}

type GuidebookFileFieldProps = {
  file: GuidebookFile;
  isRemoved: boolean;
  labelOf: (label: string) => string;
  onToggle: (isRemoved: boolean) => void;
};

function GuidebookFileField({ file, isRemoved, labelOf, onToggle }: GuidebookFileFieldProps) {
  const words = useWords(TAKEDOWN_QUEUE_WORDS).content;
  return (
    <FormField>
      <CheckboxField checked={isRemoved} onChange={(event) => onToggle(event.target.checked)}>
        {labelOf(words.removeFile)}
      </CheckboxField>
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
            aria-label={labelOf(words.viewFileName)}
          >
            <Icon name="eye" size="sm" aria-hidden="true" />
            <span>{words.viewFile}</span>
          </a>
        </div>
      )}
    </FormField>
  );
}

type GuidebookCorrectionFieldsProps = {
  guidebooks: readonly GuidebookCorrectionContent[];
  removedPositions: readonly number[];
  onChange: (removedPositions: number[]) => void;
};

export function GuidebookCorrectionFields({
  guidebooks,
  removedPositions,
  onChange,
}: GuidebookCorrectionFieldsProps) {
  const words = useWords(TAKEDOWN_QUEUE_WORDS).content;

  const toggle = (position: number, isRemoved: boolean) => {
    const others = removedPositions.filter((removed) => removed !== position);
    onChange(isRemoved ? [...others, position] : others);
  };

  return (
    <>
      {guidebooks.map(({ name, url, file }, position) => {
        const isRemoved = removedPositions.includes(position);
        if (url !== null) {
          return (
            <FormField key={position}>
              <CheckboxField
                checked={isRemoved}
                onChange={(event) => toggle(position, event.target.checked)}
              >
                {words.removeLink(name)}
              </CheckboxField>
              <p className="repost-reading-file">{url}</p>
            </FormField>
          );
        }
        if (file === null) return null;
        const labelOf = (label: string): string =>
          guidebooks.length > 1 ? `${label}: ${name}` : label;
        return (
          <GuidebookFileField
            key={position}
            file={file}
            isRemoved={isRemoved}
            labelOf={labelOf}
            onToggle={(removes) => toggle(position, removes)}
          />
        );
      })}
    </>
  );
}

type OneCabangFieldsProps = {
  category: CabangCorrectionContent;
  position: number;
  hasSiblings: boolean;
  edited: CabangCorrectionBody;
  onChange: (change: CabangCorrectionBody) => void;
  withRegistrationUrl: boolean;
  showsErrors: boolean;
  idPrefix: string;
};

function OneCabangFields({
  category,
  position,
  hasSiblings,
  edited,
  onChange,
  withRegistrationUrl,
  showsErrors,
  idPrefix,
}: OneCabangFieldsProps) {
  const words = useWords(TAKEDOWN_QUEUE_WORDS).content;
  const fieldLabels = useWords(COMPETITION_FIELD_WORDS).branch;
  const cabangName =
    category.title.trim() === "" ? words.unnamedBranch(position + 1) : category.title;
  const labelOf = (label: string): string => (hasSiblings ? `${label}: ${cabangName}` : label);
  const registrationUrlId = `${idPrefix}-registration-url`;
  const instructionsId = `${idPrefix}-registration-instructions`;
  const descriptionId = `${idPrefix}-description`;
  const removeButtonIdOf = (row: number): string => `${idPrefix}-prize-${row}-remove`;
  const prizes = edited.prizes ?? category.prizes;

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
      {withRegistrationUrl ? (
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
      ) : null}
      {prizes.map((row, index) => (
        <PrizeRowFields
          key={index}
          number={index + 1}
          row={row}
          errors={showsErrors ? prizeRowErrorsOf(category, row) : null}
          labelOf={labelOf}
          idPrefix={`${idPrefix}-prize-${index}`}
          removeButtonId={removeButtonIdOf(index)}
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
          onChange={(event) => onChange({ description: event.target.value })}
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
          onChange={(event) => onChange({ registrationInstructions: event.target.value })}
        />
      </FormField>
    </>
  );
}

type CabangCorrectionFieldsProps = {
  categories: readonly CabangCorrectionContent[];
  edited: EditedCabang;
  onChange: (edited: EditedCabang) => void;
  // Only the overturn of a claim corrects the sign-up link.
  withRegistrationUrl: boolean;
  showsErrors: boolean;
  idPrefix: string;
};

export function CabangCorrectionFields({
  categories,
  edited,
  onChange,
  withRegistrationUrl,
  showsErrors,
  idPrefix,
}: CabangCorrectionFieldsProps) {
  return (
    <>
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
          withRegistrationUrl={withRegistrationUrl}
          showsErrors={showsErrors}
          idPrefix={`${idPrefix}-${category.id}`}
        />
      ))}
    </>
  );
}
