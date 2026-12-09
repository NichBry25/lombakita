// A LIKE pattern that finds the word anywhere. Postgres reads a backslash as the LIKE escape, so
// a typed %, _ or backslash is matched as itself.
export const containsPattern = (word: string): string =>
  `%${word.replace(/[\\%_]/g, (character) => `\\${character}`)}%`;
