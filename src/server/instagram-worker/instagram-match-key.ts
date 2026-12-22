import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/instagram-worker/instagram-match-key");

const RUN_OF_NON_LETTERS_AND_DIGITS = /[^\p{L}\p{N}]+/gu;

/** Lower case with every run of characters that are neither a letter nor a digit as one space. */
export const toMatchKey = (text: string): string =>
  text.toLowerCase().replace(RUN_OF_NON_LETTERS_AND_DIGITS, " ").trim();

/** True when the wanted key appears in the text key as whole words. An empty wanted key is never found. */
export const containsMatchKey = (textKey: string, wantedKey: string): boolean => {
  if (wantedKey === "") return false;
  return ` ${textKey} `.includes(` ${wantedKey} `);
};
