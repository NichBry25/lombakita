import { toDialDigits } from "@/lib/competitions/organizer-contact";
import { formatWibDateStamp } from "@/lib/dates/date-format";
import {
  MAX_FEE_WAVE_NAME_LENGTH,
  MAX_REPOST_CATEGORIES,
  MAX_REPOST_CONTACTS,
  MAX_REPOST_FEE_WAVES,
  MAX_REPOST_GUIDEBOOKS,
  MAX_REPOST_PLACE_LENGTH,
  MAX_REPOST_PRIZE_ROWS,
  MAX_REPOST_PRIZE_TEXT_LENGTH,
} from "@/lib/reposts/repost-limits";
import { UNNAMED_GUIDEBOOK } from "@/lib/reposts/repost-field-labels";
import { holdsPlainWrittenHost } from "@/lib/text/split-links";
import {
  holdsLinkOrPhoneNumber,
  isRefusedGuidebookName,
  withoutLinksAndPhoneNumbers,
  withoutUnseenNameCharacters,
} from "@/lib/reposts/repost-prize-text";
import { CompetitionError } from "@/server/competitions/competition-core";
import {
  isFreeOrThrowawayEmailDomain,
  registrableDomainOf,
} from "@/server/host-trust/email-domain";
import { isPromoWebsite, organiserHandleOf } from "@/server/instagram-worker/instagram-promo-site";
import { acceptedLinkOf, isBody } from "@/server/reposts/repost-body-readers";
import {
  MAX_MONEY_AMOUNT,
  readCategories,
  type RepostCabangInput,
  type RepostCategoryInput,
  type RepostPrizeRow,
} from "@/server/reposts/repost-category-fields";
import { RepostError } from "@/server/reposts/repost-error";
import { parseRepostInput, type RepostInput } from "@/server/reposts/repost-fields";
import {
  cutToNameLength,
  guidebookIdentityOf,
  readRepostGuidebooks,
  type RepostGuidebookInput,
} from "@/server/reposts/repost-guidebook-list";
import { repostLinkKey } from "@/server/reposts/repost-link-key";
import { isPersonLink } from "@/server/reposts/repost-person-link";
import { placeHoldsLinkOrPhoneNumber } from "@/server/reposts/repost-place-contact";
import { withoutInvisibleCharacters } from "@/server/reposts/repost-printed-links";
import { readingFailedError } from "@/server/reposts/repost-reading-error";
import {
  readingStagesOf,
  type PostDates,
  type ReadingStages,
} from "@/server/reposts/repost-reading-stages";
import { isSharedHost } from "@/server/reposts/repost-shared-hosts";
import { isCalendarDate, sameDayYearsLater } from "@/server/reposts/repost-wib";

export type JsonObject = Record<string, unknown>;

export type CalendarMonth = { year: number; month: number };

// A cabang holds no awards date. The reading keeps the one it read only until it has been compared
// with the other dates.
export type RepostProposal = RepostInput & { awardingDate?: string };

export const textOf = (value: unknown): string => (typeof value === "string" ? value.trim() : "");

export const tidyText = (text: string): string => text.toLowerCase().replace(/\s+/g, " ").trim();

const STARTS_WITH_SCHEME = /^[a-z][a-z0-9+.-]*:\/\//i;

/** A printed link as an address: text that starts with no scheme gets https:// in front. */
export const withWebScheme = (text: string): string => {
  if (text === "" || STARTS_WITH_SCHEME.test(text)) return text;
  return `https://${text}`;
};

const SCHEME_AND_WRITTEN_HOST = /^([a-z][a-z0-9+.-]*:\/\/)?([^/\\?#]*)/i;
const STAR_BETWEEN_LETTERS_OR_DIGITS = /(?<=[\p{L}\p{N}])\*(?=[\p{L}\p{N}])/gu;

/**
 * The link, with or without a scheme, with each star of its host that stands between two letters or
 * digits as a dot: a post hides the dots of a link behind stars, and no host can hold one. A host
 * with a star at its start or end stays as written.
 */
export const withDotsForHostStars = (link: string): string =>
  link.replace(SCHEME_AND_WRITTEN_HOST, (start, scheme = "", host: string) => {
    if (host.startsWith("*") || host.endsWith("*")) return start;
    return `${scheme}${host.replace(STAR_BETWEEN_LETTERS_OR_DIGITS, ".")}`;
  });

// A browser reads any run of slashes and backslashes after http or https as two slashes.
const WEB_SCHEME_AND_SLASHES = /^(https?:)[/\\]*/i;
const LEADING_SLASHES = /^[/\\]+/;

/**
 * The website as written, without the characters nobody sees and the slashes in front, with two
 * slashes after http or https and with https:// in front when it has no scheme.
 */
export const websiteAddressOf = (written: string): string => {
  const visible = withoutInvisibleCharacters(written);
  const withTwoSlashes = visible.replace(WEB_SCHEME_AND_SLASHES, "$1//");
  const withoutLeadingSlashes = withTwoSlashes.replace(LEADING_SLASHES, "");
  return withWebScheme(withoutLeadingSlashes);
};

const integerOf = (value: unknown): number | null =>
  typeof value === "number" && Number.isInteger(value) ? value : null;

export const positiveIntegerOf = (value: unknown): number | null => {
  const integer = integerOf(value);
  return integer !== null && integer > 0 ? integer : null;
};

export const objectsOf = (value: unknown): JsonObject[] =>
  Array.isArray(value) ? value.filter(isBody) : [];

export const textsOf = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];

const isPresent = (value: unknown): boolean => {
  if (value === null || value === undefined || value === "") return false;
  return !Array.isArray(value) || value.length > 0;
};

export const putIfPresent = (body: JsonObject, key: string, value: unknown): void => {
  if (isPresent(value)) body[key] = value;
};

/** The year and month of an instant on the WIB calendar. */
export const calendarMonthInWib = (now: Date): CalendarMonth => {
  const [year, month] = formatWibDateStamp(now).split("-").map(Number);
  return { year: year ?? 0, month: month ?? 0 };
};

/** The month a post's dates are completed from: that of the post, unless it is dated after the reading. */
export const yearReferenceOfPost = (postedAt: Date, readAt: Date): CalendarMonth =>
  calendarMonthInWib(postedAt.getTime() > readAt.getTime() ? readAt : postedAt);

const pad = (value: number, length: number): string => String(value).padStart(length, "0");

const MIN_FOUR_DIGIT_YEAR = 1000;
const MAX_FOUR_DIGIT_YEAR = 9999;

/** The year the answer gives for a date, or null when it gives none. A year of 0 is none. */
export const printedYearOf = (parts: unknown): number | null => {
  if (!isBody(parts)) return null;
  const year = integerOf(parts.year);
  return year === 0 ? null : year;
};

/**
 * A date the post printed, as YYYY-MM-DD. A year the post prints is kept as printed. A missing year
 * is the year of yearReference, or the next one when the date's month lies before its month. Null
 * when day or month is missing, 0 or not a real date.
 */
export const completeDate = (parts: unknown, yearReference: CalendarMonth): string | null => {
  if (!isBody(parts)) return null;
  const day = positiveIntegerOf(parts.day);
  const month = positiveIntegerOf(parts.month);
  if (day === null || month === null) return null;

  const printedYear = printedYearOf(parts);
  const printedYearIsUsable =
    printedYear === null ||
    (printedYear >= MIN_FOUR_DIGIT_YEAR && printedYear <= MAX_FOUR_DIGIT_YEAR);
  if (!printedYearIsUsable) return null;

  const missingYear = month < yearReference.month ? yearReference.year + 1 : yearReference.year;
  const year = printedYear ?? missingYear;
  const date = `${pad(year, 4)}-${pad(month, 2)}-${pad(day, 2)}`;
  return isCalendarDate(date) ? date : null;
};

/** How the dates of a post of the given month are completed. */
export const postDatesOf = (yearReference: CalendarMonth): PostDates => ({
  dateOf: (parts) => completeDate(parts, yearReference),
  postMonth: yearReference,
});

/**
 * An opening date without a printed year that falls after the close belongs to the year before. A
 * date with a printed year, and any date without a close, stays.
 */
export const openingDateForClose = (
  openingDate: string,
  openingParts: unknown,
  closeDate: string | null,
): string => {
  if (closeDate === null || openingDate <= closeDate) return openingDate;
  if (printedYearOf(openingParts) !== null) return openingDate;
  return sameDayYearsLater(openingDate, -1) ?? openingDate;
};

/** The completed opening date of a cabang of the answer, judged against its own close. */
export const registrationStartOf = (
  cabang: JsonObject,
  yearReference: CalendarMonth,
): string | null => {
  const openingDate = completeDate(cabang.registration_open, yearReference);
  if (openingDate === null) return null;
  const closeDate = completeDate(cabang.registration_close, yearReference);
  return openingDateForClose(openingDate, cabang.registration_open, closeDate);
};

const feeWaveBody = (raw: JsonObject, yearReference: CalendarMonth): JsonObject | null => {
  const amount = integerOf(raw.amount_idr);
  if (amount === null) return null;
  return { amount, endsOn: completeDate(raw.until, yearReference) };
};

export const dateAndTimeBodyOf = (
  parts: unknown,
  yearReference: CalendarMonth,
): JsonObject | null => {
  const date = completeDate(parts, yearReference);
  return date === null ? null : { date, time: null };
};

const registrationEndBody = (
  cabang: JsonObject,
  yearReference: CalendarMonth,
): JsonObject | null => {
  const date = completeDate(cabang.registration_close, yearReference);
  if (date === null) return null;
  const time = textOf(cabang.registration_close_time);
  return { date, time: time === "" ? null : time };
};

// The last price without a name holds until registration closes (DEC-0354), so an end date a poster
// prints on it is left out rather than refused, which would drop the whole fee of the cabang.
const withLastWaveUntilClose = (waves: JsonObject[]): JsonObject[] =>
  waves.map((wave, index) => {
    const isLastWithoutName = index === waves.length - 1 && !wave.name;
    return isLastWithoutName ? { ...wave, endsOn: null } : wave;
  });

/** The text up to the limit, without a first half of a two-unit character at its end. */
export const cutToWholeCharacters = (text: string, limit: number): string =>
  text.slice(0, limit).replace(/[\uD800-\uDBFF]$/, "");

// A number as a name may print it: digits with spaces, dots or dashes between them.
const NUMBER_IN_NAME = /\d(?:[\s.\p{Pd}]*\d)+/gu;

// A name over the limit is cut at a space outside every number, or else in front of the number the
// limit falls in, so that no part of an account number is kept without the rest of it.
const cutPriceName = (name: string): string => {
  if (name.length <= MAX_FEE_WAVE_NAME_LENGTH) return name;
  const numbers = [...name.matchAll(NUMBER_IN_NAME)];
  const numberAround = (at: number) =>
    numbers.find(({ 0: number, index }) => at > index && at < index + number.length);
  for (let at = MAX_FEE_WAVE_NAME_LENGTH; at > 0; at -= 1) {
    if (/\s/.test(name.charAt(at)) && !numberAround(at)) return name.slice(0, at).trimEnd();
  }
  const cutNumber = numberAround(MAX_FEE_WAVE_NAME_LENGTH);
  if (cutNumber) return name.slice(0, cutNumber.index).trimEnd();
  return cutToWholeCharacters(name, MAX_FEE_WAVE_NAME_LENGTH);
};

/** The name a repost keeps of one price of an answer, "" for none. */
const keptPriceNameOf = (raw: JsonObject): string => {
  const name = cutPriceName(textOf(raw.name));
  return withoutUnseenNameCharacters(name) === "" ? "" : name;
};

/** What the repair took from one price of a cabang, with that price as the answer printed it. */
export type PriceRepair = {
  taken: "price" | "name" | "day";
  name: string;
  amount: number;
  until: unknown;
};

type RepairedPrices = { waves: JsonObject[]; repairs: PriceRepair[] };

/** True when a price of an answer prints a day or a month as its last day. */
export const isDayPrinted = (until: unknown): boolean => {
  if (!isBody(until)) return false;
  return positiveIntegerOf(until.day) !== null || positiveIntegerOf(until.month) !== null;
};

/** True for a price of an answer that prints no name, which a name cut to nothing does not make. */
export const isUnnamedPrice = (raw: JsonObject): boolean =>
  withoutUnseenNameCharacters(textOf(raw.name)) === "";

const compareDaysUndatedLast = (one: string | null, other: string | null): number => {
  if (one === other) return 0;
  if (one === null) return 1;
  if (other === null) return -1;
  return one < other ? -1 : 1;
};

/** The prices in the order of their last days, the ones without a day last. */
export const inDayOrder = <Price>(
  prices: readonly Price[],
  lastDayOf: (price: Price) => string | null,
): Price[] =>
  [...prices].sort((one, other) => compareDaysUndatedLast(lastDayOf(one), lastDayOf(other)));

// One price of an answer on its way to the save.
type JudgedPrice = {
  printed: Omit<PriceRepair, "taken">;
  // The name the repost keeps, "" for a price without one.
  name: string;
  isUnnamed: boolean;
  endsOn: string | null;
  endsAfterClose: boolean;
  isKept: boolean;
  // What the repair takes from the price, null for nothing.
  taken: PriceRepair["taken"] | null;
};

const takenOut = (price: JudgedPrice): JudgedPrice => ({
  ...price,
  isKept: false,
  taken: "price",
});

// A named price ends by the close (DEC-0354), and the save takes no amount outside its range and
// no price whose whole name had to be cut.
const judgedPriceOf = (
  raw: JsonObject,
  amount: number,
  close: string | null,
  yearReference: CalendarMonth,
): JudgedPrice => {
  const printed = { name: textOf(raw.name), amount, until: raw.until };
  const name = keptPriceNameOf(raw);
  const isUnnamed = isUnnamedPrice(raw);
  const printedEndsOn = completeDate(raw.until, yearReference);
  const endsAfterClose =
    !isUnnamed && close !== null && printedEndsOn !== null && printedEndsOn > close;
  const endsOn = endsAfterClose ? null : printedEndsOn;
  const judged = { printed, name, isUnnamed, endsOn, endsAfterClose };

  const isSaveableAmount = amount >= 0 && amount <= MAX_MONEY_AMOUNT;
  const isNameGone = !isUnnamed && name === "";
  if (!isSaveableAmount || isNameGone) return { ...judged, isKept: false, taken: "price" };
  if (printed.name.length > MAX_FEE_WAVE_NAME_LENGTH) {
    return { ...judged, isKept: true, taken: "name" };
  }
  return { ...judged, isKept: true, taken: endsAfterClose ? "day" : null };
};

const comparedPriceNameOf = (name: string): string =>
  withoutUnseenNameCharacters(name).toLowerCase();

// A name and a day stand for one price. A second one is dropped in silence only when its printed
// name and its amount are those of the first and its day was inside the close.
const withRepeatedPricesTakenOut = (prices: JudgedPrice[]): JudgedPrice[] => {
  const firstOfKey = new Map<string, JudgedPrice["printed"]>();
  return prices.map((price) => {
    if (!price.isKept || price.isUnnamed) return price;
    const key = JSON.stringify([comparedPriceNameOf(price.name), price.endsOn]);
    const first = firstOfKey.get(key);
    if (first === undefined) {
      firstOfKey.set(key, price.printed);
      return price;
    }
    const isSamePrice =
      first.amount === price.printed.amount &&
      comparedPriceNameOf(first.name) === comparedPriceNameOf(price.printed.name);
    if (!isSamePrice) return takenOut(price);
    return { ...price, isKept: false, taken: price.endsAfterClose ? "day" : null };
  });
};

// The last day a price prints, also one that is no date.
const printedLastDayKeyOf = ({ endsOn, printed }: JudgedPrice): string => {
  if (endsOn !== null) return endsOn;
  const until = isBody(printed.until) ? printed.until : {};
  const day = positiveIntegerOf(until.day);
  const month = positiveIntegerOf(until.month);
  return JSON.stringify([day, month, printedYearOf(until)]);
};

// A price without a name with the amount and the day of an earlier one says nothing more, so it
// goes in silence.
const withRepeatedUnnamedPricesDropped = (prices: JudgedPrice[]): JudgedPrice[] => {
  const seen = new Set<string>();
  return prices.map((price) => {
    if (!price.isKept || !price.isUnnamed) return price;
    const key = JSON.stringify([price.printed.amount, printedLastDayKeyOf(price)]);
    if (seen.has(key)) return { ...price, isKept: false, taken: null };
    seen.add(key);
    return price;
  });
};

const withPricesOverLimitTakenOut = (prices: JudgedPrice[]): JudgedPrice[] => {
  const overLimit = new Set(prices.filter((price) => price.isKept).slice(MAX_REPOST_FEE_WAVES));
  return prices.map((price) => (overLimit.has(price) ? takenOut(price) : price));
};

// The prices without a name in the order of their days, the last of them open until the close
// (DEC-0354), or every one of them taken out when the save would still refuse them.
const settledUnnamedPricesOf = (
  unnamed: readonly JudgedPrice[],
  close: string | null,
): JudgedPrice[] => {
  const ordered = inDayOrder(unnamed, (price) => price.endsOn);
  const last = ordered.pop();
  if (last === undefined) return [];
  const days = ordered.map((price) => price.endsOn);
  const isRefused =
    days.some((day) => day === null || (close !== null && day > close)) ||
    new Set(days).size < days.length;
  if (isRefused) return unnamed.map(takenOut);
  const isDayTold = isDayPrinted(last.printed.until) && (!last.endsOn || last.endsOn !== close);
  const openEnded: JudgedPrice = { ...last, endsOn: null, taken: isDayTold ? "day" : last.taken };
  return [...ordered, openEnded];
};

// The settled prices take the places the prices without a name hold in the list.
const withUnnamedPricesSettled = (prices: JudgedPrice[], close: string | null): JudgedPrice[] => {
  const unnamed = prices.filter((price) => price.isKept && price.isUnnamed);
  const settled = settledUnnamedPricesOf(unnamed, close);
  let next = 0;
  return prices.map((price) => (unnamed.includes(price) ? settled[next++]! : price));
};

const feeWaveOf = ({ printed, name, endsOn }: JudgedPrice): JsonObject => {
  const wave: JsonObject = { amount: printed.amount, endsOn };
  putIfPresent(wave, "name", name);
  return wave;
};

// The prices of a cabang of a repost as the save takes them, with what was taken from each.
const repairedPricesOf = (cabang: JsonObject, yearReference: CalendarMonth): RepairedPrices => {
  const close = completeDate(cabang.registration_close, yearReference);
  const judged = objectsOf(cabang.fee_waves).flatMap((raw) => {
    const amount = integerOf(raw.amount_idr);
    return amount === null ? [] : [judgedPriceOf(raw, amount, close, yearReference)];
  });
  const distinctNamed = withRepeatedPricesTakenOut(judged);
  const distinct = withRepeatedUnnamedPricesDropped(distinctNamed);
  const limited = withPricesOverLimitTakenOut(distinct);
  const settled = withUnnamedPricesSettled(limited, close);
  return {
    waves: settled.filter((price) => price.isKept).map(feeWaveOf),
    repairs: settled.flatMap(({ printed, taken }) => (taken ? [{ ...printed, taken }] : [])),
  };
};

export const cabangBody = (cabang: JsonObject, yearReference: CalendarMonth): JsonObject => {
  const body: JsonObject = {};
  const feeState = textOf(cabang.fee_state);
  putIfPresent(body, "title", textOf(cabang.competition_title));
  putIfPresent(body, "registrationEnd", registrationEndBody(cabang, yearReference));
  const submissionDeadline = dateAndTimeBodyOf(cabang.submission_deadline, yearReference);
  putIfPresent(body, "submissionDeadline", submissionDeadline);
  putIfPresent(body, "audience", textsOf(cabang.audience));
  putIfPresent(body, "mode", textOf(cabang.mode));
  putIfPresent(body, "minTeamSize", positiveIntegerOf(cabang.team_min));
  putIfPresent(body, "maxTeamSize", positiveIntegerOf(cabang.team_max));
  putIfPresent(body, "feeState", feeState);
  putIfPresent(body, "feeBasis", textOf(cabang.fee_basis));
  if (feeState === "stated") {
    const waves = objectsOf(cabang.fee_waves)
      .map((wave) => feeWaveBody(wave, yearReference))
      .filter((wave) => wave !== null);
    putIfPresent(body, "feeWaves", withLastWaveUntilClose(waves));
  }
  putIfPresent(body, "topics", textsOf(cabang.topics));
  putIfPresent(body, "description", textOf(cabang.description));
  return body;
};

// The text up to its last space inside the limit, or its first characters up to the limit when
// there is no space.
const cutAtSpace = (text: string, limit: number): string => {
  if (text.length <= limit) return text;
  const head = cutToWholeCharacters(text, limit);
  const lastSpace = head.lastIndexOf(" ");
  return lastSpace === -1 ? head : head.slice(0, lastSpace);
};

export const cutPrizeText = (text: string): string =>
  cutAtSpace(text, MAX_REPOST_PRIZE_TEXT_LENGTH);

// A place with a contact is not cut, so that the save refuses it whole and no part of it is kept.
export const cutPlaceText = (place: string): string =>
  placeHoldsLinkOrPhoneNumber(place) ? place : cutAtSpace(place, MAX_REPOST_PLACE_LENGTH);

const prizeTextOf = (value: unknown): string =>
  cutPrizeText(withoutLinksAndPhoneNumbers(textOf(value)));

const isUsablePrizeRow = ({ title, description }: RepostPrizeRow): boolean => {
  if (title === "" || description === "") return false;
  return !holdsLinkOrPhoneNumber(title) && !holdsLinkOrPhoneNumber(description);
};

// A save refuses a cabang's whole prize list for one row it cannot take, so each row is cleaned and
// cut here, and a row that still cannot be taken is left out.
const prizeRowsOf = (cabang: JsonObject): RepostPrizeRow[] =>
  objectsOf(cabang.prizes)
    .map((row) => ({ title: prizeTextOf(row.title), description: prizeTextOf(row.text) }))
    .filter(isUsablePrizeRow)
    .slice(0, MAX_REPOST_PRIZE_ROWS);

/** True when the answer states a fee, gives at least one amount and every amount is 0. */
export const statesOnlyZeroFee = (cabang: JsonObject): boolean => {
  if (textOf(cabang.fee_state) !== "stated") return false;
  const amounts = objectsOf(cabang.fee_waves)
    .map((wave) => integerOf(wave.amount_idr))
    .filter((amount) => amount !== null);
  return amounts.length > 0 && amounts.every((amount) => amount === 0);
};

const withZeroFeeAsFree = (body: JsonObject, cabang: JsonObject): JsonObject => {
  if (!statesOnlyZeroFee(cabang)) return body;
  const freeBody: JsonObject = { ...body, feeState: "free" };
  delete freeBody.feeBasis;
  delete freeBody.feeWaves;
  return freeBody;
};

const repostCabangBody = (
  cabang: JsonObject,
  yearReference: CalendarMonth,
): { body: JsonObject; priceRepairs: PriceRepair[] } => {
  const body = withZeroFeeAsFree(cabangBody(cabang, yearReference), cabang);
  let priceRepairs: PriceRepair[] = [];
  if (body.feeWaves !== undefined) {
    const repaired = repairedPricesOf(cabang, yearReference);
    body.feeWaves = repaired.waves;
    priceRepairs = repaired.repairs;
  }
  const registrationAddress = withWebScheme(textOf(cabang.registration_link));
  putIfPresent(body, "registrationUrl", withDotsForHostStars(registrationAddress));
  putIfPresent(body, "registrationStartDate", registrationStartOf(cabang, yearReference));
  putIfPresent(body, "resultAnnouncementDate", completeDate(cabang.result_date, yearReference));
  putIfPresent(body, "location", textOf(cabang.location_type));
  putIfPresent(body, "locationCity", cutPlaceText(textOf(cabang.city)));
  body.prizes = prizeRowsOf(cabang);
  return { body, priceRepairs };
};

const CATEGORY_KEY_PREFIX = "categories.0.";

type FieldRefusal = RepostError | CompetitionError;

const isFieldRefusal = (error: unknown): error is FieldRefusal =>
  error instanceof RepostError || error instanceof CompetitionError;

// The refusal names a field as categories.0.feeWaves.1.endsOn, and the field to leave out is the
// first segment after the prefix.
const refusedCabangFields = (error: FieldRefusal): string[] | null => {
  const keys = error.details?.fields ?? [];
  if (keys.length === 0) return null;
  if (!keys.every((key) => key.startsWith(CATEGORY_KEY_PREFIX))) return null;
  return keys.map((key) => key.slice(CATEGORY_KEY_PREFIX.length).split(".")[0] ?? "");
};

// A cabang that says it has a stated fee and has no valid price is refused for the missing prices,
// so the fee state goes with them.
const leaveOutRefusedFields = (candidate: JsonObject, refused: string[]): boolean => {
  for (const field of refused) {
    if (field in candidate) {
      delete candidate[field];
    } else if (field === "feeWaves" && candidate.feeState === "stated") {
      delete candidate.feeState;
      delete candidate.feeBasis;
    } else {
      return false;
    }
  }
  return true;
};

/**
 * The cabang as the given parse reads it, with each field that parse refuses left out and the rest
 * kept. Null when the parse still refuses it with nothing more to leave out.
 */
export const keepCabangFieldsThatPass = <Accepted>(
  body: JsonObject,
  readOneCabang: (candidate: JsonObject) => Accepted | null,
): Accepted | null => {
  const candidate = { ...body };
  const attempts = Object.keys(candidate).length + 1;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      return readOneCabang(candidate);
    } catch (error) {
      if (!isFieldRefusal(error)) throw error;
      const refused = refusedCabangFields(error);
      if (refused === null || !leaveOutRefusedFields(candidate, refused)) return null;
    }
  }
  return null;
};

export const keepAcceptedCabangFields = (body: JsonObject): RepostCabangInput | null =>
  keepCabangFieldsThatPass(body, (candidate) => readCategories([candidate])[0] ?? null);

export type ContactBody = { name: string; phone: string | null; roleLabel: string | null };

const contactBody = (raw: JsonObject): ContactBody | null => {
  const name = textOf(raw.name);
  if (name === "") return null;
  const phoneText = textOf(raw.phone);
  const role = textOf(raw.role);
  const roleRepeatsName = tidyText(role) === tidyText(name);
  return {
    name,
    phone: phoneText === "" ? null : toDialDigits(phoneText),
    roleLabel: role === "" || roleRepeatsName ? null : role,
  };
};

const contactKey = (contact: ContactBody): string => contact.phone ?? contact.name.toLowerCase();

export const collectContacts = (cabangs: JsonObject[]): ContactBody[] => {
  const byKey = new Map<string, ContactBody>();
  for (const cabang of cabangs) {
    for (const raw of objectsOf(cabang.contacts)) {
      const contact = contactBody(raw);
      if (contact !== null && !byKey.has(contactKey(contact)))
        byKey.set(contactKey(contact), contact);
    }
  }
  return [...byKey.values()].slice(0, MAX_REPOST_CONTACTS);
};

const keepAcceptedContacts = (contacts: ContactBody[]): NonNullable<RepostInput["contacts"]> =>
  contacts.flatMap((contact) => {
    try {
      return parseRepostInput({ contacts: [contact] }).contacts ?? [];
    } catch (error) {
      if (!(error instanceof RepostError)) throw error;
      return [];
    }
  });

export const firstText = (cabangs: JsonObject[], key: string): string =>
  cabangs.map((cabang) => textOf(cabang[key])).find((text) => text !== "") ?? "";

export const datesOf = (
  cabangs: JsonObject[],
  key: string,
  yearReference: CalendarMonth,
): string[] =>
  cabangs
    .map((cabang) => completeDate(cabang[key], yearReference))
    .filter((date) => date !== null)
    .sort();

/** The organiser's own account as the post prints its handle, with an @ in front, or "" for none. */
export const organiserAccountOf = (lomba: JsonObject): string => {
  const handle = organiserHandleOf(lomba);
  return handle === null ? "" : `@${handle}`;
};

const lombaBody = (lomba: JsonObject): JsonObject => {
  const body: JsonObject = {};
  putIfPresent(body, "title", textOf(lomba.competition_name));
  putIfPresent(body, "organizerDisplayName", textOf(lomba.organizer_name));
  const websiteAddress = websiteAddressOf(textOf(lomba.organizer_website));
  putIfPresent(body, "organizerWebsiteUrl", withDotsForHostStars(websiteAddress));
  putIfPresent(body, "sourceAccount", organiserAccountOf(lomba));
  return body;
};

const keepAcceptedLombaFields = (body: JsonObject): RepostInput => {
  const accepted: RepostInput = {};
  for (const [field, value] of Object.entries(body)) {
    try {
      Object.assign(accepted, parseRepostInput({ [field]: value }));
    } catch (error) {
      if (!(error instanceof RepostError)) throw error;
    }
  }
  return accepted;
};

// A shared or public mail host does not tell whose the address is, a person's link names a person
// and a promo account is no organiser, so none of them is proposed as the organiser's website. A
// host that is no domain somebody can register, as in "https://TBA", is no website. Takes an
// address the link parse accepted.
const isProposableWebsite = (address: string): boolean => {
  const hostname = new URL(address).hostname.replace(/\.$/, "");
  if (registrableDomainOf(hostname) === null) return false;
  if (isSharedHost(hostname) || isFreeOrThrowawayEmailDomain(hostname)) return false;
  return !isPersonLink(address) && !isPromoWebsite(address);
};

const SCHEME_AND_HOST = /^([a-z][a-z0-9+.-]*:\/\/)[^/\\?#]*/i;

// A host with other letters can look like another one, so it is stored as the URL parser writes it.
const withPlainHost = (address: string): string => {
  if (holdsPlainWrittenHost(address)) return address;
  const [start = "", scheme = ""] = SCHEME_AND_HOST.exec(address) ?? [];
  return `${scheme}${new URL(address).host}${address.slice(start.length)}`;
};

// A link the link parse refuses is left as it is, so that the parse still refuses it.
export const withPlainLinkHost = (link: string): string => {
  if (holdsPlainWrittenHost(link)) return link;
  const address = websiteAddressOf(link);
  return acceptedLinkOf(address) === null ? link : withPlainHost(address);
};

const withPlainCabangHosts = (cabang: RepostCabangInput): RepostCabangInput => {
  const written = { ...cabang };
  const { registrationUrl, guidebookUrl } = cabang;
  if (registrationUrl) written.registrationUrl = withPlainLinkHost(registrationUrl);
  if (guidebookUrl) written.guidebookUrl = withPlainLinkHost(guidebookUrl);
  return written;
};

const withPlainGuidebookHost = (guidebook: RepostGuidebookInput): RepostGuidebookInput => {
  const { url } = guidebook;
  return url === null ? guidebook : { ...guidebook, url: withPlainLinkHost(url) };
};

/** The input with the host of each sign-up and guidebook link written as the browser opens it. */
export const withPlainLinkHosts = (input: RepostInput): RepostInput => {
  const written: RepostInput = { ...input };
  if (input.categories !== undefined) {
    written.categories = input.categories.map(withPlainCabangHosts);
  }
  if (input.guidebooks !== undefined) {
    written.guidebooks = input.guidebooks.map(withPlainGuidebookHost);
  }
  return written;
};

const settleProposedWebsite = (proposal: RepostProposal): void => {
  const website = proposal.organizerWebsiteUrl;
  if (!website) return;
  if (isProposableWebsite(website)) proposal.organizerWebsiteUrl = withPlainHost(website);
  else delete proposal.organizerWebsiteUrl;
};

// Every field counts, so two levels or priced categories under one label stay two cabang.
export const everyCabangFieldKeyOf = (category: RepostCategoryInput): string =>
  JSON.stringify({ ...category, title: tidyText(category.title) });

// Topics, description, guidebook link, dates, place and prizes do not tell two repost cabang apart.
export const repostCabangKeyOf = (category: RepostCabangInput): string => {
  const url = category.registrationUrl;
  return JSON.stringify({
    title: tidyText(category.title),
    registrationEnd: category.registrationEnd,
    signUpLink: url ? (repostLinkKey(url) ?? url) : null,
    audience: category.audience,
    mode: category.mode,
    minTeamSize: category.minTeamSize,
    maxTeamSize: category.maxTeamSize,
    feeState: category.feeState,
    feeWaves: category.feeWaves,
  });
};

/** The cabang list without a cabang whose key repeats that of an earlier one. */
export const withoutDuplicateCabang = <Category extends RepostCategoryInput>(
  categories: Category[],
  keyOf: (category: Category) => string,
): Category[] => {
  const seen = new Set<string>();
  return categories.filter((category) => {
    const key = keyOf(category);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
};

const siteHostOf = (address: string): string | null => {
  try {
    return new URL(address).host.toLowerCase().replace(/^www\./, "");
  } catch {
    return null;
  }
};

const isBareSiteAddress = (address: string): boolean => {
  try {
    const url = new URL(address);
    return (url.pathname === "/" || url.pathname === "") && url.search === "" && url.hash === "";
  } catch {
    return false;
  }
};

const withGivenSiteAsCabangLink = (
  cabang: RepostCabangInput,
  websiteUrl: string,
): RepostCabangInput => {
  const proposed = cabang.registrationUrl;
  if (!proposed) return cabang;
  if (!isBareSiteAddress(proposed)) return cabang;
  if (siteHostOf(proposed) !== siteHostOf(websiteUrl)) return cabang;
  return { ...cabang, registrationUrl: websiteUrl };
};

/**
 * The proposal with the given organiser site as the registration link of each cabang that holds only
 * that site's bare address. Returns a new proposal, or the given one when it has no cabang to change,
 * and never changes the one it is given.
 */
export const withGivenSiteAsRegistrationLink = (
  proposal: RepostProposal,
  websiteUrl: string | null,
): RepostProposal => {
  if (websiteUrl === null || proposal.categories === undefined) return proposal;
  if (acceptedLinkOf(websiteUrl) === null) return proposal;
  const categories = proposal.categories.map((cabang) =>
    withGivenSiteAsCabangLink(cabang, websiteUrl),
  );
  return { ...proposal, categories };
};

const FILE_OF_REQUEST = /^file\s*(\d+)$/i;

// A line of the answer's guidebooks, "name | link" or "name | file N". Null for a line in neither
// form and for a number that names no file of the request.
const guidebookOfLine = (line: string, fileIds: readonly string[]): JsonObject | null => {
  const separator = line.lastIndexOf("|");
  if (separator === -1) return null;
  const writtenName = cutToNameLength(line.slice(0, separator).trim());
  // A name the save would refuse gives way to the plain one, so the guidebook is not lost.
  const name = isRefusedGuidebookName(writtenName) ? UNNAMED_GUIDEBOOK : writtenName;
  const target = line.slice(separator + 1).trim();
  const fileNumber = FILE_OF_REQUEST.exec(target)?.[1];
  if (fileNumber === undefined) {
    return { name, url: withDotsForHostStars(withWebScheme(target)) };
  }
  const fileId = fileIds[Number(fileNumber) - 1];
  return fileId === undefined ? null : { name, fileId };
};

const acceptedGuidebookOf = (candidate: JsonObject): RepostGuidebookInput | null => {
  try {
    return readRepostGuidebooks([candidate])[0] ?? null;
  } catch (error) {
    if (!(error instanceof RepostError)) throw error;
    return null;
  }
};

// Each file and each link once, the first line that names it.
const guidebooksOf = (lines: unknown, fileIds: readonly string[]): RepostGuidebookInput[] => {
  const byIdentity = new Map<string, RepostGuidebookInput>();
  for (const line of textsOf(lines)) {
    const candidate = guidebookOfLine(line, fileIds);
    const guidebook = candidate === null ? null : acceptedGuidebookOf(candidate);
    if (guidebook === null) continue;
    const identity = guidebookIdentityOf(guidebook);
    if (!byIdentity.has(identity)) byIdentity.set(identity, guidebook);
  }
  return [...byIdentity.values()].slice(0, MAX_REPOST_GUIDEBOOKS);
};

export type ProposedCabang = {
  category: RepostCabangInput;
  answerCabang: JsonObject;
  priceRepairs: readonly PriceRepair[];
};

const keptRepostCabang = (
  cabang: JsonObject,
  yearReference: CalendarMonth,
): Omit<ProposedCabang, "answerCabang"> | null => {
  const { body, priceRepairs } = repostCabangBody(cabang, yearReference);
  const category = keepAcceptedCabangFields(body);
  return category === null ? null : { category, priceRepairs };
};

/** The cabang of the proposal in order, each with the cabang of the answer it was read from. */
export const proposedCabangOf = (
  answerCabang: JsonObject[],
  yearReference: CalendarMonth,
): ProposedCabang[] => {
  const kept = answerCabang.slice(0, MAX_REPOST_CATEGORIES).flatMap((cabang) => {
    const proposed = keptRepostCabang(cabang, yearReference);
    return proposed === null ? [] : [{ ...proposed, answerCabang: cabang }];
  });
  const categories = kept.map((entry) => entry.category);
  const distinct = new Set(withoutDuplicateCabang(categories, repostCabangKeyOf));
  return kept.filter((entry) => distinct.has(entry.category));
};

/** The stages the lines of an answer give for the cabang of its proposal, and the lines left out. */
export const answerStagesOf = (
  answer: JsonObject,
  categories: readonly RepostCabangInput[],
  yearReference: CalendarMonth,
): ReadingStages => {
  const lomba = { categories, lombaName: textOf(answer.competition_name) };
  return readingStagesOf(textsOf(answer.stages), lomba, postDatesOf(yearReference));
};

/**
 * The proposal for the form from the model's answer. Every value the form saves passes the same
 * parse as that save, one field at a time, and a value that parse refuses is left out. A date
 * without a year is completed against `yearReference`, and a phone number becomes the digits the
 * contacts store. guidebookFileIds are the files of the request in the order sent. Nothing is
 * written.
 */
export const buildProposal = (
  answer: unknown,
  yearReference: CalendarMonth,
  guidebookFileIds: readonly string[] = [],
): RepostProposal => {
  if (!isBody(answer) || !Array.isArray(answer.cabang)) throw readingFailedError();
  const cabangs = objectsOf(answer.cabang);

  const proposal: RepostProposal = keepAcceptedLombaFields(lombaBody(answer));
  settleProposedWebsite(proposal);
  const awardingDate = completeDate(answer.awarding_date, yearReference);
  if (awardingDate !== null && isCalendarDate(awardingDate)) proposal.awardingDate = awardingDate;
  const contacts = keepAcceptedContacts(collectContacts(cabangs));
  if (contacts.length > 0) proposal.contacts = contacts;
  const guidebooks = guidebooksOf(answer.guidebooks, guidebookFileIds);
  if (guidebooks.length > 0) proposal.guidebooks = guidebooks;

  const categories = proposedCabangOf(cabangs, yearReference).map((entry) => entry.category);
  if (categories.length > 0) proposal.categories = categories;
  const { stages } = answerStagesOf(answer, categories, yearReference);
  if (stages.length > 0) proposal.stages = stages;
  return proposal;
};
