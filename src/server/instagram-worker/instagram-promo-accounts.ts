import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/instagram-worker/instagram-promo-accounts");

import { isBody } from "@/server/reposts/repost-body-readers";
import { textOf } from "@/server/reposts/repost-reading-proposal";

export const PROMO_INSTAGRAM_ACCOUNTS = [
  "lomba_mahasiswa",
  "infolomba",
  "info_beasiswa",
  "info.lomba.beasiswa",
] as const;

export type PromoInstagramAccount = (typeof PROMO_INSTAGRAM_ACCOUNTS)[number];

// The house account is never an organiser either.
const HOUSE_INSTAGRAM_ACCOUNT = "lombakita.app";

const HANDLE_PATTERN = /^[a-z0-9._]{1,30}$/;

export const cleanAccountText = (text: string): string =>
  text.toLowerCase().replace(/[@._\s]/g, "");

const CLEANED_PROMO_ACCOUNTS = PROMO_INSTAGRAM_ACCOUNTS.map(cleanAccountText);
const CLEANED_HOUSE_ACCOUNT = cleanAccountText(HOUSE_INSTAGRAM_ACCOUNT);

export const isPromoName = (text: string): boolean =>
  CLEANED_PROMO_ACCOUNTS.includes(cleanAccountText(text));

const parsedLinkOf = (link: string): URL | null => {
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(link) ? link : `https://${link}`;
  try {
    return new URL(withScheme);
  } catch {
    return null;
  }
};

/** True when the link's first path segment, or the first label of its host, is a promo account. */
export const isPromoLink = (link: string): boolean => {
  const url = parsedLinkOf(link.trim());
  if (url === null) return false;
  const [firstSegment = ""] = url.pathname.split("/").filter((segment) => segment !== "");
  const [firstLabel = ""] = url.hostname.replace(/^www\./, "").split(".");
  return isPromoName(firstSegment) || isPromoName(firstLabel);
};

const WATERMARK_LINE_KIND = "watermark";
const IMAGE_NUMBER_PATTERN = /\bimage\s+(\d+)/g;
const WHOLE_NUMBER_PATTERN = /\d+/g;

const watermarkLinesOf = (answer: unknown): string[] => {
  if (!isBody(answer) || !Array.isArray(answer.reading_checks)) return [];
  const lines = answer.reading_checks.filter((line) => typeof line === "string");
  const loweredLines = lines.map((line: string) => line.trim().toLowerCase());
  return loweredLines.filter((line) => line.startsWith(WATERMARK_LINE_KIND));
};

const imageNumbersOf = (line: string): number[] =>
  Array.from(line.matchAll(IMAGE_NUMBER_PATTERN), (match) => Number(match[1]));

const numbersOnlySentImages = (imageNumbers: number[], sentImageCount: number): boolean => {
  if (imageNumbers.length === 0) return false;
  return imageNumbers.every((imageNumber) => imageNumber >= 1 && imageNumber <= sentImageCount);
};

const wholeNumberCountOf = (line: string): number => line.match(WHOLE_NUMBER_PATTERN)?.length ?? 0;

// A whole number that is no image number, as in "image 1 and 2", may name an image that would be kept.
const isUsableWatermarkLine = (line: string, sentImageCount: number): boolean => {
  const imageNumbers = imageNumbersOf(line);
  if (wholeNumberCountOf(line) !== imageNumbers.length) return false;
  return numbersOnlySentImages(imageNumbers, sentImageCount);
};

/**
 * The zero based positions of the sent images that a watermark line numbers. It is "unusable_line"
 * when any watermark line has no image number, numbers an image that was not sent or holds another
 * whole number, else "every_image_marked" when every sent image is marked.
 */
export const markedImagePositionsOf = (
  answer: unknown,
  sentImageCount: number,
): ReadonlySet<number> | "unusable_line" | "every_image_marked" => {
  const lines = watermarkLinesOf(answer);
  const isEveryLineUsable = lines.every((line) => isUsableWatermarkLine(line, sentImageCount));
  if (!isEveryLineUsable) return "unusable_line";
  const imageNumbers = lines.flatMap(imageNumbersOf);
  const positions = new Set(imageNumbers.map((imageNumber) => imageNumber - 1));
  if (positions.size > 0 && positions.size === sentImageCount) return "every_image_marked";
  return positions;
};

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
