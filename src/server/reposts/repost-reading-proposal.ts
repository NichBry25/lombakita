import { toDialDigits } from "@/lib/competitions/organizer-contact";
import { formatWibDateStamp } from "@/lib/dates/date-format";
import { MAX_REPOST_CATEGORIES, MAX_REPOST_CONTACTS } from "@/lib/reposts/repost-limits";
import { CompetitionError } from "@/server/competitions/competition-core";
import { isBody } from "@/server/reposts/repost-body-readers";
import {
  readCategories,
  type RepostCabangInput,
  type RepostCategoryInput,
} from "@/server/reposts/repost-category-fields";
import { RepostError } from "@/server/reposts/repost-error";
import { parseRepostInput, type RepostInput } from "@/server/reposts/repost-fields";
import { readingFailedError } from "@/server/reposts/repost-reading-error";
import { isCalendarDate } from "@/server/reposts/repost-wib";

export type JsonObject = Record<string, unknown>;

export type CalendarMonth = { year: number; month: number };

export const textOf = (value: unknown): string => (typeof value === "string" ? value.trim() : "");

export const tidyText = (text: string): string => text.toLowerCase().replace(/\s+/g, " ").trim();

const STARTS_WITH_SCHEME = /^[a-z][a-z0-9+.-]*:\/\//i;

/** A printed link as an address: text that starts with no scheme gets https:// in front. */
export const withWebScheme = (text: string): string => {
  if (text === "" || STARTS_WITH_SCHEME.test(text)) return text;
  return `https://${text}`;
};

const integerOf = (value: unknown): number | null =>
  typeof value === "number" && Number.isInteger(value) ? value : null;

const positiveIntegerOf = (value: unknown): number | null => {
  const integer = integerOf(value);
  return integer !== null && integer > 0 ? integer : null;
};

export const objectsOf = (value: unknown): JsonObject[] =>
  Array.isArray(value) ? value.filter(isBody) : [];

const textsOf = (value: unknown): string[] =>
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

const pad = (value: number, length: number): string => String(value).padStart(length, "0");

const MIN_FOUR_DIGIT_YEAR = 1000;
const MAX_FOUR_DIGIT_YEAR = 9999;

/**
 * A date the post printed, as YYYY-MM-DD. A year the post prints is kept as printed. A missing year
 * is this year, or next year when the month has already passed. Null when day or month is missing,
 * 0 or not a real date. A year of 0 is a missing year.
 */
export const completeDate = (parts: unknown, today: CalendarMonth): string | null => {
  if (!isBody(parts)) return null;
  const day = positiveIntegerOf(parts.day);
  const month = positiveIntegerOf(parts.month);
  if (day === null || month === null) return null;

  const yearPart = integerOf(parts.year);
  const printedYear = yearPart === 0 ? null : yearPart;
  const printedYearIsUsable =
    printedYear === null ||
    (printedYear >= MIN_FOUR_DIGIT_YEAR && printedYear <= MAX_FOUR_DIGIT_YEAR);
  if (!printedYearIsUsable) return null;

  const missingYear = month < today.month ? today.year + 1 : today.year;
  const year = printedYear ?? missingYear;
  const date = `${pad(year, 4)}-${pad(month, 2)}-${pad(day, 2)}`;
  return isCalendarDate(date) ? date : null;
};

const feeWaveBody = (raw: JsonObject, today: CalendarMonth): JsonObject | null => {
  const amount = integerOf(raw.amount_idr);
  if (amount === null) return null;
  return { amount, endsOn: completeDate(raw.until, today) };
};

export const dateAndTimeBodyOf = (parts: unknown, today: CalendarMonth): JsonObject | null => {
  const date = completeDate(parts, today);
  return date === null ? null : { date, time: null };
};

const registrationEndBody = (cabang: JsonObject, today: CalendarMonth): JsonObject | null => {
  const date = completeDate(cabang.registration_close, today);
  if (date === null) return null;
  const time = textOf(cabang.registration_close_time);
  return { date, time: time === "" ? null : time };
};

// The last price holds until registration closes (DEC-0354), so an end date a poster prints on it is
// left out rather than refused, which would drop the whole fee of the cabang.
const withLastWaveUntilClose = (waves: JsonObject[]): JsonObject[] =>
  waves.map((wave, index) => (index === waves.length - 1 ? { ...wave, endsOn: null } : wave));

export const cabangBody = (cabang: JsonObject, today: CalendarMonth): JsonObject => {
  const body: JsonObject = {};
  const feeState = textOf(cabang.fee_state);
  putIfPresent(body, "title", textOf(cabang.competition_title));
  putIfPresent(body, "registrationEnd", registrationEndBody(cabang, today));
  putIfPresent(body, "submissionDeadline", dateAndTimeBodyOf(cabang.submission_deadline, today));
  putIfPresent(body, "audience", textsOf(cabang.audience));
  putIfPresent(body, "mode", textOf(cabang.mode));
  putIfPresent(body, "minTeamSize", positiveIntegerOf(cabang.team_min));
  putIfPresent(body, "maxTeamSize", positiveIntegerOf(cabang.team_max));
  putIfPresent(body, "feeState", feeState);
  putIfPresent(body, "feeBasis", textOf(cabang.fee_basis));
  if (feeState === "stated") {
    const waves = objectsOf(cabang.fee_waves)
      .map((wave) => feeWaveBody(wave, today))
      .filter((wave) => wave !== null);
    putIfPresent(body, "feeWaves", withLastWaveUntilClose(waves));
  }
  putIfPresent(body, "prizeTotalAmount", positiveIntegerOf(cabang.prize_total_idr));
  putIfPresent(body, "prizeFirstAmount", positiveIntegerOf(cabang.prize_first_idr));
  putIfPresent(body, "topics", textsOf(cabang.topics));
  putIfPresent(body, "description", textOf(cabang.description));
  return body;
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

export const datesOf = (cabangs: JsonObject[], key: string, today: CalendarMonth): string[] =>
  cabangs
    .map((cabang) => completeDate(cabang[key], today))
    .filter((date) => date !== null)
    .sort();

const lombaBody = (lomba: JsonObject, cabangs: JsonObject[], today: CalendarMonth): JsonObject => {
  const body: JsonObject = {};
  putIfPresent(body, "title", textOf(lomba.competition_name));
  putIfPresent(body, "organizerDisplayName", textOf(lomba.organizer_name));
  putIfPresent(body, "organizerWebsiteUrl", textOf(lomba.organizer_website));
  putIfPresent(body, "sourceAccount", textOf(lomba.source_account));
  putIfPresent(body, "registrationUrl", withWebScheme(firstText(cabangs, "registration_link")));
  putIfPresent(body, "guidebookUrl", withWebScheme(firstText(cabangs, "guidebook_link")));
  putIfPresent(body, "location", firstText(cabangs, "location_type"));
  putIfPresent(body, "locationCity", firstText(cabangs, "city"));
  const registrationStartDate = datesOf(cabangs, "registration_open", today).at(0);
  const eventStartDate = datesOf(cabangs, "event_start", today).at(0);
  putIfPresent(body, "registrationStartDate", registrationStartDate);
  if (eventStartDate !== registrationStartDate)
    putIfPresent(body, "eventStartDate", eventStartDate);
  putIfPresent(body, "eventEndDate", datesOf(cabangs, "event_end", today).at(-1));
  putIfPresent(body, "resultAnnouncementDate", datesOf(cabangs, "result_date", today).at(-1));
  putIfPresent(body, "awardingDate", completeDate(lomba.awarding_date, today));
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

// Every field counts, so two levels or priced categories under one label stay two cabang.
const sameCabangKeyOf = (category: RepostCategoryInput): string =>
  JSON.stringify({ ...category, title: tidyText(category.title) });

/** The cabang list without a cabang that repeats every field of an earlier one, the name tidied. */
export const withoutDuplicateCabang = <Category extends RepostCategoryInput>(
  categories: Category[],
): Category[] => {
  const seen = new Set<string>();
  return categories.filter((category) => {
    const key = sameCabangKeyOf(category);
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

const isAcceptedRegistrationUrl = (address: string): boolean => {
  try {
    parseRepostInput({ registrationUrl: address });
    return true;
  } catch (error) {
    if (!(error instanceof RepostError)) throw error;
    return false;
  }
};

/**
 * The proposal with the given organiser site as its registration link when the proposal holds only
 * that site's bare address. Returns a new proposal and never changes the one it is given.
 */
export const withGivenSiteAsRegistrationLink = (
  proposal: RepostInput,
  websiteUrl: string | null,
): RepostInput => {
  const proposed = proposal.registrationUrl;
  if (websiteUrl === null || !proposed) return proposal;
  if (!isBareSiteAddress(proposed)) return proposal;
  if (siteHostOf(proposed) !== siteHostOf(websiteUrl)) return proposal;
  if (!isAcceptedRegistrationUrl(websiteUrl)) return proposal;
  return { ...proposal, registrationUrl: websiteUrl };
};

/**
 * The proposal for the form from the model's answer. Every value passes the same parse the save of
 * the form uses, one field at a time, and a value that parse refuses is left out. A date without a
 * year is completed against `today`, and a phone number becomes the digits the contacts store.
 * Nothing is written.
 */
export const buildProposal = (answer: unknown, today: CalendarMonth): RepostInput => {
  if (!isBody(answer) || !Array.isArray(answer.cabang)) throw readingFailedError();
  const cabangs = objectsOf(answer.cabang);

  const proposal = keepAcceptedLombaFields(lombaBody(answer, cabangs, today));
  const contacts = keepAcceptedContacts(collectContacts(cabangs));
  if (contacts.length > 0) proposal.contacts = contacts;

  const categories = cabangs
    .slice(0, MAX_REPOST_CATEGORIES)
    .map((cabang) => keepAcceptedCabangFields(cabangBody(cabang, today)))
    .filter((category) => category !== null);
  const distinctCategories = withoutDuplicateCabang(categories);
  if (distinctCategories.length > 0) proposal.categories = distinctCategories;
  return proposal;
};
