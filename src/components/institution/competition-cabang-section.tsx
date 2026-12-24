"use client";

import { useState, type ReactNode } from "react";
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
import { COMPETITION_MODE_OPTIONS } from "@/lib/competitions/modes";
import {
  CABANG_LIST_LOCK_REASON,
  MINIMUM_CLOSED_MESSAGE,
  PUBLISH_LOCK_REASONS,
} from "@/lib/competitions/publish-locks";
import { categoryFieldKey, REPOST_CATEGORY_FIELD_LABELS } from "@/lib/reposts/repost-field-labels";
import { MAX_REPOST_CATEGORIES, MAX_REPOST_DESCRIPTION_LENGTH } from "@/lib/reposts/repost-limits";

const CABANG_HINT = "Satu cabang untuk setiap lomba yang diikuti peserta.";
const CABANG_DRAFT_HINT = `${CABANG_HINT} Daftar cabang terkunci setelah lomba tayang.`;
const TIME_HINT =
  "Kosongkan bila hanya tanggal yang disebutkan. Berlaku pukul\u00a023.59\u00a0WIB.";
const MINIMUM_HINT =
  "Kosongkan bila tidak ada minimum. Satu individu atau satu tim dihitung satu pendaftaran.";
const PRIZE_HINT = "Nominal tunai hanya ditampilkan, karena pembayaran belum aktif.";
const SEVERAL_CABANG_GROUP_LINK_HINT =
  "Hanya peserta cabang ini yang melihatnya. Untuk cabang berbayar, tautan tampil setelah bukti transfer diterima. Tautan yang sudah terkirim tidak bisa ditarik. Ganti tautan grup jika ada peserta yang dikeluarkan. Peserta mendapat pemberitahuan saat tautan ditambah, diganti atau dihapus, dan tidak saat keterangannya saja yang diubah.";
const ONLY_CABANG_GROUP_LINK_HINT =
  "Hanya peserta lomba ini yang melihatnya. Untuk lomba berbayar, tautan tampil setelah bukti transfer diterima. Tautan yang sudah terkirim tidak bisa ditarik. Ganti tautan grup jika ada peserta yang dikeluarkan. Peserta mendapat pemberitahuan saat tautan ditambah, diganti atau dihapus, dan tidak saat keterangannya saja yang diubah.";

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
  const marker = required ? (
    <>
      <span className="form-label-marker" aria-hidden="true">
        {" *"}
      </span>
      <span className="sr-only"> (wajib)</span>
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
): CabangScheduleLine<RepostCategoryValues>[] => [
  {
    field: "registrationEnd",
    label: REPOST_CATEGORY_FIELD_LABELS.registrationEnd,
    required: true,
    timeLabel: "Jam penutupan",
    date: cabang.registrationEndDate,
    time: cabang.registrationEndTime,
    patchOf: (registrationEndDate, registrationEndTime) => ({
      registrationEndDate,
      registrationEndTime,
    }),
  },
  {
    field: "submissionDeadline",
    label: REPOST_CATEGORY_FIELD_LABELS.submissionDeadline,
    required: false,
    timeLabel: "Jam pengumpulan",
    date: cabang.submissionDate,
    time: cabang.submissionTime,
    patchOf: (submissionDate, submissionTime) => ({ submissionDate, submissionTime }),
  },
];

const hostedScheduleLinesOf = (
  cabang: HostedCabangValues,
): CabangScheduleLine<HostedCabangValues>[] => [
  ...closeAndSubmissionLinesOf(cabang),
  {
    field: "resultAnnouncement",
    label: "Pengumuman hasil",
    required: true,
    timeLabel: "Jam pengumuman",
    date: cabang.resultAnnouncementDate,
    time: cabang.resultAnnouncementTime,
    patchOf: (resultAnnouncementDate, resultAnnouncementTime) => ({
      resultAnnouncementDate,
      resultAnnouncementTime,
    }),
  },
];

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
  return (
    <div className="cabang-schedule">
      <div className="cabang-schedule-head" aria-hidden="true">
        <span />
        <span>Tanggal</span>
        <span className="cabang-schedule-time-head">
          Jam
          <InfoHint text={TIME_HINT} />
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
                  <span className="sr-only"> (wajib)</span>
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
        placeholder={hint ? "Tanpa minimum" : undefined}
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
  const modeKey = keyOf(position, "mode");
  const minimumKey = keyOf(position, "minimumParticipantEntries");
  const minimumErrors =
    minimum.message !== null && !errors[minimumKey]
      ? { ...errors, [minimumKey]: minimum.message }
      : errors;
  const isMinimumClosed = locked && !minimum.isLowerable;
  const modeLockId = `${fieldIdOf(modeKey)}-lock`;
  const modeLabel = REPOST_CATEGORY_FIELD_LABELS.mode;
  const modeLockReason = PUBLISH_LOCK_REASONS.mode;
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
            placeholder="Pilih"
            options={[...COMPETITION_MODE_OPTIONS]}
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
          label={REPOST_CATEGORY_FIELD_LABELS.minimumParticipantEntries}
          value={cabang.minimumParticipantEntries}
          onChange={(minimumParticipantEntries) => onChange({ minimumParticipantEntries })}
          disabled={isMinimumClosed}
          hint={MINIMUM_HINT}
          lockReason={isMinimumClosed ? MINIMUM_CLOSED_MESSAGE : undefined}
        />
        {modeHasTeamSize(cabang.mode) ? (
          <>
            <NumberField
              errorKey={keyOf(position, "minTeamSize")}
              errors={errors}
              label={REPOST_CATEGORY_FIELD_LABELS.minTeamSize}
              value={cabang.minTeamSize}
              onChange={(minTeamSize) => onChange({ minTeamSize })}
            />
            <NumberField
              errorKey={keyOf(position, "maxTeamSize")}
              errors={errors}
              label={REPOST_CATEGORY_FIELD_LABELS.maxTeamSize}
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

const HOSTED_FEE_CHOICES = [
  { value: "free", label: "Gratis" },
  { value: "stated", label: "Berbayar" },
] as const;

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
        <CabangRow
          label={REPOST_CATEGORY_FIELD_LABELS.title}
          labelFor={fieldIdOf(titleKey)}
          required
        >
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
      <CabangRow label="Jadwal cabang">
        <CabangScheduleTable
          lines={hostedScheduleLinesOf(cabang)}
          position={position}
          errors={errors}
          onChange={onChange}
        />
      </CabangRow>
      <CabangRow label="Peserta">
        <ParticipantFields {...fieldProps} />
      </CabangRow>
      <CabangRow
        label={REPOST_CATEGORY_FIELD_LABELS.groupLinks}
        labelId={groupLinksLabelId}
        hint={showsName ? SEVERAL_CABANG_GROUP_LINK_HINT : ONLY_CABANG_GROUP_LINK_HINT}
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
        label={REPOST_CATEGORY_FIELD_LABELS.feeState}
        labelId={feeLabelId}
        required
        lockReason={locked ? PUBLISH_LOCK_REASONS.feeAmount : undefined}
        lockId={feeLockIdOf(position)}
      >
        <CabangFeeFields
          cabang={cabang}
          position={position}
          errors={errors}
          locked={locked}
          onChange={onChange}
          labelId={feeLabelId}
          choices={HOSTED_FEE_CHOICES}
        />
      </CabangRow>
      <CabangRow label={REPOST_CATEGORY_FIELD_LABELS.topics} labelId={topicLabelId} required>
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
      <CabangRow label="Deskripsi" labelFor={fieldIdOf(descriptionKey)}>
        <FormTextareaWithLimit
          id={fieldIdOf(descriptionKey)}
          rows={4}
          placeholder="Ceritakan isi cabang ini…"
          value={cabang.description}
          maxLength={MAX_REPOST_DESCRIPTION_LENGTH}
          error={errors[descriptionKey]}
          onChange={(event) => onChange({ description: event.target.value })}
        />
      </CabangRow>
      <CabangRow label="Hadiah" hint={PRIZE_HINT} lockReason={prizeLockReason ?? undefined}>
        {prizes}
      </CabangRow>
    </div>
  );
}

/** The name a tab shows: the cabang's own name, or its number while it has none. */
const tabLabelOf = (cabang: RepostCategoryValues, position: number): string =>
  cabang.title.trim() === "" ? `Cabang ${position + 1}` : cabang.title;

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
          <h2 id={headingId}>{isOnlyCabang ? "Detail lomba" : "Cabang lomba"}</h2>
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
              label="Tambah cabang lomba"
              tooltip={isFull ? `Paling banyak ${MAX_REPOST_CATEGORIES} cabang` : undefined}
              disabled={isFull}
              onClick={onAdd}
            />
          </span>
        )}
      </div>
      <FieldError errorKey="categories" errors={errors} />
      <Tabs
        label="Cabang lomba"
        selectedId={cabang[openPosition]?.key ?? ""}
        onSelect={setOpenKey}
        keepsHiddenPanels
        hidesTabRow={isOnlyCabang}
        endActions={tabRowActionsOf?.(openPosition)}
        tabs={cabang.map((entry, position) => ({
          id: entry.key,
          label: tabLabelOf(entry, position),
          panel: (
            <div
              className={isOnlyCabang ? undefined : "stack-md"}
              role="group"
              aria-label={isOnlyCabang ? "Detail lomba" : `Cabang ${position + 1}`}
            >
              {isOnlyCabang ? null : (
                <div className="cabang-panel-head">
                  <span className="edit-number-mark" aria-hidden="true">
                    {position + 1}
                  </span>
                  <h3 className="cabang-panel-title">{tabLabelOf(entry, position)}</h3>
                  {locked ? null : (
                    <span className="cabang-card-actions">
                      <IconButton
                        variant="outline"
                        tone={removeTone}
                        icon="trash"
                        label={`Hapus cabang ${position + 1}`}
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
  const isOnlyCabang = cabang.length === 1;
  const cabangHint = locked ? CABANG_HINT : CABANG_DRAFT_HINT;
  return (
    <CabangCard
      cabang={cabang}
      errors={errors}
      locked={locked}
      headingId={HOSTED_HEADING_ID}
      hint={isOnlyCabang ? undefined : cabangHint}
      lockReason={locked ? CABANG_LIST_LOCK_REASON : undefined}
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
