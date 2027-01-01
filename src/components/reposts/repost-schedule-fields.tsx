"use client";

import { useLanguage } from "@/components/language/language-context";
import { useWords } from "@/components/language/use-words";
import { Button, FormInput, InfoHint } from "@/components/ui";
import { closeAndSubmissionLinesOf } from "@/components/institution/competition-cabang-section";
import {
  CheckNote,
  checkNoteIdOf,
  describedByOf,
  FieldError,
  fieldIdOf,
  joinIds,
  type RepostFieldErrors,
} from "@/components/reposts/repost-field-controls";
import type { RepostCabangValues } from "@/components/reposts/repost-form-values";
import { OWN_CHECK_SENTENCE_ID, OwnCheckMark } from "@/components/reposts/repost-own-check-mark";
import { longDateOf, type RepostCheckNotes } from "@/components/reposts/repost-reading-check-rows";
import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { BRANCH_EDITOR_WORDS } from "@/lib/language/words/branch-editor-words";
import { COMPETITION_FIELD_WORDS } from "@/lib/language/words/competition-field-words";
import { REPOST_FORM_WORDS } from "@/lib/language/words/repost-form-words";
import { UI_WORDS } from "@/lib/language/words/ui-words";
import { categoryFieldKey } from "@/lib/reposts/repost-field-labels";

type ScheduleField =
  | "registrationStartDate"
  | "registrationEnd"
  | "submissionDeadline"
  | "resultAnnouncementDate";

type DayField = Exclude<ScheduleField, "registrationEnd" | "submissionDeadline">;

type ScheduleLine = {
  field: ScheduleField;
  label: string;
  required: boolean;
  date: string;
  // Null for a date that is stated without a time.
  time: { name: string; value: string } | null;
  patchOf: (date: string, time: string) => Partial<RepostCabangValues>;
};

const scheduleLinesOf = (category: RepostCabangValues, language: AppLanguage): ScheduleLine[] => {
  const fieldLabels = wordsIn(COMPETITION_FIELD_WORDS, language).branch;
  const dayLineOf = (field: DayField): ScheduleLine => ({
    field,
    label: fieldLabels[field],
    required: false,
    date: category[field],
    time: null,
    patchOf: (date) => ({ [field]: date }),
  });
  const timedLines = closeAndSubmissionLinesOf(category, language).map((line) => ({
    field: line.field as ScheduleField,
    label: line.label,
    required: line.required,
    date: line.date,
    time: { name: line.timeLabel, value: line.time },
    patchOf: line.patchOf,
  }));
  return [dayLineOf("registrationStartDate"), ...timedLines, dayLineOf("resultAnnouncementDate")];
};

// The event dates a cabang holds. No field types them, so they are only shown and deleted.
function EventDatesLine({
  category,
  position,
  errors,
  onChange,
  isMarked,
}: {
  category: RepostCabangValues;
  position: number;
  errors: RepostFieldErrors;
  onChange: (patch: Partial<RepostCabangValues>) => void;
  isMarked: boolean;
}) {
  const language = useLanguage();
  const words = useWords(REPOST_FORM_WORDS).branches;
  const { eventStartDate, eventEndDate } = category;
  if (eventStartDate === "" && eventEndDate === "") return null;
  const [firstDay, lastDay] = [eventStartDate, eventEndDate]
    .filter((date) => date !== "")
    .map((date) => longDateOf(date, language));
  const shownLastDay = eventStartDate === eventEndDate ? null : (lastDay ?? null);
  // The button goes with the line, so the focus moves to the date field after it first.
  const deleteEventDates = () => {
    const resultKey = categoryFieldKey(position, "resultAnnouncementDate");
    document.getElementById(fieldIdOf(resultKey))?.focus();
    onChange({ eventStartDate: "", eventEndDate: "" });
  };

  return (
    <div>
      <div className="repost-event-dates">
        <p>{words.eventDates(firstDay!, shownLastDay)}</p>
        {isMarked ? <OwnCheckMark /> : null}
        <Button
          variant="outline"
          tone="danger"
          aria-label={words.deleteEventDatesName}
          aria-describedby={isMarked ? OWN_CHECK_SENTENCE_ID : undefined}
          onClick={deleteEventDates}
        >
          {words.deleteEventDates}
        </Button>
      </div>
      <FieldError errorKey={categoryFieldKey(position, "eventStartDate")} errors={errors} />
      <FieldError errorKey={categoryFieldKey(position, "eventEndDate")} errors={errors} />
    </div>
  );
}

/** The label of one date, with the mark beside it when a person must compare the date. */
function ScheduleDateLabel({
  line,
  dateId,
  isMarked,
}: {
  line: ScheduleLine;
  dateId: string;
  isMarked: boolean;
}) {
  const fieldMarker = useWords(UI_WORDS).fieldMarker;
  const label = (
    <label className={isMarked ? undefined : "cabang-schedule-label"} htmlFor={dateId}>
      {line.label}
      {line.required ? (
        <>
          <span className="form-label-marker" aria-hidden="true">
            {" *"}
          </span>
          <span className="sr-only">{fieldMarker.required}</span>
        </>
      ) : null}
    </label>
  );
  if (!isMarked) return label;
  return (
    <span className="cabang-schedule-label repost-own-check-label">
      {label}
      <OwnCheckMark />
    </span>
  );
}

/** The dates of one repost cabang, under the Tanggal and Jam header of the cabang editor. */
export function RepostScheduleFields({
  category,
  position,
  errors,
  onChange,
  notes,
  marksOwnCheckFields,
}: {
  category: RepostCabangValues;
  position: number;
  errors: RepostFieldErrors;
  onChange: (patch: Partial<RepostCabangValues>) => void;
  // A note under a date, shown only while that date is empty.
  notes: RepostCheckNotes[string];
  // Marks each date, except one that shows a note.
  marksOwnCheckFields: boolean;
}) {
  const language = useLanguage();
  const words = useWords(BRANCH_EDITOR_WORDS);

  return (
    <div className="cabang-schedule">
      <div className="cabang-schedule-head">
        <span />
        <span aria-hidden="true">{words.dateColumn}</span>
        <span className="cabang-schedule-time-head">
          <span aria-hidden="true">{words.timeColumn}</span>
          <InfoHint text={words.timeHint} />
        </span>
      </div>
      {scheduleLinesOf(category, language).map((line) => {
        const dateKey = categoryFieldKey(position, line.field);
        const timeKey = `${dateKey}-time`;
        const note = line.date === "" ? notes[line.field] : undefined;
        const time = line.time;
        const isMarked = marksOwnCheckFields && !note;
        return (
          <div key={line.field} className="cabang-schedule-line">
            <ScheduleDateLabel line={line} dateId={fieldIdOf(dateKey)} isMarked={isMarked} />
            <FormInput
              id={fieldIdOf(dateKey)}
              type="date"
              value={line.date}
              onChange={(event) => onChange(line.patchOf(event.target.value, time?.value ?? ""))}
              aria-invalid={errors[dateKey] ? true : undefined}
              aria-describedby={joinIds(
                isMarked ? OWN_CHECK_SENTENCE_ID : undefined,
                describedByOf(dateKey, errors),
                note ? checkNoteIdOf(dateKey) : undefined,
              )}
            />
            {time ? (
              <FormInput
                id={fieldIdOf(timeKey)}
                type="time"
                aria-label={time.name}
                value={time.value}
                onChange={(event) => onChange(line.patchOf(line.date, event.target.value))}
                aria-invalid={errors[timeKey] ? true : undefined}
                aria-describedby={describedByOf(timeKey, errors)}
              />
            ) : null}
            <div className="cabang-schedule-errors">
              <FieldError errorKey={dateKey} errors={errors} />
              <FieldError errorKey={timeKey} errors={errors} />
              <CheckNote errorKey={dateKey} note={note} />
            </div>
          </div>
        );
      })}
      <EventDatesLine
        category={category}
        position={position}
        errors={errors}
        onChange={onChange}
        isMarked={marksOwnCheckFields}
      />
    </div>
  );
}
