"use client";

import { useEffect, useRef, useState } from "react";
import { useWords } from "@/components/language/use-words";
import {
  FormField,
  FormInputWithLimit,
  FormLabel,
  FormTextareaWithLimit,
  IconButton,
} from "@/components/ui";
import {
  CheckNote,
  describedByOf,
  FieldError,
  fieldIdOf,
  type RepostFieldErrors,
} from "@/components/reposts/repost-field-controls";
import type { RepostPrizeValues } from "@/components/reposts/repost-form-values";
import { COMPETITION_SECTION_WORDS } from "@/lib/language/words/competition-section-words";
import { REPOST_FORM_WORDS } from "@/lib/language/words/repost-form-words";
import { categoryFieldKey, prizeRowFieldKey } from "@/lib/reposts/repost-field-labels";
import { MAX_REPOST_PRIZE_ROWS, MAX_REPOST_PRIZE_TEXT_LENGTH } from "@/lib/reposts/repost-limits";

/** The Hadiah rows of one repost cabang, each a name and a text. */
export function RepostPrizeRows({
  position,
  prizes,
  errors,
  onChange,
  checkNote,
}: {
  position: number;
  prizes: RepostPrizeValues[];
  errors: RepostFieldErrors;
  onChange: (prizes: RepostPrizeValues[]) => void;
  // Shown only while there is no row.
  checkNote?: string;
}) {
  const words = useWords(REPOST_FORM_WORDS).branches;
  const prizeWords = useWords(COMPETITION_SECTION_WORDS).prizes;
  const listRef = useRef<HTMLDivElement>(null);
  const [removal, setRemoval] = useState<{ row: number } | null>(null);
  const prizesKey = categoryFieldKey(position, "prizes");
  const isFull = prizes.length >= MAX_REPOST_PRIZE_ROWS;

  // The bin that was pressed is gone, so focus goes to the bin now in its place, to the one before
  // it, or to the add button once no row is left.
  useEffect(() => {
    if (removal === null) return;
    const list = listRef.current;
    if (!list) return;
    const bins = list.querySelectorAll<HTMLButtonElement>(".remove-row-button");
    const addButton = list.querySelector<HTMLButtonElement>(".list-editor-add button");
    const target = bins[Math.min(removal.row, bins.length - 1)] ?? addButton;
    target?.focus();
  }, [removal]);

  const changeRow = (row: number, patch: Partial<RepostPrizeValues>) => {
    onChange(prizes.map((prize, at) => (at === row ? { ...prize, ...patch } : prize)));
  };
  const removeRow = (row: number) => {
    onChange(prizes.filter((_, at) => at !== row));
    setRemoval({ row });
  };

  return (
    <div className="stack-md" ref={listRef}>
      <div className="list-editor-add">
        <span className="cabang-card-actions">
          <span className="form-counter">{`${prizes.length}/${MAX_REPOST_PRIZE_ROWS}`}</span>
          <IconButton
            variant="outline"
            icon="plus"
            label={prizeWords.addName}
            tooltip={isFull ? words.prizeLimit(MAX_REPOST_PRIZE_ROWS) : undefined}
            disabled={isFull}
            onClick={() => onChange([...prizes, { title: "", description: "" }])}
          />
        </span>
      </div>
      {prizes.map((prize, row) => {
        const titleKey = prizeRowFieldKey(position, row, "title");
        const descriptionKey = prizeRowFieldKey(position, row, "description");
        return (
          <div key={row} className="edit-prize-entry">
            <span className="edit-number-mark" aria-hidden="true">
              {row + 1}
            </span>
            <div className="edit-prize-fields">
              <FormField>
                <FormLabel htmlFor={fieldIdOf(titleKey)} required>
                  {words.prizeName(row + 1)}
                </FormLabel>
                <FormInputWithLimit
                  id={fieldIdOf(titleKey)}
                  value={prize.title}
                  maxLength={MAX_REPOST_PRIZE_TEXT_LENGTH}
                  onChange={(event) => changeRow(row, { title: event.target.value })}
                  aria-invalid={errors[titleKey] ? true : undefined}
                  aria-describedby={describedByOf(titleKey, errors)}
                />
                <FieldError errorKey={titleKey} errors={errors} />
              </FormField>
              <div className="form-field edit-prize-description">
                <FormLabel htmlFor={fieldIdOf(descriptionKey)} required>
                  {words.prizeText(row + 1)}
                </FormLabel>
                <FormTextareaWithLimit
                  id={fieldIdOf(descriptionKey)}
                  rows={2}
                  value={prize.description}
                  maxLength={MAX_REPOST_PRIZE_TEXT_LENGTH}
                  error={errors[descriptionKey]}
                  onChange={(event) => changeRow(row, { description: event.target.value })}
                />
              </div>
            </div>
            <IconButton
              variant="outline"
              icon="trash"
              className="remove-row-button"
              label={prizeWords.deleteName(row + 1)}
              onClick={() => removeRow(row)}
            />
          </div>
        );
      })}
      <FieldError errorKey={prizesKey} errors={errors} />
      <CheckNote errorKey={prizesKey} note={prizes.length === 0 ? checkNote : undefined} />
    </div>
  );
}
