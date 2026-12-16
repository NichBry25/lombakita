const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** True when the text is shaped as a competition id, so a malformed one never reaches the database. */
export const isRepostIdShaped = (value: string): boolean => UUID_PATTERN.test(value);

/**
 * True when the text is an id in the one spelling the database prints. An address that is cached per
 * spelling takes only this one, so the same id cannot be asked for under many addresses.
 */
export const isRepostIdInStoredSpelling = (value: string): boolean =>
  isRepostIdShaped(value) && value === value.toLowerCase();
