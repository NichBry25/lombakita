import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/instagram-worker/instagram-caption-comparison");

import { toDialDigits } from "@/lib/competitions/organizer-contact";
import { isPromoLink, isPromoName } from "@/server/instagram-worker/instagram-promo-accounts";
import { isBody } from "@/server/reposts/repost-body-readers";
import type { RepostInput } from "@/server/reposts/repost-fields";
import { repostLinkKey } from "@/server/reposts/repost-link-key";
import { printedLinkMatchesOf } from "@/server/reposts/repost-printed-links";
import { withWebScheme } from "@/server/reposts/repost-reading-proposal";

// A link, phone number or amount of a text. Two printings of one value share their identity.
type PrintedValue = { at: number; printed: string; identity: string };

const EMAIL_ADDRESS = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g;
const ACCOUNT_OR_HASHTAG = /[@#][\p{L}\p{N}_.]+/gu;
// A comma with four digits in a row on one side, or after dots between thousands, is no thousands
// comma. It stands between two values of a list.
const LIST_COMMA = /(?<=\d{4}|\.\d{3}),(?=\d)|,(?=\d{4})/g;
// A year of four digits starts with 19 or 20, and a digit and a hyphen before a day make it a group
// of a phone number, so that no phone number is read as a date.
const DATE =
  /(?<!\d)(?<!\d-)(?:(?:19|20)\d{2}-\d{2}-\d{2}|\d{1,2}([./-])\d{1,2}\1(?:(?:19|20)\d{2}|\d{2}))(?!\d)/g;

const MIN_PHONE_DIGITS = 10;
const PHONE_GAP = String.raw`[ \t\u00a0.()\-\u2010-\u2015]*`;
// Up to 14 digits that start with 08, 62 or +62. It is no number beside a currency, and it never
// runs into an amount with dots between its thousands.
const PHONE_NUMBER = new RegExp(
  String.raw`(?<!\d)(?<!\d[.,])(?<!(?:rp|idr)\.?\s?)(?:\(?\+\s?62|\(?62|0${PHONE_GAP}8)(?:${PHONE_GAP}\d){8,12}(?!\d)(?![.,]\d{3})`,
  "giu",
);
// One or two digits after a complete number belong to what follows it, as in "(24 jam)".
const TRAILING_SHORT_GROUP = /\D+\d{1,2}$/;

const DOT_GROUPED = String.raw`\d{1,3}(?:\.\d{3})+(?!\d)(?:,\d{1,2}(?!\d))?`;
const COMMA_GROUPED = String.raw`\d{1,3}(?:,\d{3})+(?!\d)(?:\.\d{1,2}(?!\d))?`;
const PLAIN_NUMBER = String.raw`\d+(?:[.,]\d{1,2}(?!\d))?`;
const AMOUNT = new RegExp(
  String.raw`(?<![\p{L}\p{N}])(?<!\d[.,])(?<currency>(?:rp|idr)\s?[.:]?\s?)?(?<number>${DOT_GROUPED}|${COMMA_GROUPED}|${PLAIN_NUMBER})(?:\s?(?<scale>k|rb|ribu|jt|juta)(?![\p{L}\p{N}]))?`,
  "giu",
);
const WHOLE_DOT_GROUPED = new RegExp(`^${DOT_GROUPED}$`);
const WHOLE_COMMA_GROUPED = new RegExp(`^${COMMA_GROUPED}$`);

const SCALE_VALUES: Record<string, number> = {
  k: 1_000,
  rb: 1_000,
  ribu: 1_000,
  jt: 1_000_000,
  juta: 1_000_000,
};

const WORD_BREAK = /[\s,;:|()!?]+/;

// The filler is no separator of a phone number, so what stood on both sides stays apart.
const blankedAt = (text: string, at: number, length: number): string =>
  `${text.slice(0, at)}${"|".repeat(length)}${text.slice(at + length)}`;

const blankedEvery = (text: string, pattern: RegExp): string =>
  text.replace(pattern, (match) => "|".repeat(match.length));

const linkIdentityOf = (link: string): string =>
  `link:${repostLinkKey(withWebScheme(link)) ?? link}`;

const amountIdentityOf = (rupiah: number): string => `amount:${rupiah}`;

const linksIn = (text: string): PrintedValue[] =>
  printedLinkMatchesOf(text).map(({ at, link }) => ({
    at,
    printed: link,
    identity: linkIdentityOf(link),
  }));

const withoutTrailingShortGroups = (run: string): string => {
  const shorter = run.replace(TRAILING_SHORT_GROUP, "");
  const digitCount = shorter.replace(/\D/g, "").length;
  if (shorter === run || digitCount < MIN_PHONE_DIGITS) return run;
  return withoutTrailingShortGroups(shorter);
};

const phoneNumbersIn = (text: string): PrintedValue[] =>
  Array.from(text.matchAll(PHONE_NUMBER), (match) => {
    const printed = withoutTrailingShortGroups(match[0]);
    return { at: match.index, printed, identity: `phone:${toDialDigits(printed)}` };
  });

const numberOf = (printed: string): number => {
  if (WHOLE_DOT_GROUPED.test(printed)) {
    return Number(printed.replace(/,\d+$/, "").replace(/\./g, ""));
  }
  if (WHOLE_COMMA_GROUPED.test(printed)) {
    return Number(printed.replace(/\.\d+$/, "").replace(/,/g, ""));
  }
  return Number(printed.replace(",", "."));
};

// A bare number is an amount only with its currency, its short form or dots between thousands.
const amountsIn = (text: string): PrintedValue[] =>
  Array.from(text.matchAll(AMOUNT)).flatMap((match) => {
    const { currency, number = "", scale } = match.groups ?? {};
    if (!currency && !scale && !WHOLE_DOT_GROUPED.test(number)) return [];
    const multiplier = SCALE_VALUES[scale?.toLowerCase() ?? ""] ?? 1;
    const rupiah = Math.round(numberOf(number) * multiplier);
    return [{ at: match.index, printed: match[0], identity: amountIdentityOf(rupiah) }];
  });

// Each step blanks what it took, so that no digit is read twice.
const printedValuesIn = (text: string): PrintedValue[] => {
  const links = linksIn(text);
  let rest = links.reduce(
    (current, { at, printed }) => blankedAt(current, at, printed.length),
    text,
  );
  rest = blankedEvery(rest, EMAIL_ADDRESS);
  rest = blankedEvery(rest, ACCOUNT_OR_HASHTAG);
  rest = blankedEvery(rest, LIST_COMMA);
  rest = blankedEvery(rest, DATE);
  const phoneNumbers = phoneNumbersIn(rest);
  rest = phoneNumbers.reduce(
    (current, { at, printed }) => blankedAt(current, at, printed.length),
    rest,
  );
  return [...links, ...phoneNumbers, ...amountsIn(rest)];
};

const textsAndNumbersIn = (value: unknown): (string | number)[] => {
  if (typeof value === "string" || typeof value === "number") return [value];
  if (Array.isArray(value)) return value.flatMap(textsAndNumbersIn);
  return isBody(value) ? Object.values(value).flatMap(textsAndNumbersIn) : [];
};

// A value that is a link as a whole also counts whole, with whatever marks it holds.
const identitiesOfDraftValue = (value: string | number): string[] => {
  if (typeof value === "number") return [amountIdentityOf(value)];
  const printed = printedValuesIn(value).map(({ identity }) => identity);
  return repostLinkKey(value) === null ? printed : [...printed, linkIdentityOf(value)];
};

const isPromoLine = (line: string): boolean =>
  isPromoName(line) || line.split(WORD_BREAK).some(isPromoName);

const withoutPromoLines = (caption: string): string =>
  caption
    .split("\n")
    .filter((line) => !isPromoLine(line))
    .join("\n");

const isPromoLinkValue = ({ identity, printed }: PrintedValue): boolean =>
  identity.startsWith("link:") && isPromoLink(printed);

/**
 * The links, phone numbers and rupiah amounts of the caption that neither the draft nor a note
 * holds, in the order of the caption, each once, as the caption prints them. An account name, a
 * hashtag and a line that names a promo account are never among them.
 */
export const captionPartsNotInDraft = (
  caption: string,
  input: RepostInput,
  notes: readonly string[],
): string[] => {
  const draftValues = [...textsAndNumbersIn(input), ...notes];
  const seen = new Set(draftValues.flatMap(identitiesOfDraftValue));
  const inCaptionOrder = printedValuesIn(withoutPromoLines(caption)).sort(
    (left, right) => left.at - right.at,
  );
  return inCaptionOrder.flatMap((value) => {
    if (seen.has(value.identity) || isPromoLinkValue(value)) return [];
    seen.add(value.identity);
    return [value.printed];
  });
};
