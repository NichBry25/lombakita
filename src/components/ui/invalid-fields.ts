const INVALID_FIELD_SELECTOR = '[aria-invalid="true"]';

export const findInvalidFields = (container: HTMLElement | null): HTMLElement[] => {
  if (!container) return [];
  return Array.from(container.querySelectorAll<HTMLElement>(INVALID_FIELD_SELECTOR));
};

const FOCUSABLE_INSIDE_SELECTOR =
  'input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), button:not([disabled]), [href], [tabindex]';

// Moves focus to the first field the form marks as invalid and scrolls it into view. A group of
// chips, a radiogroup or a list is marked as a whole and cannot take focus itself, so its first
// control takes it. The caller runs this after the render that enables the form, because a
// disabled field cannot take focus.
export const focusFirstInvalidField = (container: HTMLElement | null): void => {
  const firstInvalidField = findInvalidFields(container)[0];
  if (!firstInvalidField) return;
  firstInvalidField.focus();
  if (firstInvalidField.ownerDocument.activeElement !== firstInvalidField) {
    firstInvalidField.querySelector<HTMLElement>(FOCUSABLE_INSIDE_SELECTOR)?.focus();
  }
  firstInvalidField.scrollIntoView({ block: "center" });
};
