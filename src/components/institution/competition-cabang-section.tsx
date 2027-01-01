"use client";

import { useState, type ReactNode } from "react";
import { useLanguage } from "@/components/language/language-context";
import { useWords } from "@/components/language/use-words";
import {
  FormInput,
  FormTextareaWithLimit,
  Icon,
  IconButton,
  InfoHint,
  SelectField,
  Tabs,
} from "@/components/ui";
import type { ButtonTone } from "@/components/ui/button";
import { GroupLinkList } from "@/components/institution/cabang-group-link-list";
import type { HostedCabangValues } from "@/components/institution/competition-cabang-values";
import { TopicFieldHead, TopicPicker } from "@/components/institution/competition-topics-editor";
import { AudiencePicker, FeeWaveList } from "@/components/reposts/repost-cabang-controls";
import {
  CheckNote,
  checkNoteIdOf,
  describedByOf,
  FieldError,
  fieldIdOf,
  joinIds,
  type RepostFieldErrors,
} from "@/components/reposts/repost-field-controls";
import {
  emptyFeeWave,
  modeHasTeamSize,
  type RepostCategoryValues,
} from "@/components/reposts/repost-form-values";
import { COMPETITION_MODE_VALUES, getCompetitionModeLabel } from "@/lib/competitions/modes";
import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { BRANCH_EDITOR_WORDS } from "@/lib/language/words/branch-editor-words";
import { COMPETITION_FIELD_WORDS } from "@/lib/language/words/competition-field-words";
import { PUBLISH_LOCK_WORDS } from "@/lib/language/words/publish-lock-words";
import { UI_WORDS } from "@/lib/language/words/ui-words";
import { categoryFieldKey } from "@/lib/reposts/repost-field-labels";
import {
  MAX_HOSTED_FEE_WAVES,
  MAX_REPOST_CATEGORIES,
  MAX_REPOST_DESCRIPTION_LENGTH,
} from "@/lib/reposts/repost-limits";

/** The choices of how a cabang is entered, alone or as a team. */
export const competitionModeChoicesIn = (language: AppLanguage) =>
  COMPETITION_MODE_VALUES.map((value) => ({
    value,
    label: getCompetitionModeLabel(value, language),
  }));

type CabangChange = (patch: Partial<HostedCabangValues>) => void;

// A published cabang may still lower its minimum while the server lists it as lowerable. The
// message says why the typed minimum cannot be saved, and is null when it can.
export type CabangMinimumState = { isLowerable: boolean; message: string | null };

type CabangFieldsProps = {
  cabang: HostedCabangValues;
  position: number;
  errors: RepostFieldErrors;
  locked: boolean;
  minimum: CabangMinimumState;
  onChange: CabangChange;
};

const keyOf = (position: number, field: string): string => categoryFieldKey(position, field);

// One ⓘ for a label: its help, then a lock reason the field points at through the bubble's id.
export function LabelHint({
  hint,
  lockReason,
  lockId,
}: {
  hint?: string;
  lockReason?: string;
  lockId?: string;
}) {
  const text = [hint, lockReason].filter(Boolean).join(" ");
  if (text === "") return null;
  return <InfoHint id={lockReason ? lockId : undefined} text={text} />;
}

/** One group of a cabang: its name in the left column and its fields at the right. */
export function CabangRow({
  label,
  labelFor,
  labelId,
  required = false,
  hint,
  lockReason,
  lockId,
  children,
}: {
  label: string;
  labelFor?: string;
  labelId?: string;
  required?: boolean;
  hint?: string;
  lockReason?: string;
  lockId?: string;
  children: ReactNode;
}) {
  const fieldMarker = useWords(UI_WORDS).fieldMarker;
  const marker = required ? (
    <>
      <span className="form-label-marker" aria-hidden="true">
        {" *"}
      </span>
      <span className="sr-only">{fieldMarker.required}</span>
    </>
  ) : null;
  return (
    <div className="cabang-row">
      <div className="cabang-row-label">
        {labelFor ? (
          <label className="cabang-row-title" htmlFor={labelFor} id={labelId}>
            {label}
            {marker}
          </label>
        ) : (
          <span className="cabang-row-title" id={labelId}>
            {label}
            {marker}
          </span>
        )}
        <LabelHint hint={hint} lockReason={lockReason} lockId={lockId} />
      </div>
      <div className="cabang-row-fields">{children}</div>
    </div>
  );
}

/** One date of a cabang's schedule with its optional time, filed under the request key `field`. */
export type CabangScheduleLine<T> = {
  field: string;
  label: string;
  required: boolean;
  timeLabel: string;
  date: string;
  time: string;
  patchOf: (date: string, time: string) => Partial<T>;
};

/** The two dates every cabang has: when its registration closes and when its work is due. */
export const closeAndSubmissionLinesOf = (
  cabang: RepostCategoryValues,
  language: AppLanguage,
): CabangScheduleLine<RepostCategoryValues>[] => {
  const words = wordsIn(BRANCH_EDITOR_WORDS, language);
  const fieldLabels = wordsIn(COMPETITION_FIELD_WORDS, language).branch;
  return [
    {
      field: "registrationEnd",
      label: fieldLabels.registrationEnd,
      required: true,
      timeLabel: words.closingTimeName,
      date: cabang.registrationEndDate,
      time: cabang.registrationEndTime,
      patchOf: (registrationEndDate, registrationEndTime) => ({
        registrationEndDate,
        registrationEndTime,
      }),
    },
    {
      field: "submissionDeadline",
      label: fieldLabels.submissionDeadline,
      required: false,
      timeLabel: words.submissionTimeName,
      date: cabang.submissionDate,
      time: cabang.submissionTime,
      patchOf: (submissionDate, submissionTime) => ({ submissionDate, submissionTime }),
    },
  ];
};

const hostedScheduleLinesOf = (
  cabang: HostedCabangValues,
  language: AppLanguage,
): CabangScheduleLine<HostedCabangValues>[] => {
  const words = wordsIn(BRANCH_EDITOR_WORDS, language);
  return [
    ...closeAndSubmissionLinesOf(cabang, language),
    {
      field: "resultAnnouncement",
      label: words.resultsLine,
      required: true,
      timeLabel: words.resultsTimeName,
      date: cabang.resultAnnouncementDate,
      time: cabang.resultAnnouncementTime,
      patchOf: (resultAnnouncementDate, resultAnnouncementTime) => ({
        resultAnnouncementDate,
        resultAnnouncementTime,
      }),
    },
  ];
};

/** A cabang's dates, each with an optional time, under one Tanggal and Jam header. */
export function CabangScheduleTable<T>({
  lines,
  position,
  errors,
  onChange,
  notes,
}: {
  lines: CabangScheduleLine<T>[];
  position: number;
  errors: RepostFieldErrors;
  onChange: (patch: Partial<T>) => void;
  // A note under a line's date, keyed like the line's errors.
  notes?: Partial<Record<string, string>>;
}) {
  const words = useWords(BRANCH_EDITOR_WORDS);
  const fieldMarker = useWords(UI_WORDS).fieldMarker;
  return (
    <div className="cabang-schedule">
      <div className="cabang-schedule-head" aria-hidden="true">
        <span />
        <span>{words.dateColumn}</span>
        <span className="cabang-schedule-time-head">
          {words.timeColumn}
          <InfoHint text={words.timeHint} />
        </span>
      </div>
      {lines.map((line) => {
        const dateKey = keyOf(position, line.field);
        const timeKey = `${dateKey}-time`;
        const label = line.label;
        const note = notes?.[dateKey];
        return (
          <div key={line.field} className="cabang-schedule-line">
            <label className="cabang-schedule-label" htmlFor={fieldIdOf(dateKey)}>
              {label}
              {line.required ? (
                <>
                  <span className="form-label-marker" aria-hidden="true">
                    {" *"}
                  </span>
                  <span className="sr-only">{fieldMarker.required}</span>
                </>
              ) : null}
            </label>
            <FormInput
              id={fieldIdOf(dateKey)}
              type="date"
              value={line.date}
              onChange={(event) => onChange(line.patchOf(event.target.value, line.time))}
              aria-invalid={errors[dateKey] ? true : undefined}
              aria-describedby={joinIds(
                describedByOf(dateKey, errors),
                note ? checkNoteIdOf(dateKey) : undefined,
              )}
            />
            <FormInput
              id={fieldIdOf(timeKey)}
              type="time"
              aria-label={line.timeLabel}
              value={line.time}
              onChange={(event) => onChange(line.patchOf(line.date, event.target.value))}
              aria-invalid={errors[timeKey] ? true : undefined}
              aria-describedby={describedByOf(timeKey, errors)}
            />
            <div className="cabang-schedule-errors">
              <FieldError errorKey={dateKey} errors={errors} />
              <FieldError errorKey={timeKey} errors={errors} />
              <CheckNote errorKey={dateKey} note={note} />
            </div>
          </div>
        );
      })}
    </div>
  );
}

function NumberField({
  errorKey,
  errors,
  label,
  value,
  onChange,
  disabled = false,
  hint,
  lockReason,
}: {
  errorKey: string;
  errors: RepostFieldErrors;
  label: string;
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  hint?: string;
  lockReason?: string;
}) {
  const words = useWords(BRANCH_EDITOR_WORDS);
  const lockId = `${fieldIdOf(errorKey)}-lock`;
  const describedBy = [describedByOf(errorKey, errors), lockReason ? lockId : undefined]
    .filter(Boolean)
    .join(" ");
  return (
    <div className="form-field">
      <span className="form-label-row">
        <label className="form-label" htmlFor={fieldIdOf(errorKey)}>
          {label}
        </label>
        <LabelHint hint={hint} lockReason={lockReason} lockId={lockId} />
      </span>
      <FormInput
        id={fieldIdOf(errorKey)}
        type="number"
        inputMode="numeric"
        value={value}
        placeholder={hint ? words.noMinimumPlaceholder : undefined}
        readOnly={disabled}
        onChange={(event) => onChange(event.target.value)}
        aria-invalid={errors[errorKey] ? true : undefined}
        aria-describedby={describedBy || undefined}
      />
      <FieldError errorKey={errorKey} errors={errors} />
    </div>
  );
}

/** Peserta: who may join, alone or as a team, and the fewest entries the cabang needs. */
function ParticipantFields(props: CabangFieldsProps) {
  const { cabang, position, errors, locked, minimum, onChange } = props;
  const language = useLanguage();
  const words = useWords(BRANCH_EDITOR_WORDS);
  const fieldLabels = useWords(COMPETITION_FIELD_WORDS).branch;
  const lockWords = useWords(PUBLISH_LOCK_WORDS);
  const modeKey = keyOf(position, "mode");
  const minimumKey = keyOf(position, "minimumParticipantEntries");
  const minimumErrors =
    minimum.message !== null && !errors[minimumKey]
      ? { ...errors, [minimumKey]: minimum.message }
      : errors;
  const isMinimumClosed = locked && !minimum.isLowerable;
  const modeLockId = `${fieldIdOf(modeKey)}-lock`;
  const modeLabel = fieldLabels.mode;
  const modeLockReason = lockWords.lockedField.mode;
  return (
    <div className="stack-md">
      <AudiencePicker position={position} category={cabang} errors={errors} onChange={onChange} />
      <div className="form-grid">
        <div className="form-field">
          <span className="form-label-row">
            <span className="form-label" id={`${fieldIdOf(modeKey)}-label`}>
              {modeLabel}
            </span>
            {locked ? <InfoHint id={modeLockId} text={modeLockReason} /> : null}
          </span>
          <SelectField
            id={fieldIdOf(modeKey)}
            label={modeLabel}
            placeholder={words.choosePlaceholder}
            options={competitionModeChoicesIn(language)}
            value={cabang.mode}
            onChange={(mode) => onChange({ mode })}
            disabled={locked}
            aria-invalid={errors[modeKey] ? true : undefined}
            aria-describedby={
              [describedByOf(modeKey, errors), locked ? modeLockId : undefined]
                .filter(Boolean)
                .join(" ") || undefined
            }
          />
          <FieldError errorKey={modeKey} errors={errors} />
        </div>
        <NumberField
          errorKey={minimumKey}
          errors={minimumErrors}
          label={fieldLabels.minimumParticipantEntries}
          value={cabang.minimumParticipantEntries}
          onChange={(minimumParticipantEntries) => onChange({ minimumParticipantEntries })}
          disabled={isMinimumClosed}
          hint={words.minimumHint}
          lockReason={isMinimumClosed ? lockWords.minimumClosed : undefined}
        />
        {modeHasTeamSize(cabang.mode) ? (
          <>
            <NumberField
              errorKey={keyOf(position, "minTeamSize")}
              errors={errors}
              label={fieldLabels.minTeamSize}
              value={cabang.minTeamSize}
              onChange={(minTeamSize) => onChange({ minTeamSize })}
            />
            <NumberField
              errorKey={keyOf(position, "maxTeamSize")}
              errors={errors}
              label={fieldLabels.maxTeamSize}
              value={cabang.maxTeamSize}
              onChange={(maxTeamSize) => onChange({ maxTeamSize })}
            />
          </>
        ) : null}
      </div>
    </div>
  );
}

// The fee's lock reason sits in the row label's ⓘ, and the switch points at it by this id.
const feeLockIdOf = (position: number): string => `${fieldIdOf(keyOf(position, "feeState"))}-lock`;

const hostedFeeChoicesIn = (language: AppLanguage) => {
  const words = wordsIn(BRANCH_EDITOR_WORDS, language);
  return [
    { value: "free", label: words.freeChoice },
    { value: "stated", label: words.paidChoice },
  ];
};

/**
 * Biaya pendaftaran: one switch between the fee choices, then the price waves of a paid cabang.
 * `paidDetails` goes above the waves, for what a paid cabang states besides its prices.
 */
export function CabangFeeFields({
  cabang,
  position,
  errors,
  locked,
  onChange,
  labelId,
  choices,
  paidDetails,
  checkNoteId,
  maxFeeWaves,
}: {
  cabang: RepostCategoryValues;
  position: number;
  errors: RepostFieldErrors;
  locked: boolean;
  onChange: (patch: Partial<RepostCategoryValues>) => void;
  labelId: string;
  choices: ReadonlyArray<{ value: string; label: string }>;
  paidDetails?: ReactNode;
  checkNoteId?: string;
  maxFeeWaves: number;
}) {
  const feeKey = keyOf(position, "feeState");
  const lockId = feeLockIdOf(position);
  const chooseFee = (feeState: string) => {
    const needsFirstWave = feeState === "stated" && cabang.feeWaves.length === 0;
    onChange({
      feeState,
      feeWaves: needsFirstWave ? [{ ...emptyFeeWave(), untilClose: true }] : cabang.feeWaves,
    });
  };
  return (
    <div className="stack-md">
      <div
        role="radiogroup"
        aria-labelledby={labelId}
        aria-describedby={joinIds(
          checkNoteId,
          describedByOf(feeKey, errors),
          locked ? lockId : undefined,
        )}
        aria-invalid={errors[feeKey] ? true : undefined}
        className="segmented-choice"
      >
        {choices.map((choice) => {
          const isChosen = cabang.feeState === choice.value;
          return (
            <button
              key={choice.value}
              type="button"
              role="radio"
              aria-checked={isChosen}
              className="segmented-choice-option"
              disabled={locked}
              onClick={() => chooseFee(choice.value)}
            >
              {isChosen ? <Icon name="check" size="sm" aria-hidden="true" /> : null}
              {choice.label}
            </button>
          );
        })}
      </div>
      <FieldError errorKey={feeKey} errors={errors} />
      {cabang.feeState === "stated" ? (
        <>
          {paidDetails}
          <FeeWaveList
            position={position}
            category={cabang}
            errors={errors}
            onChange={onChange}
            locked={locked}
            maxFeeWaves={maxFeeWaves}
          />
        </>
      ) : null}
    </div>
  );
}

/** Every field of one cabang, as label-column rows split by thin lines. */
function CabangFields({
  cabang,
  position,
  errors,
  locked,
  minimum,
  onChange,
  showsName,
  prizes,
  prizeLockReason,
}: CabangFieldsProps & {
  showsName: boolean;
  prizes: ReactNode;
  prizeLockReason: string | null;
}) {
  const language = useLanguage();
  const words = useWords(BRANCH_EDITOR_WORDS);
  const fieldLabels = useWords(COMPETITION_FIELD_WORDS).branch;
  const lockWords = useWords(PUBLISH_LOCK_WORDS);
  const fieldProps = { cabang, position, errors, locked, minimum, onChange };
  const groupLinksLabelId = `${fieldIdOf(keyOf(position, "groupLinks"))}-label`;
  const titleKey = keyOf(position, "title");
  const topicKey = keyOf(position, "topics");
  const topicLabelId = `${fieldIdOf(topicKey)}-label`;
  const feeLabelId = `${fieldIdOf(keyOf(position, "feeState"))}-label`;
  const descriptionKey = keyOf(position, "description");
  return (
    <div className="cabang-rows">
      {showsName ? (
        <CabangRow label={fieldLabels.title} labelFor={fieldIdOf(titleKey)} required>
          <FormInput
            id={fieldIdOf(titleKey)}
            value={cabang.title}
            onChange={(event) => onChange({ title: event.target.value, titleEdited: true })}
            aria-invalid={errors[titleKey] ? true : undefined}
            aria-describedby={describedByOf(titleKey, errors)}
          />
          <FieldError errorKey={titleKey} errors={errors} />
        </CabangRow>
      ) : null}
      <CabangRow label={words.scheduleRow}>
        <CabangScheduleTable
          lines={hostedScheduleLinesOf(cabang, language)}
          position={position}
          errors={errors}
          onChange={onChange}
        />
      </CabangRow>
      <CabangRow label={words.participantsRow}>
        <ParticipantFields {...fieldProps} />
      </CabangRow>
      <CabangRow
        label={fieldLabels.groupLinks}
        labelId={groupLinksLabelId}
        hint={showsName ? words.groupLinkHintOfSeveral : words.groupLinkHintOfOnly}
      >
        <GroupLinkList
          position={position}
          labelId={groupLinksLabelId}
          links={cabang.groupLinks}
          errors={errors}
          onChange={(groupLinks) => onChange({ groupLinks })}
        />
      </CabangRow>
      <CabangRow
        label={fieldLabels.feeState}
        labelId={feeLabelId}
        required
        lockReason={locked ? lockWords.lockedField.feeAmount : undefined}
        lockId={feeLockIdOf(position)}
      >
        <CabangFeeFields
          cabang={cabang}
          position={position}
          errors={errors}
          locked={locked}
          onChange={onChange}
          labelId={feeLabelId}
          choices={hostedFeeChoicesIn(language)}
          maxFeeWaves={MAX_HOSTED_FEE_WAVES}
        />
      </CabangRow>
      <CabangRow label={fieldLabels.topics} labelId={topicLabelId} required>
        <TopicFieldHead pickedCount={cabang.topics.length} />
        <TopicPicker
          picked={cabang.topics}
          onChange={(topics) => onChange({ topics })}
          labelId={topicLabelId}
          describedBy={describedByOf(topicKey, errors)}
          invalid={Boolean(errors[topicKey])}
        />
        <FieldError errorKey={topicKey} errors={errors} />
      </CabangRow>
      <CabangRow label={words.descriptionRow} labelFor={fieldIdOf(descriptionKey)}>
        <FormTextareaWithLimit
          id={fieldIdOf(descriptionKey)}
          rows={4}
          placeholder={words.descriptionPlaceholder}
          value={cabang.description}
          maxLength={MAX_REPOST_DESCRIPTION_LENGTH}
          error={errors[descriptionKey]}
          onChange={(event) => onChange({ description: event.target.value })}
        />
      </CabangRow>
      <CabangRow
        label={words.prizesRow}
        hint={words.prizeHint}
        lockReason={prizeLockReason ?? undefined}
      >
        {prizes}
      </CabangRow>
    </div>
  );
}

/** The name a tab shows: the cabang's own name, or its number while it has none. */
const tabLabelOf = (
  cabang: RepostCategoryValues,
  position: number,
  language: AppLanguage,
): string => {
  if (cabang.title.trim() !== "") return cabang.title;
  return wordsIn(BRANCH_EDITOR_WORDS, language).branchName(position + 1);
};

// The first cabang with a refusal, so a save that fails opens the tab holding the field.
const firstPositionWithError = (errors: RepostFieldErrors): number | null => {
  const positions = Object.keys(errors)
    .map((key) => /^categories\.(\d+)\./.exec(key)?.[1])
    .filter((position): position is string => position !== undefined)
    .map(Number);
  return positions.length > 0 ? Math.min(...positions) : null;
};

/**
 * The cabang of a competition in one card. With one cabang the card is "Detail lomba" and the
 * cabang has no name of its own. From the second cabang the card is "Cabang lomba" with one tab
 * per cabang, each with its name field. One element tree draws both, so what a cabang holds
 * unsaved stays when another cabang is added or removed.
 */
export function CabangCard<T extends RepostCategoryValues>({
  cabang,
  errors,
  locked,
  headingId,
  hint,
  lockReason,
  onAdd,
  onRemove,
  removeTone,
  fieldsOf,
  tabRowActionsOf,
}: {
  cabang: T[];
  errors: RepostFieldErrors;
  // The list of cabang no longer changes: no cabang is added or removed.
  locked: boolean;
  headingId: string;
  // The ⓘ beside the heading: what a cabang is, then why the list is locked.
  hint?: string;
  lockReason?: string;
  onAdd: () => void;
  onRemove: (position: number) => void;
  // Set by a caller whose onRemove opens a destructive confirm dialog.
  removeTone?: ButtonTone;
  fieldsOf: (entry: T, position: number, showsName: boolean) => ReactNode;
  // Controls at the end of the tab row that act on the open cabang, such as its order.
  tabRowActionsOf?: (openPosition: number) => ReactNode;
}) {
  const language = useLanguage();
  const words = useWords(BRANCH_EDITOR_WORDS);
  const isOnlyCabang = cabang.length === 1;
  const isFull = cabang.length >= MAX_REPOST_CATEGORIES;
  const [openKey, setOpenKey] = useState(cabang[0]?.key ?? "");
  const errorPosition = firstPositionWithError(errors);
  const errorKey = errorPosition === null ? null : (cabang[errorPosition]?.key ?? null);
  const [shownErrorKey, setShownErrorKey] = useState<string | null>(null);
  if (errorKey !== shownErrorKey) {
    setShownErrorKey(errorKey);
    if (errorKey !== null) setOpenKey(errorKey);
  }
  // A cabang just added opens at once, so its fields are in front of the organiser.
  const [shownCount, setShownCount] = useState(cabang.length);
  if (cabang.length !== shownCount) {
    setShownCount(cabang.length);
    const added = cabang.at(-1);
    if (cabang.length > shownCount && added) setOpenKey(added.key);
  }
  const openPosition = Math.max(
    0,
    cabang.findIndex((entry) => entry.key === openKey),
  );

  return (
    <section className="content-section cabang-card" aria-labelledby={headingId}>
      <div className="section-heading cabang-card-heading">
        <span className="form-label-row">
          <h2 id={headingId}>{isOnlyCabang ? words.onlyBranchHeading : words.branchesHeading}</h2>
          <LabelHint hint={hint} lockReason={lockReason} lockId={`${headingId}-lock`} />
        </span>
        {locked ? null : (
          <span className="cabang-card-actions">
            {isOnlyCabang ? null : (
              <span className="form-counter">{`${cabang.length}/${MAX_REPOST_CATEGORIES}`}</span>
            )}
            <IconButton
              variant="outline"
              icon="plus"
              label={words.addBranchName}
              tooltip={isFull ? words.branchLimit(MAX_REPOST_CATEGORIES) : undefined}
              disabled={isFull}
              onClick={onAdd}
            />
          </span>
        )}
      </div>
      <FieldError errorKey="categories" errors={errors} />
      <Tabs
        label={words.branchesHeading}
        selectedId={cabang[openPosition]?.key ?? ""}
        onSelect={setOpenKey}
        keepsHiddenPanels
        hidesTabRow={isOnlyCabang}
        endActions={tabRowActionsOf?.(openPosition)}
        tabs={cabang.map((entry, position) => ({
          id: entry.key,
          label: tabLabelOf(entry, position, language),
          panel: (
            <div
              className={isOnlyCabang ? undefined : "stack-md"}
              role="group"
              aria-label={isOnlyCabang ? words.onlyBranchHeading : words.branchName(position + 1)}
            >
              {isOnlyCabang ? null : (
                <div className="cabang-panel-head">
                  <span className="edit-number-mark" aria-hidden="true">
                    {position + 1}
                  </span>
                  <h3 className="cabang-panel-title">{tabLabelOf(entry, position, language)}</h3>
                  {locked ? null : (
                    <span className="cabang-card-actions">
                      <IconButton
                        variant="outline"
                        tone={removeTone}
                        icon="trash"
                        label={words.deleteBranchName(position + 1)}
                        onClick={() => onRemove(position)}
                      />
                    </span>
                  )}
                </div>
              )}
              {fieldsOf(entry, position, !isOnlyCabang)}
            </div>
          ),
        }))}
      />
    </section>
  );
}

const HOSTED_HEADING_ID = "hosted-categories-heading";

/** The cabang card of a hosted competition, whose list of cabang locks once it is published. */
export function HostedCabangSection({
  cabang,
  errors,
  locked,
  onCabangChange,
  onAdd,
  onRemove,
  prizesOf,
  prizeLockReasonOf,
  minimumOf,
}: {
  cabang: HostedCabangValues[];
  errors: RepostFieldErrors;
  locked: boolean;
  minimumOf: (cabang: HostedCabangValues) => CabangMinimumState;
  onCabangChange: (position: number, patch: Partial<HostedCabangValues>) => void;
  onAdd: () => void;
  onRemove: (position: number) => void;
  prizesOf: (cabang: HostedCabangValues, position: number) => ReactNode;
  // Why a cabang's prizes are locked, for the ⓘ beside Hadiah, or null.
  prizeLockReasonOf: (cabang: HostedCabangValues) => string | null;
}) {
  const words = useWords(BRANCH_EDITOR_WORDS);
  const lockWords = useWords(PUBLISH_LOCK_WORDS);
  const isOnlyCabang = cabang.length === 1;
  const cabangHint = locked ? words.hint : words.draftHint;
  return (
    <CabangCard
      cabang={cabang}
      errors={errors}
      locked={locked}
      headingId={HOSTED_HEADING_ID}
      hint={isOnlyCabang ? undefined : cabangHint}
      lockReason={locked ? lockWords.cabangList : undefined}
      onAdd={onAdd}
      onRemove={onRemove}
      fieldsOf={(entry, position, showsName) => (
        <CabangFields
          cabang={entry}
          position={position}
          errors={errors}
          locked={locked}
          minimum={minimumOf(entry)}
          onChange={(patch) => onCabangChange(position, patch)}
          showsName={showsName}
          prizes={prizesOf(entry, position)}
          prizeLockReason={prizeLockReasonOf(entry)}
        />
      )}
    />
  );
}
