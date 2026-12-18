"use client";

import type { KeyboardEvent } from "react";
import {
  FormError,
  FormField,
  FormInput,
  FormLabel,
  FormLabelText,
  InfoHint,
  SelectField,
} from "@/components/ui";

// Server and client refusals, keyed by the request key of the field they name, for example
// "title" or "categories.2.registrationEnd".
export type RepostFieldErrors = Partial<Record<string, string>>;

export const fieldIdOf = (key: string): string => `repost-${key.replaceAll(".", "-")}`;

const errorIdOf = (key: string): string => `${fieldIdOf(key)}-error`;

export const describedByOf = (key: string, errors: RepostFieldErrors): string | undefined =>
  errors[key] ? errorIdOf(key) : undefined;

export const helpIdOf = (key: string): string => `${fieldIdOf(key)}-help`;

const joinIds = (...ids: Array<string | undefined>): string | undefined =>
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
  inputMode?: "numeric" | "url";
  disabled?: boolean;
  onKeyDown?: (event: KeyboardEvent<HTMLInputElement>) => void;
  inputData?: Record<`data-${string}`, string>;
};

export function RepostTextField({
  errorKey,
  errors,
  label,
  value,
  onChange,
  required = false,
  type = "text",
  help,
  inputMode,
  disabled,
  onKeyDown,
  inputData,
}: RepostTextFieldProps) {
  return (
    <FormField>
      <span className="form-label-row">
        <FormLabel htmlFor={fieldIdOf(errorKey)} required={required} optional={!required}>
          {label}
        </FormLabel>
        {help ? <InfoHint id={helpIdOf(errorKey)} text={help} /> : null}
      </span>
      <FormInput
        id={fieldIdOf(errorKey)}
        type={type}
        inputMode={inputMode}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={onKeyDown}
        disabled={disabled}
        aria-invalid={errors[errorKey] ? true : undefined}
        aria-describedby={joinIds(
          help ? helpIdOf(errorKey) : undefined,
          describedByOf(errorKey, errors),
        )}
        {...inputData}
      />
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
}: RepostChoiceFieldProps) {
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
        placeholder="Pilih"
        options={[...options]}
        value={value}
        onChange={onChange}
        disabled={disabled}
        aria-invalid={errors[errorKey] ? true : undefined}
        aria-describedby={describedByOf(errorKey, errors)}
      />
      <FieldError errorKey={errorKey} errors={errors} />
    </FormField>
  );
}
