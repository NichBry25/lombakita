"use client";

import { createContext, useContext, useEffect, useRef, useState } from "react";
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
  isNamedPrice,
  openEndedPricePositionOf,
  type RepostCategoryValues,
  type RepostFeeWaveValues,
} from "@/components/reposts/repost-form-values";
import { competitionAudienceOptionsIn } from "@/lib/competitions/audiences";
import { BRANCH_EDITOR_WORDS } from "@/lib/language/words/branch-editor-words";
import { COMPETITION_FIELD_WORDS } from "@/lib/language/words/competition-field-words";
import { REPOST_FORM_WORDS } from "@/lib/language/words/repost-form-words";
import {
  categoryFieldKey,
  feeWaveFieldKey,
  type REPOST_CATEGORY_FIELD_LABELS,
} from "@/lib/reposts/repost-field-labels";
import { MAX_FEE_WAVE_NAME_LENGTH } from "@/lib/reposts/repost-limits";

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

/** Set around the price rows of a repost, where each price takes a name. */
export const NamedPriceRows = createContext(false);

// The name of one repost price, over the whole width on a narrow screen.
function PriceNameField({
  position,
  wave,
  value,
  errors,
  onChange,
  locked,
}: Pick<FeeWaveRowProps, "position" | "wave" | "value" | "errors" | "onChange" | "locked">) {
  const waveLabels = useWords(COMPETITION_FIELD_WORDS).feeWave;
  const { priceNamePlaceholder } = useWords(REPOST_FORM_WORDS).branches;
  return (
    <div className="fee-wave-name">
      <RepostTextField
        errorKey={feeWaveFieldKey(position, wave, "name")}
        errors={errors}
        label={`${waveLabels.name} ${wave + 1}`}
        value={value.name ?? ""}
        onChange={(name) => onChange({ name })}
        placeholder={priceNamePlaceholder}
        maxLength={MAX_FEE_WAVE_NAME_LENGTH}
        disabled={locked}
      />
    </div>
  );
}

type FeeWaveRowProps = {
  position: number;
  wave: number;
  takesName: boolean;
  // True for the price that holds until the registration closes, which takes no end date.
  isOpenEnded: boolean;
  value: RepostFeeWaveValues;
  errors: RepostFieldErrors;
  onChange: (patch: Partial<RepostFeeWaveValues>) => void;
  onRemove: () => void;
  locked: boolean;
};

function FeeWaveRow({
  position,
  wave,
  takesName,
  isOpenEnded,
  value,
  errors,
  onChange,
  onRemove,
  locked,
}: FeeWaveRowProps) {
  const words = useWords(BRANCH_EDITOR_WORDS);
  const waveLabels = useWords(COMPETITION_FIELD_WORDS).feeWave;
  // A named price may stand without an end date.
  const needsEndDate = !(takesName && isNamedPrice(value));
  const [isDayFocused, setIsDayFocused] = useState(false);
  // A day typed on a repost keeps its field, so it is sent and refused there. An emptied field stays
  // until the focus leaves it.
  const keepsDayField = takesName && (value.endsOn !== "" || isDayFocused);
  // One compact line: the amount, the end date or the sentence that stands for it, and the bin.
  return (
    <div className={`fee-wave-row fee-wave-fields${takesName ? " fee-wave-named" : ""}`}>
      {takesName ? (
        <PriceNameField
          position={position}
          wave={wave}
          value={value}
          errors={errors}
          onChange={onChange}
          locked={locked}
        />
      ) : null}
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
      {isOpenEnded && !keepsDayField ? (
        <p className="fee-wave-until-close">{words.untilRegistrationCloses}</p>
      ) : (
        <RepostTextField
          errorKey={feeWaveFieldKey(position, wave, "endsOn")}
          errors={errors}
          label={`${waveLabels.endsOn} ${wave + 1}`}
          value={value.endsOn}
          onChange={(endsOn) => onChange({ endsOn })}
          onFocus={() => setIsDayFocused(true)}
          onBlur={() => setIsDayFocused(false)}
          type="date"
          required={!isOpenEnded && needsEndDate}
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

export function FeeWaveList({
  position,
  category,
  errors,
  onChange,
  locked,
  maxFeeWaves,
}: CabangControlProps & { locked: boolean; maxFeeWaves: number }) {
  const words = useWords(BRANCH_EDITOR_WORDS);
  const fieldLabels = useWords(COMPETITION_FIELD_WORDS).branch;
  const wavesKey = keyOf(position, "feeWaves");
  const takesName = useContext(NamedPriceRows);
  const openEndedPosition = takesName
    ? openEndedPricePositionOf(category.feeWaves)
    : category.feeWaves.length - 1;
  const listRef = useRef<HTMLDivElement>(null);
  // The add that fills the list of a repost takes its own button away, so focus goes to the row it
  // made.
  const [fillingAdd, setFillingAdd] = useState<{ row: number } | null>(null);
  useEffect(() => {
    if (fillingAdd === null) return;
    const rows = listRef.current?.querySelectorAll(".fee-wave-row");
    const firstField = rows?.[fillingAdd.row]?.querySelector("input");
    firstField?.focus();
  }, [fillingAdd]);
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
    if (takesName && category.feeWaves.length + 1 >= maxFeeWaves) {
      setFillingAdd({ row: category.feeWaves.length });
    }
  };

  return (
    <div ref={listRef} className="stack-md" aria-invalid={errors[wavesKey] ? true : undefined}>
      <div className="fee-wave-head">
        <FormLabelText id={`${fieldIdOf(wavesKey)}-label`} className="fee-wave-title" required>
          {fieldLabels.feeWaves}
        </FormLabelText>
        {category.feeWaves.length < maxFeeWaves ? (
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
          takesName={takesName}
          isOpenEnded={index === openEndedPosition}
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
