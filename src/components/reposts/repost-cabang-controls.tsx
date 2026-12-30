"use client";

import { useLanguage } from "@/components/language/language-context";
import { useWords } from "@/components/language/use-words";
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
import { competitionAudienceOptionsIn } from "@/lib/competitions/audiences";
import { BRANCH_EDITOR_WORDS } from "@/lib/language/words/branch-editor-words";
import { COMPETITION_FIELD_WORDS } from "@/lib/language/words/competition-field-words";
import {
  categoryFieldKey,
  feeWaveFieldKey,
  type REPOST_CATEGORY_FIELD_LABELS,
} from "@/lib/reposts/repost-field-labels";
import { MAX_HOSTED_FEE_WAVES, MAX_REPOST_FEE_WAVES } from "@/lib/reposts/repost-limits";

// The controls of one cabang that a repost and a hosted competition both use.

type CabangControlProps = {
  position: number;
  category: RepostCategoryValues;
  errors: RepostFieldErrors;
  onChange: (patch: Partial<RepostCategoryValues>) => void;
};

type CategoryField = keyof typeof REPOST_CATEGORY_FIELD_LABELS;

const keyOf = (position: number, field: CategoryField): string => categoryFieldKey(position, field);

// A repost cabang may say that its post names no audience. The hosted editor passes none.
type NotStatedChoice = { checked: boolean; onChange: (checked: boolean) => void };

export function AudiencePicker({
  position,
  category,
  errors,
  onChange,
  notStated,
}: CabangControlProps & { notStated?: NotStatedChoice }) {
  const language = useLanguage();
  const words = useWords(BRANCH_EDITOR_WORDS);
  const fieldLabels = useWords(COMPETITION_FIELD_WORDS).branch;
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
        {fieldLabels.audience}
      </FormLabelText>
      <div
        className="tag-choice-list"
        role="group"
        aria-labelledby={`${fieldIdOf(errorKey)}-label`}
        aria-describedby={describedByOf(errorKey, errors)}
        aria-invalid={errors[errorKey] ? true : undefined}
      >
        {competitionAudienceOptionsIn(language).map((option) => (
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
            {words.notStatedChoice}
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
  const words = useWords(BRANCH_EDITOR_WORDS);
  const waveLabels = useWords(COMPETITION_FIELD_WORDS).feeWave;
  // One compact line: the amount, the end date (the last price holds until registration closes),
  // and the bin beside them.
  return (
    <div className="fee-wave-row fee-wave-fields">
      <RepostTextField
        errorKey={feeWaveFieldKey(position, wave, "amount")}
        errors={errors}
        label={`${waveLabels.amount} ${wave + 1}`}
        value={value.amount}
        onChange={(amount) => onChange({ amount })}
        type="number"
        inputMode="numeric"
        required
        disabled={locked}
        inputData={{ "data-fee-wave-amount": "" }}
      />
      {isLast ? (
        <p className="fee-wave-until-close">{words.untilRegistrationCloses}</p>
      ) : (
        <RepostTextField
          errorKey={feeWaveFieldKey(position, wave, "endsOn")}
          errors={errors}
          label={`${waveLabels.endsOn} ${wave + 1}`}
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
        label={words.deleteFeePeriodName(wave + 1)}
        disabled={locked}
        onClick={onRemove}
      />
    </div>
  );
}

// Only a repost cabang holds the Audiens flag, and a repost takes more prices than a hosted cabang.
const maxFeeWavesOf = (category: RepostCategoryValues): number =>
  "audienceNotStated" in category ? MAX_REPOST_FEE_WAVES : MAX_HOSTED_FEE_WAVES;

export function FeeWaveList({
  position,
  category,
  errors,
  onChange,
  locked,
}: CabangControlProps & { locked: boolean }) {
  const words = useWords(BRANCH_EDITOR_WORDS);
  const fieldLabels = useWords(COMPETITION_FIELD_WORDS).branch;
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
        <FormLabelText id={`${fieldIdOf(wavesKey)}-label`} className="fee-wave-title" required>
          {fieldLabels.feeWaves}
        </FormLabelText>
        {category.feeWaves.length < maxFeeWavesOf(category) ? (
          <IconButton
            variant="outline"
            icon="plus"
            label={words.addFeePeriodName}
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
