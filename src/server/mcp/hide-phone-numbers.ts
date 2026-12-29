import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/mcp/hide-phone-numbers");

import { isWhatsAppChatLink } from "@/server/reposts/repost-person-link";

export const NUMBER_ON_LISTING_PAGE = "[number on the page at url]";
export const NUMBER_ON_ORGANIZER_PAGE = "[number on the page of the organizer]";

type Span = { start: number; end: number };
// `text` is what the patterns read. Its character at a position came from the original text between
// starts[position] and ends[position].
type ReadableText = { text: string; starts: number[]; ends: number[] };

// Characters nobody sees, the blank of Braille, and what turns a digit into its emoji.
const UNSEEN_CHARACTER = /^[\p{Default_Ignorable_Code_Point}\u2800\u20E3]$/u;

// Bold, full-width and other look-alike characters as their plain ones.
const readableFormOf = (character: string): string => {
  if (UNSEEN_CHARACTER.test(character)) return "";
  const plainForm = character.normalize("NFKC");
  return plainForm.length === 1 ? plainForm : character;
};

const toReadableText = (original: string): ReadableText => {
  const readable: ReadableText = { text: "", starts: [], ends: [] };
  let start = 0;
  for (const character of original) {
    const end = start + character.length;
    const readableForm = readableFormOf(character);
    // An unseen character belongs to the one before it, so it goes when that one is hidden.
    if (readableForm === "" && readable.ends.length > 0)
      readable.ends[readable.ends.length - 1] = end;
    for (const unit of readableForm.split("")) {
      readable.text += unit;
      readable.starts.push(start);
      readable.ends.push(end);
    }
    start = end;
  }
  return readable;
};

const anyOf = (parts: readonly string[]): string => `(?:${parts.join("|")})`;

// Up to three marks between two digits, as in "0812 - 3456", and never a line break.
const MARK = String.raw`(?:[^\S\r\n]|[().\/_\-\u2010-\u2015\u2212\u00B7\u2022])`;
const GAP = `${MARK}{0,3}`;

const DASH = String.raw`[^\S\r\n]?[\-\u2010-\u2015\u2212][^\S\r\n]?`;
const DAY = String.raw`(?:0?[1-9]|[12]\d|3[01])`;
const MONTH = String.raw`(?:0?[1-9]|1[0-2])`;
const FULL_YEAR = String.raw`(?:19|20)\d\d`;
const MONTH_NAME = String.raw`(?:jan|feb|mar|apr|mei|may|jun|jul|agu|aug|ags|sep|okt|oct|nov|des|dec)[a-z]*`;
const TIME = String.raw`(?:[01]?\d|2[0-4])[.:][0-5]\d(?![.:]?\d)`;

// The same mark on both sides of the month. A year of two digits needs one without spaces.
const DATE_IN_DIGITS = anyOf([
  ...[String.raw`\/`, String.raw`\.`, "-"].flatMap((mark) => [
    `${FULL_YEAR}${mark}${MONTH}${mark}${DAY}(?!\\d|${mark}\\d)`,
    `${DAY}${mark}${MONTH}${mark}(?:${FULL_YEAR}|\\d\\d)(?!\\d|${mark}\\d)`,
  ]),
  `${DAY}${DASH}${MONTH}${DASH}${FULL_YEAR}(?!\\d|${GAP}\\d{3})`,
  String.raw`${DAY} ${MONTH} ${FULL_YEAR}(?!\d|${GAP}\d{3})`,
]);
const START_OF_A_RANGE = String.raw`${DAY}(?:[\/.]${MONTH})?${DASH}`;

// What is read as a whole before a phone number is looked for, because it can look like one.
const EVERY_AMOUNT_TIME_AND_DATE = [
  // Rp62.850.000 and IDR 62850000, then a round amount without its currency.
  String.raw`(?<![a-z])(?:rp|idr)\.?\s?\d[\d.,]*`,
  String.raw`(?<![\d.])\d{1,3}(?:\.\d{3}){0,3}\.000(?![.\d])`,
  // 08.30-12.00, and 08.30 alone when no digits follow that could belong to it.
  String.raw`(?<!\d[.:]?)${TIME}(?:${GAP}${TIME})+`,
  String.raw`(?<!\d[.:]?)${TIME}(?!${GAP}\d)`,
  String.raw`(?<!\d)(?:${DAY}${DASH})?${DAY}[^\S\r\n]?${MONTH_NAME}`,
  String.raw`(?<![a-z])${MONTH_NAME}[^\S\r\n]${DAY}(?!\d)(?:,?[^\S\r\n]${FULL_YEAR}(?!\d))?`,
  String.raw`(?<!\d|\d[.\/\-])(?:${START_OF_A_RANGE})?${DATE_IN_DIGITS}`,
].map((source) => new RegExp(source, "gi"));

// The 10 in "0812 3456 7890 10 peserta" is no part of the number.
const NOT_BEHIND_A_SHORT_GROUP = String.raw`(?<!\d{3}${MARK}{1,3}\d{1,2})`;
// Takes a short last group only when the number has too few digits without it.
const moreDigits = (fewest: number, most: number): string => {
  const digits = String.raw`(?:${GAP}\d){${fewest},${most}}(?!\d)`;
  return `(?:${digits}${NOT_BEHIND_A_SHORT_GROUP}|${digits})`;
};
const COUNTRY_CODE = String.raw`(?:00)?62${GAP}(?:0${GAP})?`;
const EVERY_PHONE_NUMBER = new RegExp(
  anyOf([
    String.raw`(?<![\w\-])(?:tel|sms):[+(]{0,2}\d${moreDigits(4, 14)}`,
    String.raw`(?<!\d)\+(?:[ (]?62${GAP}|\(?[1-9])${moreDigits(6, 14)}`,
    String.raw`(?<!\d)(?:0${GAP}|${COUNTRY_CODE})8${GAP}[1-9]${moreDigits(7, 11)}`,
  ]),
  "gi",
);

const EVERY_ADDRESS =
  /(?:https?:\/\/|www\.|(?<![\w./-])(?:wa\.me|wa\.link|(?:api\.|web\.)?whatsapp\.com)\/|(?<![\w-])whatsapp:\/\/)[^\s<>"']+/gi;
const WHATSAPP_SCHEME = /^whatsapp:/i;
const MARKS_AFTER_AN_ADDRESS = /(?<![.,;:!?)\]}*_])[.,;:!?)\]}*_]+$/;
const EVERY_ESCAPED_CHARACTER = /%[0-7][0-9a-f]/gi;

// Keeps the length, so that a position means the same before and after. No pattern reads past it.
const blankedOut = (found: string): string => "|".repeat(found.length);

const phoneNumberSpansIn = (text: string): Span[] => {
  const withoutOtherDigits = EVERY_AMOUNT_TIME_AND_DATE.reduce(
    (remaining, pattern) => remaining.replace(pattern, blankedOut),
    text,
  );
  const found = [...withoutOtherDigits.matchAll(EVERY_PHONE_NUMBER)];
  return found.map((match) => ({ start: match.index, end: match.index + match[0].length }));
};

const unescaped = (address: string): string =>
  address.replace(EVERY_ESCAPED_CHARACTER, (escape) =>
    String.fromCharCode(Number.parseInt(escape.slice(1), 16)),
  );

const opensChatWithNumber = (address: string): boolean =>
  WHATSAPP_SCHEME.test(address) || isWhatsAppChatLink(address);

// "0812%203456%207890" holds a number that only its unescaped form shows.
const holdsEscapedNumber = (address: string): boolean => {
  const plainAddress = unescaped(address);
  return plainAddress !== address && phoneNumberSpansIn(plainAddress).length > 0;
};

const addressSpansIn = (text: string): Span[] => {
  const addresses = [...text.matchAll(EVERY_ADDRESS)].map((match) => ({
    start: match.index,
    address: match[0].replace(MARKS_AFTER_AN_ADDRESS, ""),
  }));
  const hidden = addresses.filter(
    ({ address }) => opensChatWithNumber(address) || holdsEscapedNumber(address),
  );
  return hidden.map(({ start, address }) => ({ start, end: start + address.length }));
};

const withSpansBlankedOut = (text: string, spans: readonly Span[]): string =>
  spans.reduce(
    (remaining, { start, end }) =>
      remaining.slice(0, start) + "|".repeat(end - start) + remaining.slice(end),
    text,
  );

/**
 * The text with `phrase` in place of each phone number and of each address that opens a chat with
 * one or carries one. Everything else in it stays as it was written.
 */
export const hidePhoneNumbers = (original: string, phrase: string): string => {
  const readable = toReadableText(original);
  const addressSpans = addressSpansIn(readable.text);
  const withoutAddresses = withSpansBlankedOut(readable.text, addressSpans);
  const spans = [...addressSpans, ...phoneNumberSpansIn(withoutAddresses)];
  spans.sort((one, other) => one.start - other.start);

  const pieces: string[] = [];
  let writtenUpTo = 0;
  for (const { start, end } of spans) {
    pieces.push(original.slice(writtenUpTo, readable.starts[start]), phrase);
    writtenUpTo = readable.ends[end - 1]!;
  }
  return pieces.join("") + original.slice(writtenUpTo);
};
