import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/instagram-worker/instagram-promo-accounts");

import {
  cleanAccountText,
  comparableFormOf,
  isPromoLink,
  isPromoName,
  isPromoWebsite,
  PROMO_INSTAGRAM_ACCOUNTS,
} from "@/server/instagram-worker/instagram-promo-site";
import { isBody } from "@/server/reposts/repost-body-readers";
import { textOf } from "@/server/reposts/repost-reading-proposal";

export { isPromoLink, isPromoName, PROMO_INSTAGRAM_ACCOUNTS };

export type PromoInstagramAccount = (typeof PROMO_INSTAGRAM_ACCOUNTS)[number];

// The house account is never an organiser either.
const HOUSE_INSTAGRAM_ACCOUNT = "lombakita.app";

const HANDLE_PATTERN = /^[a-z0-9._]{1,30}$/;

const CLEANED_HOUSE_ACCOUNT = cleanAccountText(HOUSE_INSTAGRAM_ACCOUNT);

const WATERMARK_LINE_KIND = "watermark";
// Bounds the work on a line, some of which takes time with the square of its length.
const LINE_LIMIT = 1000;
const WHOLE_NUMBER_PATTERN = /\d+/g;
// No broken name is joined over one of these signs.
const WORD_RUN_BREAK = /[,;|]+/;
const SPACE_BREAK = /\s+/;
// A handle can touch the sign before it, as in "IG.@name", while an email address has a letter or a
// digit before its @.
const HANDLE_BREAK = /(?<=[^\p{L}\p{N}])(?=@)/u;
const HASHTAG_START = /^[^\p{L}\p{N}]*#/u;
const WORD_EDGE_SIGNS = /^[^\p{L}\p{N}@]+|[^\p{L}\p{N}@]+$/gu;
// The two parts of a broken name meet in a letter, a digit, a dot or an underscore on both sides.
const JOINABLE_END = /[\p{L}\p{N}._]$/u;
const JOINABLE_START = /^[\p{L}\p{N}._]/u;
// Bounds the work on the words of a line, whose edge signs take time with the square of their number.
const PRINTED_WORDS_LIMIT = 300;
// The image numbers of a head: the first number and each further one that a comma, a sign or a word
// of a list ties to it. A number behind a space alone is a printed word.
const HEAD_OF_NUMBERS_PATTERN = /^\D*\d+(?:\s*(?:(?:[,&-]|and|dan|images?|gambar)\s*)+\d+)*/;
const LONGEST_PROMO_NAME_LENGTH = Math.max(
  ...PROMO_INSTAGRAM_ACCOUNTS.map((account) => cleanAccountText(account).length),
);

const watermarkLinesOf = (answer: unknown): string[] => {
  if (!isBody(answer) || !Array.isArray(answer.reading_checks)) return [];
  const lines = answer.reading_checks.filter((line) => typeof line === "string");
  const cutLines = lines.map((line: string) => line.slice(0, LINE_LIMIT));
  const loweredLines = cutLines.map((line) => comparableFormOf(line).trim().toLowerCase());
  return loweredLines.filter((line) => line.startsWith(WATERMARK_LINE_KIND));
};

// A line reads "image N: printed words". The first colon ends the image numbers, unless there is
// none or an @ stands before it, where the numbers end at the last one of their list.
const partsOfLine = (line: string): { head: string; printedText: string } => {
  const colon = line.indexOf(":");
  const isEndedByColon = colon !== -1 && !line.slice(0, colon).includes("@");
  if (isEndedByColon) return { head: line.slice(0, colon), printedText: line.slice(colon + 1) };
  const head = HEAD_OF_NUMBERS_PATTERN.exec(line)?.[0] ?? line;
  return { head, printedText: line.slice(head.length) };
};

// Every whole number of the head is an image number, and a digit of the printed words is none.
const imageNumbersOf = (line: string): number[] => {
  const { head } = partsOfLine(line);
  return Array.from(head.match(WHOLE_NUMBER_PATTERN) ?? [], Number);
};

// A "/" splits only a word that starts with an @, so that a printed link stays one word.
const wordsOfChunk = (chunk: string): string[] =>
  chunk.split(HANDLE_BREAK).flatMap((word) => (word.startsWith("@") ? word.split("/") : [word]));

const isJoinedOverSpace = (left: string, right: string): boolean =>
  JOINABLE_END.test(left) && JOINABLE_START.test(right);

// The words of a text with no run break, in runs whose words can be the parts of one broken name.
const wordRunsOf = (text: string): string[][] => {
  const runs: string[][] = [];
  let previousChunk = "";
  for (const chunk of text.trim().split(SPACE_BREAK)) {
    const [firstWord = "", ...otherWords] = wordsOfChunk(chunk);
    const openRun = runs.at(-1);
    if (openRun && isJoinedOverSpace(previousChunk, chunk)) openRun.push(firstWord);
    else runs.push([firstWord]);
    runs.push(...otherWords.map((word) => [word]));
    previousChunk = chunk;
  }
  return runs;
};

// A hashtag is a topic that anyone can print, so it names no account.
const nameInWord = (word: string): string =>
  HASHTAG_START.test(word) ? "" : word.replace(WORD_EDGE_SIGNS, "");

const printedWordRunsOf = (line: string): string[][] => {
  const { printedText } = partsOfLine(line);
  const segments = printedText.slice(0, PRINTED_WORDS_LIMIT).split(WORD_RUN_BREAK);
  return segments.flatMap(wordRunsOf).map((run) => run.map(nameInWord));
};

// A word with an @ is a handle or an email address, so it is no site.
const isPromoSiteWord = (word: string): boolean => !word.includes("@") && isPromoWebsite(word);

// A handle printed with a space in it, as "@lomba_ mahasiswa". A name has no more words than
// letters, which bounds the words that are joined.
const startsBrokenPromoName = (wordsFromHandle: string[]): boolean => {
  if (!wordsFromHandle[0]?.startsWith("@")) return false;
  return wordsFromHandle.some((_, last) =>
    isPromoName(wordsFromHandle.slice(0, last + 1).join("")),
  );
};

const runNamesPromoAccount = (words: string[]): boolean =>
  words.some(
    (word, start) =>
      isPromoName(word) ||
      isPromoSiteWord(word) ||
      startsBrokenPromoName(words.slice(start, start + LONGEST_PROMO_NAME_LENGTH)),
  );

// Words such as "info lomba" without an @ are ordinary words and name no account.
const provesPromoMark = (line: string): boolean =>
  printedWordRunsOf(line).some(runNamesPromoAccount);

const sentImagePositionsOf = (line: string, sentImageCount: number): number[] =>
  imageNumbersOf(line)
    .filter((imageNumber) => imageNumber >= 1 && imageNumber <= sentImageCount)
    .map((imageNumber) => imageNumber - 1);

const positionsOfProvenLines = (answer: unknown, sentImageCount: number): number[][] =>
  watermarkLinesOf(answer)
    .filter(provesPromoMark)
    .map((line) => sentImagePositionsOf(line, sentImageCount));

/**
 * The zero based positions of every sent image that a watermark line with proof numbers, also
 * beside such a line that numbers no image.
 */
export const provenImagePositionsOf = (
  answer: unknown,
  sentImageCount: number,
): ReadonlySet<number> => new Set(positionsOfProvenLines(answer, sentImageCount).flat());

/**
 * The zero based positions of the sent images that a watermark line with proof numbers. Proof is a
 * promo account or its site among the printed words. It is "mark_without_image" when such a line
 * numbers no image that was sent, else "every_image_marked" when every sent image is marked.
 */
export const markedImagePositionsOf = (
  answer: unknown,
  sentImageCount: number,
): ReadonlySet<number> | "mark_without_image" | "every_image_marked" => {
  const positionsOfLines = positionsOfProvenLines(answer, sentImageCount);
  if (positionsOfLines.some((positions) => positions.length === 0)) return "mark_without_image";
  const positions = new Set(positionsOfLines.flat());
  if (positions.size > 0 && positions.size === sentImageCount) return "every_image_marked";
  return positions;
};

/** The number of watermark lines whose printed words prove no mark. */
export const unprovenWatermarkLineCountOf = (answer: unknown): number =>
  watermarkLinesOf(answer).filter((line) => !provesPromoMark(line)).length;

// A promo account or the house account named as the organiser is no organiser, so it is never named as the draft's source.
export const organiserHandleOf = (answer: unknown): string | null => {
  if (!isBody(answer)) return null;
  const printed = textOf(answer.organizer_instagram_handle);
  const handle = printed.replace(/^@/, "").toLowerCase();
  if (!HANDLE_PATTERN.test(handle)) return null;
  if (isPromoName(handle)) return null;
  if (cleanAccountText(handle) === CLEANED_HOUSE_ACCOUNT) return null;
  return handle;
};
