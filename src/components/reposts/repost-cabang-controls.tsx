"use client";

import { FormField, FormLabelText, IconButton, TagChoiceChip } from "@/components/ui";
import {
  FieldError,
  RepostTextField,
  describedByOf,
  fieldIdOf,
  type RepostFieldErrors,
} from "@/components/reposts/repost-field-controls";
import {
  emptyFeeWave,
  type RepostCategoryValues,
  type RepostFeeWaveValues,
} from "@/components/reposts/repost-form-values";
import { COMPETITION_AUDIENCE_OPTIONS } from "@/lib/competitions/audiences";
import {
  categoryFieldKey,
  feeWaveFieldKey,
  REPOST_CATEGORY_FIELD_LABELS,
  REPOST_FEE_WAVE_FIELD_LABELS,
} from "@/lib/reposts/repost-field-labels";
import { MAX_REPOST_FEE_WAVES } from "@/lib/reposts/repost-limits";

// The controls of one cabang that a repost and a hosted competition both use.

type CabangControlProps = {
  position: number;
  category: RepostCategoryValues;
  errors: RepostFieldErrors;
  onChange: (patch: Partial<RepostCategoryValues>) => void;
};

type CategoryField = keyof typeof REPOST_CATEGORY_FIELD_LABELS;

const keyOf = (position: number, field: CategoryField): string => categoryFieldKey(position, field);

export const NOT_STATED_CHOICE_LABEL = "Tidak disebut";

// A repost cabang may say that its post names no audience. The hosted editor passes none.
type NotStatedChoice = { checked: boolean; onChange: (checked: boolean) => void };

export function AudiencePicker({
  position,
  category,
  errors,
  onChange,
  notStated,
}: CabangControlProps & { notStated?: NotStatedChoice }) {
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
        aria-invalid={errors[errorKey] ? true : undefined}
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
        {notStated ? (
          <TagChoiceChip
            checked={notStated.checked}
            onChange={(event) => notStated.onChange(event.target.checked)}
          >
            {NOT_STATED_CHOICE_LABEL}
          </TagChoiceChip>
        ) : null}
      </div>
      <FieldError errorKey={errorKey} errors={errors} />
    </FormField>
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
  // One compact line: the amount, the end date (the last price holds until registration closes),
  // and the bin beside them.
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
      {isLast ? (
        <p className="fee-wave-until-close">sampai pendaftaran ditutup</p>
      ) : (
        <RepostTextField
          errorKey={feeWaveFieldKey(position, wave, "endsOn")}
          errors={errors}
          label={`${REPOST_FEE_WAVE_FIELD_LABELS.endsOn} ${wave + 1}`}
          value={value.endsOn}
          onChange={(endsOn) => onChange({ endsOn })}
          type="date"
          required
          disabled={locked}
        />
      )}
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

export function FeeWaveList({
  position,
  category,
  errors,
  onChange,
  locked,
}: CabangControlProps & { locked: boolean }) {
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
    <div className="stack-md" aria-invalid={errors[wavesKey] ? true : undefined}>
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
