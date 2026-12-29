import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/instagram-worker/instagram-promo-accounts");

import {
  cleanAccountText,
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
const WHOLE_NUMBER_PATTERN = /\d+/g;
const PRINTED_WORD_BREAK = /[\s,;]+/;
const WORD_EDGE_MARKS = /^[([{<]+|[)\]}>.]+$/g;
const LONGEST_PROMO_NAME_LENGTH = Math.max(
  ...PROMO_INSTAGRAM_ACCOUNTS.map((account) => cleanAccountText(account).length),
);

const watermarkLinesOf = (answer: unknown): string[] => {
  if (!isBody(answer) || !Array.isArray(answer.reading_checks)) return [];
  const lines = answer.reading_checks.filter((line) => typeof line === "string");
  const loweredLines = lines.map((line: string) => line.trim().toLowerCase());
  return loweredLines.filter((line) => line.startsWith(WATERMARK_LINE_KIND));
};

// A line reads "image N: printed words". Every whole number before its first colon is an image
// number, and a digit of the printed words is none.
const imageNumbersOf = (line: string): number[] => {
  const [beforeColon = ""] = line.split(":");
  return Array.from(beforeColon.match(WHOLE_NUMBER_PATTERN) ?? [], Number);
};

const printedWordsOf = (line: string): string[] => {
  const colon = line.indexOf(":");
  if (colon === -1) return [];
  const words = line.slice(colon + 1).split(PRINTED_WORD_BREAK);
  return words.map((word) => word.replace(WORD_EDGE_MARKS, "")).filter((word) => word !== "");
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

// Words such as "info lomba" without an @ are ordinary words and name no account.
const provesPromoMark = (line: string): boolean => {
  const words = printedWordsOf(line);
  return words.some(
    (word, start) =>
      isPromoName(word) ||
      isPromoSiteWord(word) ||
      startsBrokenPromoName(words.slice(start, start + LONGEST_PROMO_NAME_LENGTH)),
  );
};

const sentImagePositionsOf = (line: string, sentImageCount: number): number[] =>
  imageNumbersOf(line)
    .filter((imageNumber) => imageNumber >= 1 && imageNumber <= sentImageCount)
    .map((imageNumber) => imageNumber - 1);

/**
 * The zero based positions of the sent images that a watermark line with proof numbers. Proof is a
 * promo account or its site among the printed words. It is "mark_without_image" when such a line
 * numbers no image that was sent, else "every_image_marked" when every sent image is marked.
 */
export const markedImagePositionsOf = (
  answer: unknown,
  sentImageCount: number,
): ReadonlySet<number> | "mark_without_image" | "every_image_marked" => {
  const provenLines = watermarkLinesOf(answer).filter(provesPromoMark);
  const positionsOfLines = provenLines.map((line) => sentImagePositionsOf(line, sentImageCount));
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
