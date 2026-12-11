"use client";

import type { ReactNode } from "react";
import {
  Button,
  CheckboxField,
  ChoiceCard,
  Feedback,
  FormField,
  FormLabel,
  FormLabelText,
  FormTextareaWithLimit,
  IconButton,
  Panel,
  TagChoiceChip,
} from "@/components/ui";
import { TopicCheckboxes, togglePicked } from "@/components/institution/competition-topics-editor";
import {
  FieldError,
  RepostChoiceField,
  RepostTextField,
  describedByOf,
  fieldIdOf,
  type RepostFieldErrors,
} from "@/components/reposts/repost-field-controls";
import {
  REPOST_FEE_BASIS_OPTIONS,
  REPOST_FEE_STATE_OPTIONS,
} from "@/components/reposts/repost-form-options";
import {
  emptyFeeWave,
  modeHasTeamSize,
  type RepostCategoryValues,
  type RepostFeeWaveValues,
} from "@/components/reposts/repost-form-values";
import { COMPETITION_AUDIENCE_OPTIONS } from "@/lib/competitions/audiences";
import { COMPETITION_MODE_OPTIONS } from "@/lib/competitions/modes";
import {
  categoryFieldKey,
  feeWaveFieldKey,
  REPOST_CATEGORY_FIELD_LABELS,
  REPOST_FEE_WAVE_FIELD_LABELS,
} from "@/lib/reposts/repost-field-labels";
import { MAX_REPOST_DESCRIPTION_LENGTH, MAX_REPOST_FEE_WAVES } from "@/lib/reposts/repost-limits";

export const STALE_CATEGORY_CLOSE_MESSAGE =
  "Tanggal penutupan cabang ini sudah lewat. Periksa apakah post ini masih berlaku.";

const STALE_ONLY_CABANG_CLOSE_MESSAGE =
  "Tanggal penutupan pendaftaran sudah lewat. Periksa apakah post ini masih berlaku.";

type CategoryField = keyof typeof REPOST_CATEGORY_FIELD_LABELS;

export type RepostCategoryCardProps = {
  position: number;
  total: number;
  category: RepostCategoryValues;
  errors: RepostFieldErrors;
  // Today as a WIB calendar date, for the warning on a close that has passed.
  today: string;
  onChange: (patch: Partial<RepostCategoryValues>) => void;
  onRemove: () => void;
  onMove?: (direction: -1 | 1) => void;
  kind?: "repost" | "hosted";
  // A published hosted competition: the cabang list, the fee and the mode no longer change.
  locked?: boolean;
  // The hosted competition holds this one cabang, so the card reads as the competition's own details.
  isOnlyCabang?: boolean;
  extraFields?: ReactNode;
};

type CardFieldsProps = Pick<
  RepostCategoryCardProps,
  "position" | "category" | "errors" | "onChange"
>;

type LockableFieldsProps = CardFieldsProps & { locked: boolean };

type FeeFieldsProps = LockableFieldsProps & { hosted: boolean };

const keyOf = (position: number, field: CategoryField): string => categoryFieldKey(position, field);

function CategoryTextField({
  position,
  errors,
  onChange,
  field,
  value,
  patchOf,
  required,
  type,
  help,
  inputMode,
}: Pick<CardFieldsProps, "position" | "errors" | "onChange"> & {
  field: CategoryField;
  value: string;
  patchOf: (value: string) => Partial<RepostCategoryValues>;
  required?: boolean;
  type?: "text" | "date" | "time" | "number";
  help?: string;
  inputMode?: "numeric";
}) {
  return (
    <RepostTextField
      errorKey={keyOf(position, field)}
      errors={errors}
      label={REPOST_CATEGORY_FIELD_LABELS[field]}
      value={value}
      onChange={(next) => onChange(patchOf(next))}
      required={required}
      type={type}
      help={help}
      inputMode={inputMode}
    />
  );
}

function CloseFields(props: CardFieldsProps) {
  const { position, category, errors, onChange } = props;
  return (
    <div className="form-grid">
      <RepostTextField
        errorKey={keyOf(position, "registrationEnd")}
        errors={errors}
        label={REPOST_CATEGORY_FIELD_LABELS.registrationEnd}
        value={category.registrationEndDate}
        onChange={(registrationEndDate) => onChange({ registrationEndDate })}
        type="date"
        required
      />
      <RepostTextField
        errorKey={`${keyOf(position, "registrationEnd")}-time`}
        errors={errors}
        label="Jam penutupan"
        value={category.registrationEndTime}
        onChange={(registrationEndTime) => onChange({ registrationEndTime })}
        type="time"
        help="Kosongkan bila hanya tanggal yang disebutkan. Tutup pukul 23.59 WIB."
      />
      <RepostTextField
        errorKey={keyOf(position, "submissionDeadline")}
        errors={errors}
        label={REPOST_CATEGORY_FIELD_LABELS.submissionDeadline}
        value={category.submissionDate}
        onChange={(submissionDate) => onChange({ submissionDate })}
        type="date"
      />
      <RepostTextField
        errorKey={`${keyOf(position, "submissionDeadline")}-time`}
        errors={errors}
        label="Jam pengumpulan"
        value={category.submissionTime}
        onChange={(submissionTime) => onChange({ submissionTime })}
        type="time"
        help="Kosongkan bila hanya tanggal yang disebutkan. Berlaku pukul 23.59 WIB."
      />
    </div>
  );
}

export function AudiencePicker({ position, category, errors, onChange }: CardFieldsProps) {
  const errorKey = keyOf(position, "audience");
  const toggle = (audience: string) => {
    const next = category.audience.includes(audience)
      ? category.audience.filter((item) => item !== audience)
      : [...category.audience, audience];
    onChange({ audience: next });
  };

  return (
    <FormField>
      <FormLabelText id={`${fieldIdOf(errorKey)}-label`} required>
        {REPOST_CATEGORY_FIELD_LABELS.audience}
      </FormLabelText>
      <div
        className="tag-choice-list"
        role="group"
        aria-labelledby={`${fieldIdOf(errorKey)}-label`}
        aria-describedby={describedByOf(errorKey, errors)}
      >
        {COMPETITION_AUDIENCE_OPTIONS.map((option) => (
          <TagChoiceChip
            key={option.value}
            checked={category.audience.includes(option.value)}
            onChange={() => toggle(option.value)}
          >
            {option.label}
          </TagChoiceChip>
        ))}
      </div>
      <FieldError errorKey={errorKey} errors={errors} />
    </FormField>
  );
}

function ModeFields(props: LockableFieldsProps) {
  const { position, category, errors, onChange, locked } = props;
  return (
    <div className="form-grid">
      <RepostChoiceField
        errorKey={keyOf(position, "mode")}
        errors={errors}
        label={REPOST_CATEGORY_FIELD_LABELS.mode}
        value={category.mode}
        onChange={(mode) => onChange({ mode })}
        options={COMPETITION_MODE_OPTIONS}
        disabled={locked}
      />
      {modeHasTeamSize(category.mode) ? (
        <>
          <CategoryTextField
            {...props}
            field="minTeamSize"
            value={category.minTeamSize}
            patchOf={(minTeamSize) => ({ minTeamSize })}
            type="number"
            inputMode="numeric"
          />
          <CategoryTextField
            {...props}
            field="maxTeamSize"
            value={category.maxTeamSize}
            patchOf={(maxTeamSize) => ({ maxTeamSize })}
            type="number"
            inputMode="numeric"
          />
        </>
      ) : null}
    </div>
  );
}

type FeeWaveRowProps = {
  position: number;
  wave: number;
  isLast: boolean;
  value: RepostFeeWaveValues;
  errors: RepostFieldErrors;
  onChange: (patch: Partial<RepostFeeWaveValues>) => void;
  onRemove: () => void;
  locked: boolean;
};

function FeeWaveRow({
  position,
  wave,
  isLast,
  value,
  errors,
  onChange,
  onRemove,
  locked,
}: FeeWaveRowProps) {
  const endsOnKey = feeWaveFieldKey(position, wave, "endsOn");
  const showsUntilClose = isLast;
  // One compact line: the amount, the end date or the until-close box, and the bin beside them.
  return (
    <div className="fee-wave-row">
      <RepostTextField
        errorKey={feeWaveFieldKey(position, wave, "amount")}
        errors={errors}
        label={`${REPOST_FEE_WAVE_FIELD_LABELS.amount} ${wave + 1}`}
        value={value.amount}
        onChange={(amount) => onChange({ amount })}
        type="number"
        inputMode="numeric"
        required
        disabled={locked}
        inputData={{ "data-fee-wave-amount": "" }}
      />
      {showsUntilClose && value.untilClose ? null : (
        <RepostTextField
          errorKey={endsOnKey}
          errors={errors}
          label={`${REPOST_FEE_WAVE_FIELD_LABELS.endsOn} ${wave + 1}`}
          value={value.endsOn}
          onChange={(endsOn) => onChange({ endsOn })}
          type="date"
          required
          disabled={locked}
        />
      )}
      {showsUntilClose ? (
        <CheckboxField
          id={`${fieldIdOf(endsOnKey)}-until-close`}
          checked={value.untilClose}
          disabled={locked}
          onChange={(event) => onChange({ untilClose: event.target.checked })}
        >
          sampai pendaftaran ditutup
        </CheckboxField>
      ) : null}
      <IconButton
        variant="outline"
        icon="trash"
        label={`Hapus gelombang ${wave + 1}`}
        disabled={locked}
        onClick={onRemove}
      />
    </div>
  );
}

export function FeeWaveList({ position, category, errors, onChange, locked }: LockableFieldsProps) {
  const wavesKey = keyOf(position, "feeWaves");
  const setWave = (index: number, patch: Partial<RepostFeeWaveValues>) => {
    onChange({
      feeWaves: category.feeWaves.map((wave, at) => (at === index ? { ...wave, ...patch } : wave)),
    });
  };
  const removeWave = (index: number) => {
    const remaining = category.feeWaves.filter((_, at) => at !== index);
    const lastIndex = remaining.length - 1;
    onChange({
      feeWaves: remaining.map((wave, at) =>
        at === lastIndex ? wave : { ...wave, untilClose: false },
      ),
    });
  };
  const addWave = () => {
    const earlier = category.feeWaves.map((wave) => ({ ...wave, untilClose: false }));
    onChange({ feeWaves: [...earlier, { ...emptyFeeWave(), untilClose: true }] });
  };

  return (
    <div className="stack-md">
      <div className="fee-wave-head">
        <FormLabelText id={`${fieldIdOf(wavesKey)}-label`} required>
          {REPOST_CATEGORY_FIELD_LABELS.feeWaves}
        </FormLabelText>
        {category.feeWaves.length < MAX_REPOST_FEE_WAVES ? (
          <IconButton
            variant="outline"
            icon="plus"
            label="Tambah gelombang"
            disabled={locked}
            onClick={addWave}
          />
        ) : null}
      </div>
      {category.feeWaves.map((wave, index) => (
        <FeeWaveRow
          key={index}
          position={position}
          wave={index}
          isLast={index === category.feeWaves.length - 1}
          value={wave}
          errors={errors}
          onChange={(patch) => setWave(index, patch)}
          onRemove={() => removeWave(index)}
          locked={locked}
        />
      ))}
      <FieldError errorKey={wavesKey} errors={errors} />
    </div>
  );
}

function FeeFields(props: FeeFieldsProps) {
  const { position, category, errors, onChange, locked, hosted } = props;
  const errorKey = keyOf(position, "feeState");
  const isStated = category.feeState === "stated";
  const feeOptions = hosted
    ? REPOST_FEE_STATE_OPTIONS.filter((option) => option.value !== "not_stated")
    : REPOST_FEE_STATE_OPTIONS;
  const chooseFee = (feeState: string) => {
    const needsFirstWave = feeState === "stated" && category.feeWaves.length === 0;
    onChange({
      feeState,
      feeWaves: needsFirstWave ? [{ ...emptyFeeWave(), untilClose: true }] : category.feeWaves,
    });
  };

  return (
    <div className="stack-md">
      <FormField>
        <FormLabelText id={`${fieldIdOf(errorKey)}-label`} required>
          {REPOST_CATEGORY_FIELD_LABELS.feeState}
        </FormLabelText>
        <div
          role="radiogroup"
          aria-labelledby={`${fieldIdOf(errorKey)}-label`}
          className="stack-sm"
        >
          {feeOptions.map((option) => (
            <ChoiceCard
              key={option.value}
              title={option.label}
              selected={category.feeState === option.value}
              disabled={locked}
              onSelect={() => chooseFee(option.value)}
            />
          ))}
        </div>
        <FieldError errorKey={errorKey} errors={errors} />
      </FormField>
      {isStated ? (
        <>
          {hosted ? null : (
            <RepostChoiceField
              errorKey={keyOf(position, "feeBasis")}
              errors={errors}
              label={REPOST_CATEGORY_FIELD_LABELS.feeBasis}
              value={category.feeBasis}
              onChange={(feeBasis) => onChange({ feeBasis })}
              options={REPOST_FEE_BASIS_OPTIONS}
            />
          )}
          <FeeWaveList {...props} />
        </>
      ) : null}
    </div>
  );
}

function PrizeFields(props: CardFieldsProps) {
  const { category } = props;
  return (
    <div className="form-grid">
      <CategoryTextField
        {...props}
        field="prizeTotalAmount"
        value={category.prizeTotalAmount}
        patchOf={(prizeTotalAmount) => ({ prizeTotalAmount })}
        type="number"
        inputMode="numeric"
      />
      <CategoryTextField
        {...props}
        field="prizeFirstAmount"
        value={category.prizeFirstAmount}
        patchOf={(prizeFirstAmount) => ({ prizeFirstAmount })}
        type="number"
        inputMode="numeric"
      />
    </div>
  );
}

function TopicsField({ position, category, errors, onChange }: CardFieldsProps) {
  const errorKey = keyOf(position, "topics");
  return (
    <FormField>
      <FormLabelText id={`${fieldIdOf(errorKey)}-label`} required>
        {REPOST_CATEGORY_FIELD_LABELS.topics}
      </FormLabelText>
      <p className="form-help">Pilih 1 sampai 5 topik. Topik pertama tampil sebagai label utama.</p>
      <TopicCheckboxes
        picked={category.topics}
        onToggle={(topic) => onChange({ topics: togglePicked(category.topics, topic) })}
      />
      <FieldError errorKey={errorKey} errors={errors} />
    </FormField>
  );
}

function DescriptionField({
  position,
  category,
  errors,
  onChange,
  label,
}: CardFieldsProps & { label: string }) {
  const errorKey = keyOf(position, "description");
  return (
    <FormField>
      <FormLabel htmlFor={fieldIdOf(errorKey)} optional>
        {label}
      </FormLabel>
      <FormTextareaWithLimit
        id={fieldIdOf(errorKey)}
        rows={4}
        value={category.description}
        maxLength={MAX_REPOST_DESCRIPTION_LENGTH}
        error={errors[errorKey]}
        onChange={(event) => onChange({ description: event.target.value })}
      />
    </FormField>
  );
}

const isCloseInThePast = (category: RepostCategoryValues, today: string): boolean =>
  category.registrationEndDate !== "" && category.registrationEndDate < today;

export function RepostCategoryCard(props: RepostCategoryCardProps) {
  const { position, total, category, errors, today, onChange, onRemove, onMove, extraFields } =
    props;
  const { kind = "repost", locked = false, isOnlyCabang = false } = props;
  const hosted = kind === "hosted";
  const fieldProps = { position, category, errors, onChange };
  const number = position + 1;
  const panelName = isOnlyCabang ? "Detail lomba" : `Cabang ${number}`;
  const descriptionLabel = isOnlyCabang
    ? "Deskripsi singkat"
    : REPOST_CATEGORY_FIELD_LABELS.description;

  return (
    <Panel as="article" className="stack-md repost-category-card" aria-label={panelName}>
      {isOnlyCabang ? null : (
        <div className="repost-category-card-header">
          <h3 className="section-title">{`Cabang ${number}`}</h3>
          <div className="cluster">
            {hosted || !onMove ? null : (
              <>
                <Button
                  variant="outline"
                  size="sm"
                  aria-label={`Naikkan cabang ${number}`}
                  disabled={position === 0}
                  onClick={() => onMove(-1)}
                >
                  Naik
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  aria-label={`Turunkan cabang ${number}`}
                  disabled={position === total - 1}
                  onClick={() => onMove(1)}
                >
                  Turun
                </Button>
              </>
            )}
            {total > 1 && !locked ? (
              <IconButton
                variant="outline"
                icon="trash"
                label={`Hapus cabang ${number}`}
                onClick={onRemove}
              />
            ) : null}
          </div>
        </div>
      )}
      {isOnlyCabang ? null : (
        <CategoryTextField
          {...fieldProps}
          field="title"
          value={category.title}
          patchOf={(title) => ({ title, titleEdited: true })}
          required
        />
      )}
      {!hosted && isCloseInThePast(category, today) ? (
        <Feedback tone="warning">
          {isOnlyCabang ? STALE_ONLY_CABANG_CLOSE_MESSAGE : STALE_CATEGORY_CLOSE_MESSAGE}
        </Feedback>
      ) : null}
      <CloseFields {...fieldProps} />
      <AudiencePicker {...fieldProps} />
      <ModeFields {...fieldProps} locked={locked} />
      <FeeFields {...fieldProps} locked={locked} hosted={hosted} />
      {hosted ? null : <PrizeFields {...fieldProps} />}
      <TopicsField {...fieldProps} />
      <DescriptionField {...fieldProps} label={descriptionLabel} />
      {extraFields}
    </Panel>
  );
}
