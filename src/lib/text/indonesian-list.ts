// The separators of an Indonesian list: "A", "A dan B", "A, B, dan C". Client-safe.

/** The text that goes before the item at index of a list of count items. */
export const separatorBefore = (index: number, count: number): string => {
  if (index === 0) return "";
  if (index < count - 1) return ", ";
  return count === 2 ? " dan " : ", dan ";
};
