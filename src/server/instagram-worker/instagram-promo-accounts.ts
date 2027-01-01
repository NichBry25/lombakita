import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/instagram-worker/instagram-promo-accounts");

import { registrableDomainOf } from "@/server/host-trust/email-domain";
import {
  cleanAccountText,
  comparableFormOf,
  hostOfLink,
  isPathOwnedHost,
  isPromoLink,
  isPromoName,
  PROMO_INSTAGRAM_ACCOUNTS,
} from "@/server/instagram-worker/instagram-promo-site";
import { isBody } from "@/server/reposts/repost-body-readers";
import { textOf } from "@/server/reposts/repost-reading-proposal";
import { isSharedHost } from "@/server/reposts/repost-shared-hosts";

export { isPromoLink, isPromoName, PROMO_INSTAGRAM_ACCOUNTS };

export type PromoInstagramAccount = (typeof PROMO_INSTAGRAM_ACCOUNTS)[number];

// The house account is never an organiser either.
const HOUSE_INSTAGRAM_ACCOUNT = "lombakita.app";

const HANDLE_PATTERN = /^[a-z0-9._]{1,30}$/;

const CLEANED_HOUSE_ACCOUNT = cleanAccountText(HOUSE_INSTAGRAM_ACCOUNT);

const WATERMARK_LINE_KIND = "watermark";
// Bounds the work on a line, some of which takes time with the square of its length.
const LINE_LIMIT = 1000;
const EN_DASH_BETWEEN_NUMBERS = /(\d\s*)\u2013(?=\s*\d)/g;
// A number of the image list, or a range as "1-3".
const NUMBER_OR_RANGE_PATTERN = /(\d+)(?:-(\d+))?/g;
// No broken name is joined over one of these signs. A ":" before "//" belongs to a link.
const WORD_RUN_BREAK = /(?:[,;|]|:(?!\/\/))+/;
const SPACE_BREAK = /\s+/;
// A "#" printed on its own is read as the start of the word behind it.
const LONE_HASH_GAP = /(?<![\p{L}\p{N}])#\s+/gu;
// The text from one space or list sign to the next that starts with a "#".
const HASHTAG_CHUNK = /(?<![^\s,;|])[^\p{L}\p{N}\s,;|]*#[^\s,;|]*/gu;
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
// The list of image numbers at the start of a line, which no ":" and no "@" stands before. A further
// number joins it behind a comma, "&", a word of a list or the hyphen of a range. The last number
// decides how far the list reaches, so that a number or a date that opens the printed words stays
// one of them: behind such a link it needs a link, a ":", an "@" or the end of the line after it, and
// no comma or hyphen that leads on to a number or a word. The end of a range needs no number and no
// word after it. An image word, and a word of a list behind a number, count as links.
const LIST_WORD = String.raw`(?:and|dan|images?|gambar)(?!\p{L})`;
const LIST_LINK = String.raw`(?:[,&]|${LIST_WORD})`;
const PRINTED_WORD_OR_NUMBER = String.raw`(?!${LIST_WORD})[\p{L}\p{N}]`;
const LINKED_NUMBER = String.raw`(?:\s*${LIST_LINK})+\s*\d+`;
const FURTHER_NUMBER = String.raw`(?:${LINKED_NUMBER}|-\d+)`;
const LAST_LINKED_NUMBER = String.raw`${LINKED_NUMBER}(?=\s*(?:${LIST_LINK}|[:@]|$))(?!\s*[,-]\s*${PRINTED_WORD_OR_NUMBER})`;
const LAST_RANGE_END = String.raw`-\d+(?!\s*(?:[,-]\s*)?${PRINTED_WORD_OR_NUMBER})`;
const IMAGE_LIST_PATTERN = new RegExp(
  String.raw`^[^\d:@]*\d+(?:${FURTHER_NUMBER}*(?:${LAST_LINKED_NUMBER}|${LAST_RANGE_END}))?`,
  "u",
);
const IMAGE_WORD_WITH_NUMBER = /(?<!\p{L})(?:images?|gambar)\s*\d/u;
const WHOLE_NUMBER = /(?<![\p{L}\p{N}])\d+(?![\p{L}\p{N}])/u;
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

// "watermark | | | image N: printed words" holds its text behind the third bar, so that no digit of
// the cabang slot is an image number. A line with fewer bars is read whole.
const markTextOf = (line: string): string => {
  const parts = line.split("|");
  return parts.length < 4 ? line : parts.slice(3).join("|");
};

// Everything behind the image list is printed words, the whole text when it has no list.
const partsOfLine = (line: string): { imageList: string; printedText: string } => {
  const text = markTextOf(line).replace(EN_DASH_BETWEEN_NUMBERS, "$1-");
  const imageList = IMAGE_LIST_PATTERN.exec(text)?.[0] ?? "";
  return { imageList, printedText: text.slice(imageList.length) };
};

// A "/" splits only a word that starts with an @, so that a printed link stays one word. A hashtag is
// not cut, so that "#@name" stays one.
const wordsOfChunk = (chunk: string): string[] => {
  if (HASHTAG_START.test(chunk)) return [chunk];
  const words = chunk.split(HANDLE_BREAK);
  return words.flatMap((word) => (word.startsWith("@") ? word.split("/") : [word]));
};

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

const nameRunsOf = (text: string): string[][] => {
  const readText = text.slice(0, PRINTED_WORDS_LIMIT).replace(LONE_HASH_GAP, "#");
  // A hashtag names no account, also behind a colon of its own.
  const wholeHashtags = readText.replace(HASHTAG_CHUNK, (chunk) => chunk.replaceAll(":", ""));
  const segments = wholeHashtags.split(WORD_RUN_BREAK);
  return segments.flatMap(wordRunsOf).map((run) => run.map(nameInWord));
};

const printedWordRunsOf = (line: string): string[][] => nameRunsOf(partsOfLine(line).printedText);

// A site marks a picture when a promo account registered its domain or the shared host rule names
// one. A label further left is its domain owner's to choose, as in "infolomba.unair.ac.id".
const isPromoMarkSite = (website: string): boolean => {
  const host = hostOfLink(website);
  if (host === null) return false;
  const [registeredLabel = ""] = (registrableDomainOf(host) ?? "").split(".");
  if (isPromoName(registeredLabel)) return true;
  if (!isSharedHost(host)) return false;
  if (isPathOwnedHost(host)) return isPromoLink(website);
  // A name of its own on a site builder is a site by its host alone.
  const [ownLabel = ""] = host.split(".");
  return isPromoName(ownLabel);
};

// A word with an @ is a handle or an email address, so it is no site.
const isPromoSiteWord = (word: string): boolean => !word.includes("@") && isPromoMarkSite(word);

// A handle printed with a space in it, as "@lomba_ mahasiswa". A name has no more words than
// letters, which bounds the words that are joined.
const startsBrokenPromoName = (wordsFromHandle: string[]): boolean => {
  if (!wordsFromHandle[0]?.startsWith("@")) return false;
  return wordsFromHandle.some((_, last) =>
    isPromoName(wordsFromHandle.slice(0, last + 1).join("")),
  );
};

const namesPromoAccountFrom = (words: string[], start: number): boolean => {
  const word = words[start] ?? "";
  if (isPromoName(word) || isPromoSiteWord(word)) return true;
  return startsBrokenPromoName(words.slice(start, start + LONGEST_PROMO_NAME_LENGTH));
};

const runNamesPromoAccount = (words: string[]): boolean =>
  words.some((_, start) => namesPromoAccountFrom(words, start));

/** True when a text names a promo account. Words such as "info lomba" without an @ name none. */
export const textNamesPromoAccount = (text: string): boolean =>
  nameRunsOf(text).some(runNamesPromoAccount);

// Words such as "info lomba" without an @ are ordinary words and name no account.
const provesPromoMark = (line: string): boolean =>
  printedWordRunsOf(line).some(runNamesPromoAccount);

// The printed words of a proven line that stand before the first one that proves it.
const wordsBeforeProofOf = (line: string): string[] => {
  const runs = printedWordRunsOf(line);
  const isProof = runs.flatMap((words) =>
    words.map((_, start) => namesPromoAccountFrom(words, start)),
  );
  return runs.flat().slice(0, isProof.indexOf(true));
};

// A further number before the proof, or a further "image N" anywhere behind the list, can number an
// image that the list does not.
const lineNamesImageOutsideList = (line: string): boolean => {
  const { printedText } = partsOfLine(line);
  if (IMAGE_WORD_WITH_NUMBER.test(printedText)) return true;
  return wordsBeforeProofOf(line).some((word) => WHOLE_NUMBER.test(word));
};

// The zero based positions of the sent images from one number of a range to the other. A single
// number is a range of one.
const positionsInRange = (
  [, from = "", to = from]: RegExpMatchArray,
  sentImageCount: number,
): number[] => {
  const ends = [Number(from), Number(to)];
  const lowest = Math.max(Math.min(...ends), 1);
  const highest = Math.min(Math.max(...ends), sentImageCount);
  const length = Math.max(highest - lowest + 1, 0);
  return Array.from({ length }, (_, step) => lowest + step - 1);
};

// Only the image list numbers images, so a digit of the printed words is no image number.
const sentImagePositionsOf = (line: string, sentImageCount: number): number[] => {
  const { imageList } = partsOfLine(line);
  const ranges = Array.from(imageList.matchAll(NUMBER_OR_RANGE_PATTERN));
  return ranges.flatMap((range) => positionsInRange(range, sentImageCount));
};

const positionsOfProvenLines = (answer: unknown, sentImageCount: number): number[][] =>
  watermarkLinesOf(answer)
    .filter(provesPromoMark)
    .map((line) => sentImagePositionsOf(line, sentImageCount));

/** True when a watermark line of the answer has proof, whatever image it numbers. */
export const provesAnyMark = (answer: unknown): boolean =>
  watermarkLinesOf(answer).some(provesPromoMark);

/** True when a watermark line with proof may number an image outside its image list. */
export const namesImageOutsideList = (answer: unknown): boolean =>
  watermarkLinesOf(answer).filter(provesPromoMark).some(lineNamesImageOutsideList);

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
