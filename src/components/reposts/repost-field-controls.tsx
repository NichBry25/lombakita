"use client";

import type { KeyboardEvent, ReactNode } from "react";
import { useWords } from "@/components/language/use-words";
import {
  FormError,
  FormField,
  FormInput,
  FormLabel,
  FormLabelText,
  InfoHint,
  SelectField,
} from "@/components/ui";
import { BRANCH_EDITOR_WORDS } from "@/lib/language/words/branch-editor-words";

// Server and client refusals, keyed by the request key of the field they name, for example
// "title" or "categories.2.registrationEnd".
export type RepostFieldErrors = Partial<Record<string, string>>;

export const fieldIdOf = (key: string): string => `repost-${key.replaceAll(".", "-")}`;

const errorIdOf = (key: string): string => `${fieldIdOf(key)}-error`;

export const describedByOf = (key: string, errors: RepostFieldErrors): string | undefined =>
  errors[key] ? errorIdOf(key) : undefined;

export const helpIdOf = (key: string): string => `${fieldIdOf(key)}-help`;

export const checkNoteIdOf = (key: string): string => `${fieldIdOf(key)}-check`;

export const joinIds = (...ids: Array<string | undefined>): string | undefined =>
  ids.filter(Boolean).join(" ") || undefined;

export function FieldError({ errorKey, errors }: { errorKey: string; errors: RepostFieldErrors }) {
  const message = errors[errorKey];
  if (!message) return null;
  return <FormError id={errorIdOf(errorKey)}>{message}</FormError>;
}

type RepostTextFieldProps = {
  errorKey: string;
  errors: RepostFieldErrors;
  label: string;
  value: string;
  onChange: (value: string) => void;
  required?: boolean;
  type?: "text" | "url" | "date" | "time" | "number";
  help?: string;
  checkNote?: string;
  inputMode?: "numeric" | "url";
  disabled?: boolean;
  readOnly?: boolean;
  onKeyDown?: (event: KeyboardEvent<HTMLInputElement>) => void;
  onFocus?: () => void;
  onBlur?: () => void;
  placeholder?: string;
  maxLength?: number;
  inputData?: Record<`data-${string}`, string>;
  // A mark after the label, and the id of the sentence that says what the mark means.
  mark?: { label: ReactNode; describedById: string };
};

/** The note under a field a reading left empty, in the attention colour of the Perlu dicek badge. */
export function CheckNote({ errorKey, note }: { errorKey: string; note: string | undefined }) {
  if (!note) return null;
  return (
    <p className="form-help" data-tone="attention" id={checkNoteIdOf(errorKey)}>
      {note}
    </p>
  );
}

export function RepostTextField({
  errorKey,
  errors,
  label,
  value,
  onChange,
  required = false,
  type = "text",
  help,
  checkNote,
  inputMode,
  disabled,
  readOnly,
  onKeyDown,
  onFocus,
  onBlur,
  placeholder,
  maxLength,
  inputData,
  mark,
}: RepostTextFieldProps) {
  return (
    <FormField>
      <span className="form-label-row">
        <FormLabel htmlFor={fieldIdOf(errorKey)} required={required} optional={!required}>
          {label}
        </FormLabel>
        {help ? <InfoHint id={helpIdOf(errorKey)} text={help} /> : null}
        {mark?.label}
      </span>
      <FormInput
        id={fieldIdOf(errorKey)}
        type={type}
        inputMode={inputMode}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={onKeyDown}
        onFocus={onFocus}
        onBlur={onBlur}
        placeholder={placeholder}
        maxLength={maxLength}
        disabled={disabled}
        readOnly={readOnly}
        aria-invalid={errors[errorKey] ? true : undefined}
        aria-describedby={joinIds(
          help ? helpIdOf(errorKey) : undefined,
          mark?.describedById,
          checkNote ? checkNoteIdOf(errorKey) : undefined,
          describedByOf(errorKey, errors),
        )}
        {...inputData}
      />
      <CheckNote errorKey={errorKey} note={checkNote} />
      <FieldError errorKey={errorKey} errors={errors} />
    </FormField>
  );
}

type RepostChoiceFieldProps = {
  errorKey: string;
  errors: RepostFieldErrors;
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: ReadonlyArray<{ value: string; label: string }>;
  required?: boolean;
  disabled?: boolean;
  checkNote?: string;
};

export function RepostChoiceField({
  errorKey,
  errors,
  label,
  value,
  onChange,
  options,
  required = false,
  disabled,
  checkNote,
}: RepostChoiceFieldProps) {
  const { choosePlaceholder } = useWords(BRANCH_EDITOR_WORDS);
  return (
    <FormField>
      <FormLabelText id={`${fieldIdOf(errorKey)}-label`} required={required} optional={!required}>
        {label}
      </FormLabelText>
      <SelectField
        id={fieldIdOf(errorKey)}
        label={label}
        required={required}
        optional={!required}
        placeholder={choosePlaceholder}
        options={[...options]}
        value={value}
        onChange={onChange}
        disabled={disabled}
        aria-invalid={errors[errorKey] ? true : undefined}
        aria-describedby={joinIds(
          checkNote ? checkNoteIdOf(errorKey) : undefined,
          describedByOf(errorKey, errors),
        )}
      />
      <CheckNote errorKey={errorKey} note={checkNote} />
      <FieldError errorKey={errorKey} errors={errors} />
    </FormField>
  );
}
