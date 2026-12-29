"use client";

import { useCallback, useId, useRef, useState } from "react";
import type {
  ChangeEvent,
  ComponentProps,
  CSSProperties,
  FocusEvent,
  InputEvent,
  InputHTMLAttributes,
  KeyboardEvent,
  LabelHTMLAttributes,
  ReactNode,
  Ref,
  SelectHTMLAttributes,
  TextareaHTMLAttributes,
} from "react";
import { useWords } from "@/components/language/use-words";
import { UI_WORDS } from "@/lib/language/words/ui-words";
import { IconButton } from "./button";
import { joinClassNames } from "./class-names";
import { Icon } from "./icon";

export function FormField({ children }: { children: ReactNode }) {
  return <div className="form-field">{children}</div>;
}

type FieldMarkerProps = {
  required: boolean;
  optional: boolean;
};

// A screen reader hears the same marker words SelectField announces, and the asterisk of a
// required field is only for the eye.
function FieldMarker({ required, optional }: FieldMarkerProps) {
  const words = useWords(UI_WORDS).fieldMarker;

  if (required) {
    return (
      <>
        <span className="form-label-marker" aria-hidden="true">
          {" *"}
        </span>
        <span className="sr-only">{words.required}</span>
      </>
    );
  }
  if (optional) {
    return <span className="form-label-optional">{words.optional}</span>;
  }
  return null;
}

type FormLabelProps = LabelHTMLAttributes<HTMLLabelElement> & {
  required?: boolean;
  optional?: boolean;
};

export function FormLabel({
  required = false,
  optional = false,
  className,
  children,
  ...labelProps
}: FormLabelProps) {
  return (
    <label {...labelProps} className={joinClassNames("form-label", className)}>
      {children}
      <FieldMarker required={required} optional={optional} />
    </label>
  );
}

type FormLabelTextProps = {
  as?: "span" | "p" | "legend";
  id?: string;
  required?: boolean;
  optional?: boolean;
  className?: string;
  children: ReactNode;
};

// The label of a field whose control sits inside a wrapping <label>, or of a group of controls,
// where a second <label> element would be invalid.
export function FormLabelText({
  as: Element = "span",
  required = false,
  optional = false,
  className,
  children,
  id,
}: FormLabelTextProps) {
  return (
    <Element id={id} className={joinClassNames("form-label", className)}>
      {children}
      <FieldMarker required={required} optional={optional} />
    </Element>
  );
}

type ClearableInputType = "date" | "time" | "datetime-local";

function isClearableInputType(type: string | undefined): type is ClearableInputType {
  return type === "date" || type === "time" || type === "datetime-local";
}

// The native setter, not `input.value =`, so React's value tracker sees the change and calls the
// caller's onChange with an empty value.
function emptyInputAndNotifyReact(input: HTMLInputElement) {
  const nativeValueSetter = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    "value",
  )?.set;
  nativeValueSetter?.call(input, "");
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

// A partly typed date has an empty value but still shows text, so the validity state is read too.
type TypedContent = { isFilled: boolean; hasBadInput: boolean };

const NO_TYPED_CONTENT: TypedContent = { isFilled: false, hasBadInput: false };

function readTypedContent(input: HTMLInputElement): TypedContent {
  return { isFilled: input.value !== "", hasBadInput: input.validity.badInput };
}

// Returning the previous object keeps a re-read of unchanged content from rendering again.
function keepIfUnchanged(next: TypedContent) {
  return (previous: TypedContent) =>
    previous.isFilled === next.isFilled && previous.hasBadInput === next.hasBadInput
      ? previous
      : next;
}

function assignRef(ref: Ref<HTMLInputElement> | undefined, input: HTMLInputElement | null) {
  if (typeof ref === "function") {
    ref(input);
  } else if (ref) {
    ref.current = input;
  }
}

type ClearableTemporalInputProps = ComponentProps<"input"> & { type: ClearableInputType };

// A browser date or time field cannot always be blanked from the keyboard, and a partly cleared
// one looks filled while its value is empty, so the field carries its own clear button.
function ClearableTemporalInput({
  type,
  className,
  value,
  ref: callerRef,
  onInput,
  onChange,
  onKeyUp,
  onBlur,
  ...inputProps
}: ClearableTemporalInputProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [typedContent, setTypedContent] = useState<TypedContent>(NO_TYPED_CONTENT);
  const clearButtonNames = useWords(UI_WORDS).clearButtonNames;

  const rememberTypedContent = useCallback((input: HTMLInputElement) => {
    setTypedContent(keepIfUnchanged(readTypedContent(input)));
  }, []);

  // The caller's ref gets the input too, because this component's own ref would replace it.
  const attachInput = useCallback(
    (input: HTMLInputElement | null) => {
      inputRef.current = input;
      assignRef(callerRef, input);
      if (input) rememberTypedContent(input);
    },
    [callerRef, rememberTypedContent],
  );

  function handleInput(event: InputEvent<HTMLInputElement>) {
    rememberTypedContent(event.currentTarget);
    onInput?.(event);
  }

  function handleChange(event: ChangeEvent<HTMLInputElement>) {
    rememberTypedContent(event.currentTarget);
    onChange?.(event);
  }

  // Typing one segment into an empty date field fires no input or change event while the value
  // stays empty, so the key and the leaving of the field are read as well.
  function handleKeyUp(event: KeyboardEvent<HTMLInputElement>) {
    rememberTypedContent(event.currentTarget);
    onKeyUp?.(event);
  }

  function handleBlur(event: FocusEvent<HTMLInputElement>) {
    rememberTypedContent(event.currentTarget);
    onBlur?.(event);
  }

  const isControlled = value !== undefined;
  const isFilled = isControlled ? value !== "" : typedContent.isFilled;
  const showsAnything = isFilled || typedContent.hasBadInput;

  function clearInput() {
    const input = inputRef.current;
    if (!input) return;
    emptyInputAndNotifyReact(input);
    input.focus();
  }

  return (
    <span className="form-input-clear-wrap" data-clear-shown={showsAnything ? "true" : undefined}>
      <input
        {...inputProps}
        ref={attachInput}
        type={type}
        value={value}
        onInput={handleInput}
        onChange={handleChange}
        onKeyUp={handleKeyUp}
        onBlur={handleBlur}
        className={joinClassNames("form-input", "form-input-clear-input", className)}
      />
      {showsAnything ? (
        <IconButton
          variant="plain"
          icon="close"
          label={clearButtonNames[type]}
          className="form-input-clear"
          onClick={clearInput}
        />
      ) : null}
    </span>
  );
}

// A locked value is read-only: it is selectable, copyable and submitted, and the lock says so.
export function FormInput({ className, readOnly, ...inputProps }: ComponentProps<"input">) {
  const { type, disabled } = inputProps;
  if (isClearableInputType(type) && !readOnly && !disabled) {
    return <ClearableTemporalInput {...inputProps} type={type} className={className} />;
  }
  const input = (
    <input
      {...inputProps}
      readOnly={readOnly}
      className={joinClassNames("form-input", readOnly && "form-input-readonly", className)}
    />
  );
  if (!readOnly) {
    return input;
  }
  return (
    <span className="form-input-lock-wrap">
      {input}
      <Icon name="lock" className="form-input-lock" />
    </span>
  );
}

type PasswordFieldProps = Omit<ComponentProps<"input">, "type">;

// Showing the password only changes the input type, so the typed value is never cleared and the
// toggle never submits the form.
export function PasswordField({ className, ...inputProps }: PasswordFieldProps) {
  const [isShown, setIsShown] = useState(false);
  const words = useWords(UI_WORDS).passwordField;
  const toggleLabel = isShown ? words.hideButtonName : words.showButtonName;

  return (
    <div className="form-password-wrap">
      <FormInput
        {...inputProps}
        type={isShown ? "text" : "password"}
        className={joinClassNames("form-password-input", className)}
      />
      <IconButton
        variant="plain"
        icon={isShown ? "eye-off" : "eye"}
        label={toggleLabel}
        className="form-password-toggle"
        onClick={() => setIsShown((shown) => !shown)}
      />
    </div>
  );
}

export function FormTextarea({
  className,
  readOnly,
  ...textareaProps
}: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return (
    <textarea
      {...textareaProps}
      readOnly={readOnly}
      className={joinClassNames("form-textarea", readOnly && "form-input-readonly", className)}
    />
  );
}

// The counter announces to a screen reader only when the length crosses 80, 90 and 100 percent of
// the limit, never on every key. The text is fixed per threshold so it does not change between them.
const ANNOUNCE_AT_FRACTIONS = [0.9, 0.8];

type CharacterLimitWords = (typeof UI_WORDS)["id"]["characterLimit"];

function limitAnnouncementFor(
  length: number,
  maxLength: number,
  words: CharacterLimitWords,
): string {
  if (length >= maxLength) return words.reached(maxLength);
  for (const fraction of ANNOUNCE_AT_FRACTIONS) {
    const threshold = Math.ceil(maxLength * fraction);
    if (length >= threshold) return words.charactersLeft(maxLength - threshold);
  }
  return "";
}

type FormInputWithLimitProps = Omit<ComponentProps<"input">, "maxLength" | "value"> & {
  value: string;
  maxLength: number;
};

/**
 * A one-line field with a character limit: the "{n}/{max}" counter sits inside the field at its
 * right end, in muted text.
 */
export function FormInputWithLimit({
  value,
  maxLength,
  className,
  "aria-describedby": describedBy,
  ...inputProps
}: FormInputWithLimitProps) {
  const counterId = useId();
  const words = useWords(UI_WORDS).characterLimit;
  const atLimit = value.length >= maxLength;
  const describedByIds = [describedBy, counterId].filter(Boolean).join(" ");
  return (
    <span className="form-input-counter-wrap">
      <input
        {...inputProps}
        value={value}
        maxLength={maxLength}
        className={joinClassNames("form-input", className)}
        aria-describedby={describedByIds}
      />
      <span id={counterId} className="form-counter" data-at-limit={atLimit ? "true" : undefined}>
        {`${value.length}/${maxLength}`}
      </span>
      <span className="sr-only" aria-live="polite" aria-atomic="true">
        {limitAnnouncementFor(value.length, maxLength, words)}
      </span>
    </span>
  );
}

type FormInputWithUnitProps = ComponentProps<"input"> & { unit: string };

/** A number field whose unit sits inside it at the right, so the label stays short. */
export function FormInputWithUnit({ unit, className, ...inputProps }: FormInputWithUnitProps) {
  return (
    <span className="form-input-unit-wrap">
      <input {...inputProps} className={joinClassNames("form-input", className)} />
      <span className="form-input-unit" aria-hidden="true">
        {unit}
      </span>
    </span>
  );
}

type FormTextareaWithLimitProps = Omit<
  TextareaHTMLAttributes<HTMLTextAreaElement>,
  "maxLength" | "value"
> & {
  value: string;
  maxLength: number;
  // The field error, shown at the left of the message row and linked to the field.
  error?: string;
};

/**
 * A text area with a character limit: a "{n} / {max}" counter at the right of the message row.
 * At the limit the counter and a message turn to the error colour, with no change to the field's
 * ring, because reaching the limit is not an error. Render it inside a FormField.
 */
export function FormTextareaWithLimit({
  value,
  maxLength,
  error,
  className,
  "aria-describedby": describedBy,
  ...textareaProps
}: FormTextareaWithLimitProps) {
  const counterId = useId();
  const errorId = useId();
  const words = useWords(UI_WORDS).characterLimit;
  const atLimit = value.length >= maxLength;
  const describedByIds = [describedBy, error ? errorId : undefined, counterId]
    .filter(Boolean)
    .join(" ");

  return (
    <>
      <FormTextarea
        {...textareaProps}
        value={value}
        maxLength={maxLength}
        className={className}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedByIds}
      />
      <div className="form-message-row">
        {error ? (
          <FormError id={errorId}>{error}</FormError>
        ) : atLimit ? (
          <p className="form-limit-message">{words.reached(maxLength)}</p>
        ) : (
          <span />
        )}
        <span id={counterId} className="form-counter" data-at-limit={atLimit ? "true" : undefined}>
          {`${value.length} / ${maxLength}`}
        </span>
      </div>
      <span className="sr-only" aria-live="polite" aria-atomic="true">
        {limitAnnouncementFor(value.length, maxLength, words)}
      </span>
    </>
  );
}

type SliderProps = {
  label: string;
  min: number;
  max: number;
  step: number;
  value: number;
  onChange: (value: number) => void;
};

// A native range input, so arrow keys and touch drag are the browser's own. The filled part of
// the track is drawn from the value, which CSS cannot read from the input.
export function Slider({ label, min, max, step, value, onChange }: SliderProps) {
  const inputId = useId();
  const progressPercent = ((value - min) / (max - min)) * 100;
  const progressStyle = { "--slider-progress": `${progressPercent}%` } as CSSProperties;

  return (
    <div className="slider">
      <label className="slider-label" htmlFor={inputId}>
        {label}
      </label>
      <input
        id={inputId}
        className="slider-input"
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        style={progressStyle}
        onChange={(event) => onChange(parseFloat(event.target.value))}
      />
    </div>
  );
}

export function FormSelect({
  className,
  children,
  ...selectProps
}: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select {...selectProps} className={joinClassNames("form-select", className)}>
      {children}
    </select>
  );
}

export function FormHelp({ id, children }: { id?: string; children: ReactNode }) {
  return (
    <p className="form-help" id={id}>
      {children}
    </p>
  );
}

type FormErrorProps = {
  id?: string;
  children: ReactNode;
};

// A span so it is valid inside the wrapping <label> that some fields use.
export function FormError({ id, children }: FormErrorProps) {
  return (
    <span className="form-error" id={id} role="alert">
      <Icon name="alert-circle" className="form-error-icon" />
      <span>{children}</span>
    </span>
  );
}

type CheckboxFieldProps = Omit<InputHTMLAttributes<HTMLInputElement>, "type" | "children"> & {
  className?: string;
  children: ReactNode;
};

/**
 * The only checkbox in the app.
 *
 * The box and its label are both direct children of the label element, so the row can centre them
 * against each other. Wrapping the pair in a span, which four call sites used to do, makes the
 * whole pair one flex item and the box falls back to sitting on the text baseline instead.
 * Wrapping in .form-label, which two others did, makes the label a block and leaves the box proud
 * of its own sentence.
 *
 * .checkbox-field carries the 44px minimum height, so the tappable area is the whole row rather
 * than the 24px box. The real input stays in the row, drawn as the box itself, so the keyboard
 * and form behaviour is the browser's own.
 *
 * `className` styles the ROW; everything else goes to the input, so a caller can pass
 * `defaultChecked`, `aria-describedby`, `name` or `disabled` without a second pattern appearing.
 */
export function CheckboxField({ className, children, id, ...inputProps }: CheckboxFieldProps) {
  return (
    <label className={joinClassNames("checkbox-field", className)} htmlFor={id}>
      <input {...inputProps} id={id} type="checkbox" />
      <Icon name="check" className="checkbox-field-check" />
      <span>{children}</span>
    </label>
  );
}

type ChoiceCardProps = {
  title: string;
  description?: string;
  selected?: boolean;
  disabled?: boolean;
  onSelect: () => void;
};

// A button with radio semantics, not a native radio: arrow keys on a native radio change the
// choice, and a choice that is acted on at once would then fire as the reader merely moves along
// the group. Put the cards in an element with role="radiogroup" and an accessible name.
export function ChoiceCard({
  title,
  description,
  selected = false,
  disabled = false,
  onSelect,
}: ChoiceCardProps) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      disabled={disabled}
      className="choice-card"
      onClick={onSelect}
    >
      <span className="choice-card-text">
        <strong>{title}</strong>
        {description ? <span>{description}</span> : null}
      </span>
      <span className="choice-card-indicator" aria-hidden="true">
        <Icon name="check" />
      </span>
    </button>
  );
}

/**
 * One tag choice, drawn as a pill. It keeps a checkbox per tag, so the semantics and the keyboard
 * behaviour are the checkbox's own.
 */
export function TagChoiceChip({ className, children, id, ...inputProps }: CheckboxFieldProps) {
  return (
    <label className={joinClassNames("tag-choice-chip", className)} htmlFor={id}>
      <input {...inputProps} id={id} type="checkbox" />
      <Icon name="check" className="tag-choice-chip-check" />
      <span>{children}</span>
    </label>
  );
}
