// The database takes no NUL in a text, so a typed text carries no control character to it.
export const controlCharactersAsSpaces = (text: string): string => text.replace(/\p{Cc}/gu, " ");

// A LIKE pattern that finds the word anywhere. Postgres reads a backslash as the LIKE escape, so
// a typed %, _ or backslash is matched as itself.
export const containsPattern = (word: string): string =>
  `%${word.replace(/[\\%_]/g, (character) => `\\${character}`)}%`;

// A LIKE pattern that finds the word at the start only, so an index on the lowered column can serve
// it. A typed %, _ or backslash is matched as itself.
export const startsWithPattern = (word: string): string =>
  `${word.replace(/[\\%_]/g, (character) => `\\${character}`)}%`;
