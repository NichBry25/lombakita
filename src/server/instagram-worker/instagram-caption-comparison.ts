import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/instagram-worker/instagram-caption-comparison");

import { toDialDigits } from "@/lib/competitions/organizer-contact";
import { isPromoName } from "@/server/instagram-worker/instagram-promo-accounts";
import { isPromoWebsite } from "@/server/instagram-worker/instagram-promo-site";
import { isBody } from "@/server/reposts/repost-body-readers";
import type { RepostInput } from "@/server/reposts/repost-fields";
import { repostLinkKey } from "@/server/reposts/repost-link-key";
import {
  holdsLabelBeforeName,
  mayBeAccountName,
  printedLinkMatchesOf,
  withoutInvisibleCharacters,
} from "@/server/reposts/repost-printed-links";
import { withDotsForHostStars, withWebScheme } from "@/server/reposts/repost-reading-proposal";

// A link, phone number or amount of a text. Two printings of one value share their identity.
type PrintedValue = { at: number; printed: string; identity: string };

const EMAIL_ADDRESS = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g;
// An @ directly in front of Rp or IDR and a digit starts an amount and no account name.
const ACCOUNT_OR_HASHTAG = /(?:@(?!(?:rp|idr)\.?\s?\d)|#)[\p{L}\p{N}_.]+/giu;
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
const CURRENCY = String.raw`(?:rp|idr)\s?[.:]?\s?`;
const NUMBER = String.raw`(?<number>${DOT_GROUPED}|${COMMA_GROUPED}|${PLAIN_NUMBER})`;
const SCALE = String.raw`(?<scale>k|rb|ribu|jt|juta)(?![\p{L}\p{N}])`;
const AMOUNT = new RegExp(
  String.raw`(?<![\p{L}\p{N}])(?<!\d[.,])(?<currency>${CURRENCY})?${NUMBER}(?:\s?${SCALE})?`,
  "giu",
);
// What follows the first half of a range whose scale stands behind the second, as in "Rp50-75k".
const RANGE_END = new RegExp(
  String.raw`^\s?[-\u2010-\u2015]\s?(?<endCurrency>${CURRENCY})?${NUMBER}\s?${SCALE}`,
  "iu",
);
// Without a currency on either half, a smaller first number reads as a rank or a wave.
const MIN_BARE_RANGE_START = 10;
// Behind a numbering word, a smaller first number reads as the number the word counts. Cohorts are
// numbered higher than the rest.
const MIN_RANGE_START_BEHIND_A_NUMBERING_WORD = 20;
const MIN_RANGE_START_BEHIND_ANGKATAN = 100;
// A number behind one of these words is a class, a batch, a rank, a wave or a cohort. A colon, "ke-"
// or an earlier number with a hyphen may stand between the two.
const NUMBERING_WORD_IN_FRONT =
  /(?<![\p{L}\p{N}_])(kelas|batch|juara|gelombang|angkatan)[ \t\u00a0]*((?::[ \t\u00a0]*)?(?:ke-[ \t\u00a0]*)?(?:(\d+)[ \t\u00a0]*[-\u2010-\u2015][ \t\u00a0]*)?)$/iu;
// A hyphen directly behind a number with no space behind it either, as in "15-20k".
const TIGHT_HYPHEN_BEHIND_A_NUMBER = /^[-\u2010-\u2015](?!\s)/;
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

// Digits that are no Indonesian number are compared as they are.
export const phoneIdentityOf = (number: string): string =>
  `phone:${toDialDigits(number) ?? number.replace(/\D/g, "")}`;

const WHATSAPP_HOSTS_WITH_A_PHONE_PARAMETER = new Set(["api.whatsapp.com", "web.whatsapp.com"]);

const writtenWhatsappNumberOf = ({ hostname, pathname, searchParams }: URL): string => {
  const host = hostname.replace(/^www\./, "");
  if (host === "wa.me") return (pathname.split("/")[1] ?? "").replace(/-/g, "");
  if (WHATSAPP_HOSTS_WITH_A_PHONE_PARAMETER.has(host)) {
    return (searchParams.get("phone") ?? "").replace(/-/g, "");
  }
  return "";
};

/** The number a WhatsApp chat address opens, or null for any other address. */
export const whatsappNumberOf = (address: string): string | null => {
  if (repostLinkKey(address) === null) return null;
  const url = new URL(address);
  const number = writtenWhatsappNumberOf(url).trim();
  const digitCount = number.replace(/^\+/, "").length;
  return /^\+?\d+$/.test(number) && digitCount >= MIN_PHONE_DIGITS ? number : null;
};

const linkIdentityOf = (link: string): string => {
  const address = withDotsForHostStars(withWebScheme(link));
  const number = whatsappNumberOf(address);
  if (number !== null) return phoneIdentityOf(number);
  return `link:${repostLinkKey(address) ?? link}`;
};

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
    return { at: match.index, printed, identity: phoneIdentityOf(printed) };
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

// The scale a number takes from the second half of its range, or undefined when it takes none. A
// second half below the first is no range with a shared scale.
const rangeScaleOf = (
  number: string,
  hasCurrency: boolean,
  following: string,
): string | undefined => {
  const { endCurrency, number: end = "", scale } = RANGE_END.exec(following)?.groups ?? {};
  if (scale === undefined || numberOf(number) > numberOf(end)) return undefined;
  const isBareRange = endCurrency === undefined && numberOf(number) >= MIN_BARE_RANGE_START;
  return hasCurrency || isBareRange ? scale : undefined;
};

// True when the number behind this text is one that a numbering word counts. A tight range, as in
// "15-20k", is a price behind angkatan, and behind any numbering word that something separates from
// its number.
const isCountedByANumberingWord = (
  textInFront: string,
  number: number,
  isRangeTight: boolean,
): boolean => {
  const match = NUMBERING_WORD_IN_FRONT.exec(textInFront);
  if (match === null) return false;
  const [, word = "", between = "", earlierNumber] = match;
  const isCohort = word.toLowerCase() === "angkatan";
  if (isRangeTight && (isCohort || between !== "")) return false;
  if (earlierNumber !== undefined && Number(earlierNumber) >= number) return false;
  const limit = isCohort
    ? MIN_RANGE_START_BEHIND_ANGKATAN
    : MIN_RANGE_START_BEHIND_A_NUMBERING_WORD;
  return number < limit;
};

// The scale a match takes from the range it starts. A number that a numbering word counts starts
// none.
const scaleFromRangeEndOf = (text: string, match: RegExpMatchArray): string | undefined => {
  const { currency, number = "" } = match.groups ?? {};
  const at = match.index ?? 0;
  const hasCurrency = currency !== undefined;
  const following = text.slice(at + match[0].length);
  const rangeScale = rangeScaleOf(number, hasCurrency, following);
  // With a currency the match starts at the currency, so no word stands directly before the number.
  if (rangeScale === undefined || hasCurrency) return rangeScale;
  const textInFront = text.slice(0, at);
  const isRangeTight = TIGHT_HYPHEN_BEHIND_A_NUMBER.test(following);
  const isCounted = isCountedByANumberingWord(textInFront, numberOf(number), isRangeTight);
  return isCounted ? undefined : rangeScale;
};

// A bare number is an amount only with its currency, its short form, dots between thousands or a
// scale it shares with the second half of its range.
const amountsIn = (text: string): PrintedValue[] =>
  Array.from(text.matchAll(AMOUNT)).flatMap((match) => {
    const { currency, number = "", scale: ownScale } = match.groups ?? {};
    const scale = ownScale ?? scaleFromRangeEndOf(text, match);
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

// The words "dan", "di" and "&" join two accounts only when another account word follows them.
const JOINER_BEFORE_AN_ACCOUNT_WORD = String.raw`(?:(?<![\p{L}\p{N}_])(?:dan|di)(?![\p{L}\p{N}_])|&)(?=[ \t\u00a0:@(\-/*]*(?:like|ig|instagram|tiktok|twitter|x|youtube|facebook)(?![\p{L}\p{N}_]))`;
const WORD_OF_AN_ACCOUNT = String.raw`(?<![\p{L}\p{N}_])(?:kami|panitia|resmi|juga|like|tiktok|twitter|x|youtube|facebook)(?![\p{L}\p{N}_])`;
// A word that says the name behind it is an account. It stands in front of the name on its line, with
// nothing between them but marks and the words that go with an account.
const ACCOUNT_WORD_IN_FRONT = new RegExp(
  String.raw`(?<![\p{L}\p{N}_])(ig|instagram|akun|follow|ikuti)((?:[ \t\u00a0:@(\-/*]|${WORD_OF_AN_ACCOUNT}|${JOINER_BEFORE_AN_ACCOUNT_WORD})*)$`,
  "iu",
);
const AT_SIGN_IN_FRONT = /@[ \t]*$/;
// "akun" also stands for an account a person makes, so it needs one of these words.
const WORD_OF_AN_OWN_ACCOUNT = /kami|panitia|resmi/i;
const MARK_THAT_MAY_LEAD_TO_A_SITE = /[/(]/;
const WORD_OF_A_WAY_TO_REGISTER =
  /(?<![\p{L}\p{N}_])(?:daftar|daftarkan|mendaftar|pendaftaran|pendaftarannya|registrasi|info|informasi|link|tautan|bio)(?![\p{L}\p{N}_])/iu;

const isBehindAccountWord = (lineInFront: string): boolean => {
  const match = ACCOUNT_WORD_IN_FRONT.exec(lineInFront);
  if (match === null) return false;
  const [, word = "", between = ""] = match;
  if (word.toLowerCase() === "akun" && !WORD_OF_AN_OWN_ACCOUNT.test(between)) return false;
  if (!MARK_THAT_MAY_LEAD_TO_A_SITE.test(between)) return true;
  return !WORD_OF_A_WAY_TO_REGISTER.test(lineInFront);
};

// True for a name alone that may be an account name, where the caption shows that it is one.
const isShownAsAccount = ({ at, printed }: PrintedValue, caption: string): boolean => {
  if (!mayBeAccountName(printed) || holdsLabelBeforeName(printed)) return false;
  const textInFront = caption.slice(0, at);
  const lineInFront = textInFront.slice(textInFront.lastIndexOf("\n") + 1);
  return AT_SIGN_IN_FRONT.test(textInFront) || isBehindAccountWord(lineInFront);
};

const isUnlistedLink = (value: PrintedValue, caption: string): boolean => {
  if (!value.identity.startsWith("link:")) return false;
  const link = withDotsForHostStars(value.printed);
  return isPromoWebsite(link) || isShownAsAccount(value, caption);
};

/**
 * The links, phone numbers and rupiah amounts of the caption that neither the draft nor a note
 * holds, in the order of the caption, each once, as the caption prints them. An @ account name, a
 * hashtag, a promo link, a name that shows itself as an account and a line that names a promo
 * account are never among them.
 */
export const captionPartsNotInDraft = (
  caption: string,
  input: RepostInput,
  notes: readonly string[],
): string[] => {
  const draftValues = [...textsAndNumbersIn(input), ...notes];
  const seen = new Set(draftValues.flatMap(identitiesOfDraftValue));
  const comparedCaption = withoutPromoLines(withoutInvisibleCharacters(caption));
  const inCaptionOrder = printedValuesIn(comparedCaption).sort((left, right) => left.at - right.at);
  return inCaptionOrder.flatMap((value) => {
    const isUnlisted = isUnlistedLink(value, comparedCaption);
    if (seen.has(value.identity) || isUnlisted) return [];
    seen.add(value.identity);
    return [value.printed];
  });
};
