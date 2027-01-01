"use client";

// The other dates of the whole repost, one row per dated stage.

import { useEffect, useRef, useState } from "react";
import { useWords } from "@/components/language/use-words";
import { Button, Icon, IconButton } from "@/components/ui";
import {
  describedByOf,
  FieldError,
  RepostTextField,
  type RepostFieldErrors,
} from "@/components/reposts/repost-field-controls";
import { newStageKey, type RepostStageValues } from "@/components/reposts/repost-form-values";
import { OWN_CHECK_SENTENCE_ID, OwnCheckMark } from "@/components/reposts/repost-own-check-mark";
import { REPOST_FORM_WORDS } from "@/lib/language/words/repost-form-words";
import { stageFieldKey } from "@/lib/reposts/repost-field-labels";
import { MAX_REPOST_STAGE_TITLE_LENGTH, MAX_REPOST_STAGES } from "@/lib/reposts/repost-limits";

const HEADING_ID = "repost-stages-heading";
const ADD_ID = "repost-stages-add";

function StageRow({
  position,
  stage,
  errors,
  onChange,
  onRemove,
  marksOwnCheckFields,
}: {
  position: number;
  stage: RepostStageValues;
  errors: RepostFieldErrors;
  onChange: (patch: Partial<RepostStageValues>) => void;
  onRemove: () => void;
  marksOwnCheckFields: boolean;
}) {
  const words = useWords(REPOST_FORM_WORDS).stages;
  const number = position + 1;
  const dateMark = marksOwnCheckFields
    ? { label: <OwnCheckMark />, describedById: OWN_CHECK_SENTENCE_ID }
    : undefined;
  return (
    <li className="edit-contact-entry">
      <span className="edit-number-mark" aria-hidden="true">
        {number}
      </span>
      <div className="edit-contact-fields">
        <div className="repost-stage-name">
          <RepostTextField
            errorKey={stageFieldKey(position, "title")}
            errors={errors}
            label={words.nameLabel}
            value={stage.title}
            maxLength={MAX_REPOST_STAGE_TITLE_LENGTH}
            onChange={(title) => onChange({ title })}
            required
          />
        </div>
        <RepostTextField
          errorKey={stageFieldKey(position, "startDate")}
          errors={errors}
          label={words.startLabel}
          value={stage.startDate}
          onChange={(startDate) => onChange({ startDate })}
          type="date"
          required
          mark={dateMark}
        />
        <RepostTextField
          errorKey={stageFieldKey(position, "endDate")}
          errors={errors}
          label={words.endLabel}
          value={stage.endDate}
          onChange={(endDate) => onChange({ endDate })}
          type="date"
          mark={dateMark}
        />
      </div>
      <IconButton
        variant="outline"
        icon="trash"
        className="remove-row-button"
        label={words.removeName(number)}
        onClick={onRemove}
      />
    </li>
  );
}

export function RepostStagesPart({
  stages,
  errors,
  onChange,
  marksOwnCheckFields,
}: {
  stages: RepostStageValues[];
  errors: RepostFieldErrors;
  onChange: (stages: RepostStageValues[]) => void;
  marksOwnCheckFields: boolean;
}) {
  const words = useWords(REPOST_FORM_WORDS).stages;
  const sectionRef = useRef<HTMLElement>(null);
  const [removal, setRemoval] = useState<{ row: number } | null>(null);
  const isFull = stages.length >= MAX_REPOST_STAGES;

  // The bin that was pressed is gone, so focus goes to the bin now in its place, to the one before
  // it, or to the add button once no row is left.
  useEffect(() => {
    if (removal === null) return;
    const section = sectionRef.current;
    if (!section) return;
    const bins = section.querySelectorAll<HTMLButtonElement>(".remove-row-button");
    const addButton = section.querySelector<HTMLButtonElement>(`#${ADD_ID}`);
    const target = bins[Math.min(removal.row, bins.length - 1)] ?? addButton;
    target?.focus();
  }, [removal]);

  // The add that fills the list takes its own button away, so focus goes to the row it made.
  const [fillingAdd, setFillingAdd] = useState<{ row: number } | null>(null);
  useEffect(() => {
    if (fillingAdd === null) return;
    const rows = sectionRef.current?.querySelectorAll(".edit-contact-entry");
    const firstField = rows?.[fillingAdd.row]?.querySelector("input");
    firstField?.focus();
  }, [fillingAdd]);

  const changeRow = (row: number, patch: Partial<RepostStageValues>) => {
    onChange(stages.map((stage, at) => (at === row ? { ...stage, ...patch } : stage)));
  };
  const removeRow = (row: number) => {
    onChange(stages.filter((_, at) => at !== row));
    setRemoval({ row });
  };
  const addRow = () => {
    onChange([...stages, { key: newStageKey(), title: "", startDate: "", endDate: "" }]);
    if (stages.length + 1 >= MAX_REPOST_STAGES) setFillingAdd({ row: stages.length });
  };

  return (
    <section ref={sectionRef} className="content-section stack-md" aria-labelledby={HEADING_ID}>
      <div className="section-heading cabang-card-heading">
        <h2 id={HEADING_ID}>{words.heading}</h2>
        <span className="cabang-card-actions">
          <span className="form-counter">{`${stages.length}/${MAX_REPOST_STAGES}`}</span>
        </span>
      </div>
      <p className="form-help">{words.hint}</p>
      {/* Marked as a whole on a refusal of the list, so its first control takes the focus. */}
      <div
        className="stack-md"
        aria-invalid={errors.stages ? true : undefined}
        aria-describedby={describedByOf("stages", errors)}
      >
        {stages.length === 0 ? null : (
          <ol className="edit-contact-list">
            {stages.map((stage, position) => (
              <StageRow
                key={stage.key}
                position={position}
                stage={stage}
                errors={errors}
                onChange={(patch) => changeRow(position, patch)}
                onRemove={() => removeRow(position)}
                marksOwnCheckFields={marksOwnCheckFields}
              />
            ))}
          </ol>
        )}
        {isFull ? null : (
          <div className="cluster">
            <Button
              id={ADD_ID}
              variant="outline"
              leadingIcon={<Icon name="plus" />}
              onClick={addRow}
            >
              {words.add}
            </Button>
          </div>
        )}
      </div>
      <FieldError errorKey="stages" errors={errors} />
    </section>
  );
}
