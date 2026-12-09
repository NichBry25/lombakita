// Slugs and names compare as the same words: "universitas-indonesia" reads as "universitas indonesia".
export const normalizeSearchText = (text: string): string =>
  text.toLowerCase().replace(/[-_]+/g, " ").replace(/\s+/g, " ").trim();

export const searchWordsOf = (query: string): string[] =>
  normalizeSearchText(query).split(" ").filter(Boolean);

/**
 * True when every typed word appears in at least one of the fields, so "olimpiade indonesia"
 * finds a competition named Olimpiade held by Universitas Indonesia. An empty query matches all.
 */
export const fieldsMatchQuery = (fields: readonly (string | null)[], query: string): boolean => {
  const words = searchWordsOf(query);
  const haystack = normalizeSearchText(fields.filter((field) => field !== null).join(" "));
  return words.every((word) => haystack.includes(word));
};
