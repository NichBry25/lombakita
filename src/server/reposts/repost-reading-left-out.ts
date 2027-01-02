// What a read answer holds and the proposal built from it does not, so that staff can be told.

import { isDeepStrictEqual } from "node:util";
import { COMPETITION_AUDIENCE_LABELS, isCompetitionAudience } from "@/lib/competitions/audiences";
import { getCompetitionLocationLabel } from "@/lib/competitions/locations";
import { toDialDigits } from "@/lib/competitions/organizer-contact";
import { getCompetitionTopicLabel } from "@/lib/competitions/topics";
import { formatWib } from "@/lib/dates/date-format";
import { formatRupiah } from "@/lib/finance/payment-display";
import { AI_FILL_WORDS, type FeeBasisSuffix } from "@/lib/language/words/ai-fill-words";
import { REPOST_FORM_WORDS } from "@/lib/language/words/repost-form-words";
import {
  REPOST_CATEGORY_FIELD_LABELS,
  REPOST_FEE_WAVE_FIELD_LABELS,
  REPOST_FIELD_LABELS,
  REPOST_STAGE_FIELD_LABELS,
} from "@/lib/reposts/repost-field-labels";
import { MAX_REPOST_CATEGORIES } from "@/lib/reposts/repost-limits";
import { withoutLinksAndPhoneNumbers } from "@/lib/reposts/repost-prize-text";
import {
  phoneIdentityOf,
  whatsappNumberOf,
} from "@/server/instagram-worker/instagram-caption-comparison";
import { isPromoName } from "@/server/instagram-worker/instagram-promo-accounts";
import { isPromoWebsite } from "@/server/instagram-worker/instagram-promo-site";
import { isBody } from "@/server/reposts/repost-body-readers";
import type { RepostCabangInput } from "@/server/reposts/repost-category-fields";
import type { RepostInput } from "@/server/reposts/repost-fields";
import type { CheckedRepostReading, JudgedStage } from "@/server/reposts/repost-reading-checks";
import type { RepostStageInput } from "@/server/reposts/repost-stages";
import { guidebookIdentityOf } from "@/server/reposts/repost-guidebook-list";
import { repostLinkKey } from "@/server/reposts/repost-link-key";
import { withoutInvisibleCharacters } from "@/server/reposts/repost-printed-links";
import {
  answerStagesOf,
  buildProposal,
  completeDate,
  cutPlaceText,
  cutPrizeText,
  inDayOrder,
  isDayPrinted,
  isUnnamedPrice,
  objectsOf,
  organiserAccountOf,
  positiveIntegerOf,
  postDatesOf,
  printedYearOf,
  proposedCabangOf,
  registrationStartOf,
  repostCabangKeyOf,
  textOf,
  textsOf,
  websiteAddressOf,
  withDotsForHostStars,
  withWebScheme,
  type CalendarMonth,
  type JsonObject,
  type PriceRepair,
  type ProposedCabang,
} from "@/server/reposts/repost-reading-proposal";
import {
  completedStageLineOf,
  stageKeyOf,
  stageLineOf,
  type LeftOutStage,
} from "@/server/reposts/repost-reading-stages";
import {
  cutInstructionsOf,
  readRegistrationWays,
  type RegistrationWay,
  type RegistrationWayKind,
} from "@/server/reposts/repost-registration-way";
import { isCalendarDate, START_OF_DAY_WIB, wibInstant } from "@/server/reposts/repost-wib";

export type LeftOutKind =
  | "refused_field"
  | "refused_lomba_field"
  | "no_real_date"
  | "refused_cabang"
  | "cabang_over_limit"
  | "merged_cabang"
  | "text_rest"
  | "prize_changed"
  | "prize_rest"
  | "prize_left_out"
  | "contact_left_out"
  | "guidebook_left_out"
  | "year_to_check";

const CABANG_DATES = [
  { answerKey: "registration_open", field: "registrationStartDate" },
  { answerKey: "registration_close", field: "registrationEnd" },
  { answerKey: "submission_deadline", field: "submissionDeadline" },
  { answerKey: "result_date", field: "resultAnnouncementDate" },
] as const;

type CabangDate = (typeof CABANG_DATES)[number];

// The fields that hold one date or one link, which a later step can still fill.
type OneValueField = CabangDate["field"] | "registrationUrl";

// Each day of an entry the form shows is YYYY-MM-DD, or the text as printed where it is no real day.

/** The last day of a price, which can also be a month or a day printed alone. */
export type ShownPriceDay = string | { month: number; year: number | null } | { day: number };

/** A price as the form writes it. */
export type ShownPrice = { name: string; amount: number; lastDay: ShownPriceDay | null };

/** A stage as the form writes it, with "" for a cabang the line does not name. */
export type ShownStage = {
  name: string;
  firstDay: string | null;
  lastDay: string | null;
  cabang: string;
};

/** The parts of an entry Isian AI shows in the form, which writes them in its own words. */
export type ShownInForm =
  | { field: "locationCity"; value: string }
  | {
      field: "feeWaves" | "priceName" | "priceDay";
      prices: ShownPrice[];
      feeBasis: FeeBasisSuffix | null;
    }
  | ({ field: "stage" | "stageEnd" } & ShownStage);

/** The fields of the entries Isian AI shows in the form: stages, prices and Tempat. */
export type NotFilledInField = ShownInForm["field"];

/** A stage of the proposal whose first day has a year that staff are to check. */
export type StageWithYearToCheck = Pick<RepostStageInput, "title" | "startDate">;

export type LeftOutEntry = {
  kind: LeftOutKind;
  text: string;
  // The position in the proposal's cabang list, null for an entry of the whole lomba.
  cabangPosition: number | null;
  cabangField?: OneValueField;
  shownInForm?: ShownInForm;
  stageWithYearToCheck?: StageWithYearToCheck;
};

/** One value of a reading that the form is told it could not fill in. */
export type NotFilledIn = ShownInForm & { cabangTitle: string | null };

type CabangEntry = Omit<LeftOutEntry, "cabangPosition">;

const LOMBA_NAME_FIELDS = [
  { field: "title", valueOf: (answer: JsonObject) => textOf(answer.competition_name) },
  { field: "organizerDisplayName", valueOf: (answer: JsonObject) => textOf(answer.organizer_name) },
  { field: "sourceAccount", valueOf: organiserAccountOf },
] as const;

const FEE_STATE_WORDS: Record<string, string> = {
  free: REPOST_FORM_WORDS.id.optionLabels.free,
  stated: REPOST_FORM_WORDS.id.optionLabels.paid,
};

const FEE_BASIS_TEXTS: Record<string, "per orang" | "per tim"> = {
  per_person: "per orang",
  per_team: "per tim",
};

// not_stated names no way, so it has no words.
const REGISTRATION_WAY_WORDS: Record<RegistrationWayKind, string | null> = {
  printed_link: "tautan yang tercetak",
  qr_code: "kode QR",
  this_post: "lewat postingan ini",
  organiser_post: "lewat postingan lain penyelenggara",
  organiser_profile: "tautan di bio atau pesan ke penyelenggara",
  whatsapp: "WhatsApp",
  guidebook: "dijelaskan di dokumen lomba",
  email: "email",
  other: "cara lain",
  not_stated: null,
};

const labelled = (label: string, value: string): string => `${label}: ${value}`;

const entryShownInForm = (
  kind: LeftOutKind,
  label: string,
  value: string,
  shownInForm: ShownInForm,
): CabangEntry => ({ kind, text: labelled(label, value), shownInForm });

/** A YYYY-MM-DD day as the notes for staff write it. */
export const longDateOf = (date: string): string =>
  formatWib(wibInstant(date, START_OF_DAY_WIB), "longDate");

/** An amount as the notes for staff write Rupiah, with a plain space. */
export const rupiahOf = (amount: number): string =>
  formatRupiah(amount, "IDR").replace(/\u00a0/g, " ");

// The numbers of a date whose day and month are given, as in 31/11.
const printedNumbersOf = (parts: unknown): string | null => {
  if (!isBody(parts)) return null;
  const day = positiveIntegerOf(parts.day);
  const month = positiveIntegerOf(parts.month);
  if (day === null || month === null) return null;
  return [day, month, printedYearOf(parts)].filter((number) => number !== null).join("/");
};

const isNoRealDate = (parts: unknown, yearReference: CalendarMonth): boolean =>
  printedNumbersOf(parts) !== null && completeDate(parts, yearReference) === null;

const cabangDateOf = (
  cabang: JsonObject,
  { answerKey, field }: CabangDate,
  yearReference: CalendarMonth,
): string | null => {
  if (field === "registrationStartDate") return registrationStartOf(cabang, yearReference);
  return completeDate(cabang[answerKey], yearReference);
};

const dateTextOf = (
  cabang: JsonObject,
  cabangDate: CabangDate,
  yearReference: CalendarMonth,
): string | null => {
  const date = cabangDateOf(cabang, cabangDate, yearReference);
  return date === null ? printedNumbersOf(cabang[cabangDate.answerKey]) : longDateOf(date);
};

const closeTimeTextOf = (cabang: JsonObject): string | null => {
  const time = textOf(cabang.registration_close_time);
  return time === "" ? null : `pukul ${time}`;
};

const joinedOrNull = (parts: (string | null)[], separator: string): string | null => {
  const given = parts.filter((part) => part !== null && part !== "");
  return given.length === 0 ? null : given.join(separator);
};

const dateEntriesOf = (
  cabangDate: CabangDate,
  cabang: JsonObject,
  kept: RepostCabangInput,
  yearReference: CalendarMonth,
): CabangEntry[] => {
  const { answerKey, field } = cabangDate;
  if (kept[field]) return [];
  const label = REPOST_CATEGORY_FIELD_LABELS[field];
  const parts = cabang[answerKey];
  const date = cabangDateOf(cabang, cabangDate, yearReference);
  const time = field === "registrationEnd" ? closeTimeTextOf(cabang) : null;
  const entries: CabangEntry[] = [];
  if (isNoRealDate(parts, yearReference)) {
    const text = labelled(label, printedNumbersOf(parts) ?? "");
    entries.push({ kind: "no_real_date", text, cabangField: field });
  }
  const dateText = date === null ? null : longDateOf(date);
  const value = joinedOrNull([dateText, time], " ");
  if (value !== null) {
    entries.push({ kind: "refused_field", text: labelled(label, value), cabangField: field });
  }
  return entries;
};

type PriceRow = {
  printedName: string;
  amount: number;
  until: unknown;
  // The last price without a name holds until the close, whatever day is printed on it.
  holdsUntilClose: boolean;
};

const priceRowsOf = (cabang: JsonObject, yearReference: CalendarMonth): PriceRow[] => {
  const waves = objectsOf(cabang.fee_waves).filter((wave) => Number.isInteger(wave.amount_idr));
  const unnamed = waves.filter(isUnnamedPrice);
  const openEnded = inDayOrder(unnamed, (wave) => completeDate(wave.until, yearReference)).at(-1);
  return waves.map((wave) => ({
    printedName: textOf(wave.name),
    amount: wave.amount_idr as number,
    until: wave.until,
    holdsUntilClose: wave === openEnded,
  }));
};

const isFreeOfCharge = (rows: PriceRow[]): boolean => rows.every((row) => row.amount === 0);

const dayTextOf = (day: ShownPriceDay): string => {
  if (typeof day === "string") return isCalendarDate(day) ? longDateOf(day) : day;
  if ("month" in day) return AI_FILL_WORDS.id.monthAlone(day.month, day.year);
  return AI_FILL_WORDS.id.dayAlone(day.day);
};

// The price as the notes for staff write it.
const priceTextOf = (price: ShownPrice): string => {
  const amount = rupiahOf(price.amount);
  const day = price.lastDay === null ? null : dayTextOf(price.lastDay);
  const dated = day === null ? amount : `${amount} sampai ${day}`;
  return price.name === "" ? dated : `${price.name} ${dated}`;
};

const shownPriceOf = (
  { printedName, amount }: Pick<PriceRow, "printedName" | "amount">,
  lastDay: ShownPriceDay | null,
): ShownPrice => ({ name: printedName, amount, lastDay });

// The last day a price prints where it is no calendar date: a month or a day alone, or else its
// numbers.
const unreadPriceDayOf = (until: unknown): ShownPriceDay | null => {
  if (!isBody(until) || !isDayPrinted(until)) return null;
  const day = positiveIntegerOf(until.day);
  const month = positiveIntegerOf(until.month);
  const year = printedYearOf(until);
  if (day === null && month !== null && month <= 12) return { month, year };
  if (month === null && year === null && day !== null && day <= 31) return { day };
  return [day, month, year].filter((number) => number !== null).join("/");
};

// The date of a price row as printed, also one that is no calendar date.
const printedUntilOf = (until: unknown, yearReference: CalendarMonth): ShownPriceDay | null =>
  completeDate(until, yearReference) ?? unreadPriceDayOf(until);

// The open-ended price holds until the close, so only another day of it is worth telling.
const listedPriceOf = (
  row: PriceRow,
  close: string | null,
  yearReference: CalendarMonth,
): ShownPrice => {
  const date = completeDate(row.until, yearReference);
  if (!row.holdsUntilClose) return shownPriceOf(row, printedUntilOf(row.until, yearReference));
  const isClose = date !== null && date === close;
  return shownPriceOf(row, isClose ? null : printedUntilOf(row.until, yearReference));
};

// The field and the label of a price the repair changed, by what it took.
const FIELD_OF_REPAIR = {
  price: { field: "feeWaves", label: REPOST_CATEGORY_FIELD_LABELS.feeWaves },
  name: { field: "priceName", label: REPOST_FEE_WAVE_FIELD_LABELS.name },
  day: { field: "priceDay", label: REPOST_FEE_WAVE_FIELD_LABELS.endsOn },
} as const;

// A repaired price with its name, its amount and its day as the answer printed them.
const repairedPriceOf = (
  { name, amount, until }: PriceRepair,
  yearReference: CalendarMonth,
): ShownPrice => shownPriceOf({ printedName: name, amount }, printedUntilOf(until, yearReference));

const withoutRepeatedTexts = (entries: readonly CabangEntry[]): CabangEntry[] => [
  ...new Map(entries.map((entry) => [entry.text, entry])).values(),
];

const repairEntriesOf = (
  repairs: readonly PriceRepair[],
  yearReference: CalendarMonth,
): CabangEntry[] => {
  const entries = repairs.map((repair) => {
    const price = repairedPriceOf(repair, yearReference);
    const { field, label } = FIELD_OF_REPAIR[repair.taken];
    const shown: ShownInForm = { field, prices: [price], feeBasis: null };
    return entryShownInForm("refused_field", label, priceTextOf(price), shown);
  });
  return withoutRepeatedTexts(entries);
};

// The prices with a last day that is no real day and that no repaired price tells.
const unreadDayEntriesOf = (
  rows: readonly PriceRow[],
  repairs: readonly PriceRepair[],
  yearReference: CalendarMonth,
): CabangEntry[] => {
  const repairedTexts = new Set(
    repairs.map((repair) => priceTextOf(repairedPriceOf(repair, yearReference))),
  );
  const entries = rows.flatMap((row): CabangEntry[] => {
    if (row.holdsUntilClose || completeDate(row.until, yearReference) !== null) return [];
    const lastDay = unreadPriceDayOf(row.until);
    if (lastDay === null) return [];
    const price = shownPriceOf(row, lastDay);
    const text = priceTextOf(price);
    if (repairedTexts.has(text)) return [];
    const shown: ShownInForm = { field: "priceDay", prices: [price], feeBasis: null };
    const label = REPOST_FEE_WAVE_FIELD_LABELS.endsOn;
    return [entryShownInForm("no_real_date", label, text, shown)];
  });
  return withoutRepeatedTexts(entries);
};

const priceEntriesOf = (
  cabang: JsonObject,
  kept: RepostCabangInput,
  repairs: readonly PriceRepair[],
  yearReference: CalendarMonth,
): CabangEntry[] => {
  const rows = priceRowsOf(cabang, yearReference);
  // Free rows say nothing a free cabang does not, unless one of a paid list was taken or changed.
  const isStated = textOf(cabang.fee_state) === "stated";
  if (isFreeOfCharge(rows) && (!isStated || repairs.length === 0)) return [];
  const hasKeptPrices = kept.feeWaves.length > 0;
  if (hasKeptPrices) {
    return [
      ...unreadDayEntriesOf(rows, repairs, yearReference),
      ...repairEntriesOf(repairs, yearReference),
    ];
  }
  const close = completeDate(cabang.registration_close, yearReference);
  const prices = rows.map((row) => listedPriceOf(row, close, yearReference));
  const basis = FEE_BASIS_TEXTS[textOf(cabang.fee_basis)] ?? null;
  const priceTexts = prices.map(priceTextOf).join(", ");
  const value = joinedOrNull([priceTexts, basis], " ") ?? priceTexts;
  const label = REPOST_CATEGORY_FIELD_LABELS.feeWaves;
  const feeBasis: FeeBasisSuffix | null = basis === null ? null : ` ${basis}`;
  const shown: ShownInForm = { field: "feeWaves", prices, feeBasis };
  return [entryShownInForm("refused_field", label, value, shown)];
};

// One person is a size some cabang have anyway, so that a printed 1 says nothing for them.
const teamSizeTextOf = (
  printed: unknown,
  held: number | null,
  isOneImplied: boolean,
): string | null => {
  const size = positiveIntegerOf(printed);
  if (size === null || held !== null) return null;
  return isOneImplied && size === 1 ? null : String(size);
};

const feeStateTextOf = (cabang: JsonObject, kept: RepostCabangInput): string | null => {
  const state = textOf(cabang.fee_state);
  if (kept.feeState !== null || state === "" || state === "not_stated") return null;
  return FEE_STATE_WORDS[state] ?? state;
};

const placeLabelOf = (place: string): string => getCompetitionLocationLabel(place) || place;

const audienceLabelOf = (audience: string): string =>
  isCompetitionAudience(audience) ? COMPETITION_AUDIENCE_LABELS[audience] : audience;

// The values of a list the answer gives and the kept cabang does not hold, each once.
const missingOf = (printed: unknown, held: readonly string[]): string[] => [
  ...new Set(textsOf(printed).filter((value) => value !== "" && !held.includes(value))),
];

const otherFieldEntriesOf = (cabang: JsonObject, kept: RepostCabangInput): CabangEntry[] => {
  const isIndividual = kept.mode === "individual";
  const place = textOf(cabang.location_type);
  const isCityLeftOut = !kept.locationCity;
  const topics = missingOf(cabang.topics, kept.topics).map((topic) =>
    getCompetitionTopicLabel(topic),
  );
  const audience = missingOf(cabang.audience, kept.audience).map(audienceLabelOf);
  const values = [
    { field: "title", value: kept.title ? null : textOf(cabang.competition_title) },
    {
      field: "minTeamSize",
      value: teamSizeTextOf(cabang.team_min, kept.minTeamSize, isIndividual),
    },
    {
      field: "maxTeamSize",
      value: teamSizeTextOf(cabang.team_max, kept.maxTeamSize, isIndividual),
    },
    { field: "feeState", value: feeStateTextOf(cabang, kept) },
    { field: "location", value: kept.location ? null : placeLabelOf(place) },
    { field: "locationCity", value: isCityLeftOut ? textOf(cabang.city) : null },
    {
      field: "registrationUrl",
      value: kept.registrationUrl ? null : textOf(cabang.registration_link),
    },
    { field: "topics", value: topics.join(", ") },
    { field: "audience", value: audience.join(", ") },
  ] as const;
  return values.flatMap(({ field, value }) => {
    if (value === null || value === "") return [];
    const label = REPOST_CATEGORY_FIELD_LABELS[field];
    if (field === "locationCity") {
      return [entryShownInForm("refused_field", label, value, { field, value })];
    }
    const text = labelled(label, value);
    const cabangField = field === "registrationUrl" ? field : undefined;
    return [{ kind: "refused_field" as const, text, cabangField }];
  });
};

const textRestEntriesOf = (cabang: JsonObject, kept: RepostCabangInput): CabangEntry[] => {
  const instructions = textOf(cabang.registration_instructions);
  const keptInstructions = cutInstructionsOf(cabang.registration_instructions) ?? "";
  const place = textOf(cabang.city);
  const placeRest = kept.locationCity ? place.slice(cutPlaceText(place).length).trim() : "";
  const rests = [
    { field: "locationCity", rest: placeRest },
    { field: "description", rest: textOf(cabang.description_rest) },
    { field: "registrationInstructions", rest: instructions.slice(keptInstructions.length).trim() },
  ] as const;
  return rests
    .filter(({ rest }) => rest !== "")
    .map(({ field, rest }) => {
      const label = REPOST_CATEGORY_FIELD_LABELS[field];
      if (field === "locationCity") {
        return entryShownInForm("text_rest", label, rest, { field, value: rest });
      }
      return { kind: "text_rest", text: labelled(label, rest) };
    });
};

// Spaces, characters nobody sees, empty brackets and end marks say nothing of a prize.
const tidiedPrizeText = (text: string): string => {
  const plainText = text.normalize("NFKC");
  return withoutInvisibleCharacters(plainText)
    .replace(/\(\s*\)|\[\s*\]/g, " ")
    .replace(/\s+/g, " ")
    .replace(/[\s.:;,-]+$/, "")
    .trim();
};

const prizeRowTextOf = (row: JsonObject): string =>
  joinedOrNull([textOf(row.title), textOf(row.text)], ": ") ?? "";

const prizeEntriesOf = (cabang: JsonObject, kept: RepostCabangInput): CabangEntry[] => {
  const unmatched = [...(kept.prizes ?? [])];
  return objectsOf(cabang.prizes).flatMap((row): CabangEntry[] => {
    const rowText = prizeRowTextOf(row);
    if (rowText === "") return [];
    const printed = [textOf(row.title), textOf(row.text)];
    const cleaned = printed.map(withoutLinksAndPhoneNumbers);
    const [title, description] = cleaned.map((text) => cutPrizeText(text).trim());
    const heldAt = unmatched.findIndex(
      (held) => held.title === title && held.description === description,
    );
    if (heldAt === -1) return [{ kind: "prize_left_out", text: rowText }];
    unmatched.splice(heldAt, 1);

    const isChanged = cleaned.some(
      (text, index) => tidiedPrizeText(text) !== tidiedPrizeText(printed[index] ?? ""),
    );
    const changed: CabangEntry[] = isChanged ? [{ kind: "prize_changed", text: rowText }] : [];
    const rests = cleaned
      .map((text) => text.slice(cutPrizeText(text).length).trim())
      .filter((rest) => rest !== "");
    return [...changed, ...rests.map((rest) => ({ kind: "prize_rest" as const, text: rest }))];
  });
};

const keptCabangEntriesOf = (
  { category, answerCabang, priceRepairs }: ProposedCabang,
  cabangPosition: number,
  yearReference: CalendarMonth,
): LeftOutEntry[] => {
  const entries = [
    ...CABANG_DATES.flatMap((date) => dateEntriesOf(date, answerCabang, category, yearReference)),
    ...priceEntriesOf(answerCabang, category, priceRepairs, yearReference),
    ...otherFieldEntriesOf(answerCabang, category),
    ...textRestEntriesOf(answerCabang, category),
    ...prizeEntriesOf(answerCabang, category),
  ];
  return entries.map((entry) => ({ ...entry, cabangPosition }));
};

// comparedAs stands for the value where two printings of one meaning must count as the same.
type ComparedValue = { label: string; value: string | null; comparedAs?: string };

const wayTextOf = ({ kind, number }: RegistrationWay): string | null =>
  joinedOrNull([REGISTRATION_WAY_WORDS[kind], number], " ");

// Every row with the date it prints. The site puts the close in place of the date of a last row
// without a name, so that date alone is no difference.
const comparedPriceRowsOf = (cabang: JsonObject, yearReference: CalendarMonth): ComparedValue => {
  const label = REPOST_CATEGORY_FIELD_LABELS.feeWaves;
  const rows = priceRowsOf(cabang, yearReference);
  if (isFreeOfCharge(rows)) return { label, value: null };
  const printed = rows.map((row) => {
    const text = priceTextOf(shownPriceOf(row, printedUntilOf(row.until, yearReference)));
    const comparedText = row.holdsUntilClose ? priceTextOf(shownPriceOf(row, null)) : text;
    return { text, comparedText };
  });
  const value = printed.map(({ text }) => text).join(", ");
  const comparedAs = printed.map(({ comparedText }) => comparedText).join(", ");
  return { label, value, comparedAs };
};

const comparedLinkOf = (link: string): string => {
  const address = withDotsForHostStars(withWebScheme(link));
  return repostLinkKey(address) ?? link;
};

// What a cabang of the answer prints in the fields that do not tell two cabang apart.
const comparedValuesOf = (
  cabang: JsonObject,
  mode: RepostCabangInput["mode"],
  yearReference: CalendarMonth,
): ComparedValue[] => {
  const labels = REPOST_CATEGORY_FIELD_LABELS;
  const dates = CABANG_DATES.map((cabangDate) => {
    const date = dateTextOf(cabang, cabangDate, yearReference);
    const time = cabangDate.field === "registrationEnd" ? closeTimeTextOf(cabang) : null;
    return { label: labels[cabangDate.field], value: joinedOrNull([date, time], " ") };
  });
  const place = textOf(cabang.location_type);
  const instructions = textOf(cabang.registration_instructions);
  const ways = readRegistrationWays(cabang.registration_ways).map(wayTextOf);
  const isIndividual = mode === "individual";
  // Individu/Tim holds 1 as its smallest size.
  const smallestTeam = teamSizeTextOf(cabang.team_min, null, isIndividual || mode === "both");
  const largestTeam = teamSizeTextOf(cabang.team_max, null, isIndividual);
  const priceRows = priceRowsOf(cabang, yearReference);
  const isFreeByItsRows = priceRows.length > 0 && isFreeOfCharge(priceRows);
  const feeBasis = isFreeByItsRows ? null : (FEE_BASIS_TEXTS[textOf(cabang.fee_basis)] ?? null);
  const registrationLink = textOf(cabang.registration_link);
  const topics = textsOf(cabang.topics).map((topic) => getCompetitionTopicLabel(topic));
  const description = [textOf(cabang.description), textOf(cabang.description_rest)];
  return [
    ...dates,
    { label: labels.location, value: place === "" ? null : placeLabelOf(place) },
    { label: labels.locationCity, value: joinedOrNull([textOf(cabang.city)], "") },
    {
      label: labels.prizes,
      value: joinedOrNull(objectsOf(cabang.prizes).map(prizeRowTextOf), ", "),
    },
    { label: labels.topics, value: joinedOrNull(topics, ", ") },
    { label: labels.description, value: joinedOrNull(description, " ") },
    { label: labels.registrationInstructions, value: instructions },
    // The form has no field for the ways, which belong to how a candidate registers.
    { label: labels.registrationInstructions, value: joinedOrNull(ways, ", ") },
    { label: labels.minTeamSize, value: smallestTeam },
    { label: labels.maxTeamSize, value: largestTeam },
    comparedPriceRowsOf(cabang, yearReference),
    { label: labels.feeBasis, value: feeBasis },
    {
      label: labels.registrationUrl,
      value: registrationLink,
      comparedAs: comparedLinkOf(registrationLink),
    },
  ];
};

/** The name of a cabang of the answer, or its number in the answer when it has none. */
export const cabangNameOf = (cabang: JsonObject, index: number): string =>
  textOf(cabang.competition_title) || `Cabang ${index + 1}`;

const comparedTextOf = (compared: ComparedValue | undefined): string | null | undefined =>
  compared?.comparedAs ?? compared?.value;

// Two cabang with one key have one Jenis, so mode holds for both.
const mergedTextOf = (
  name: string,
  merged: JsonObject,
  kept: JsonObject,
  mode: RepostCabangInput["mode"],
  yearReference: CalendarMonth,
): string => {
  const keptValues = comparedValuesOf(kept, mode, yearReference);
  const mergedValues = comparedValuesOf(merged, mode, yearReference);
  const differing = mergedValues.flatMap((compared, index) => {
    const { label, value } = compared;
    if (value === null || value === "") return [];
    if (comparedTextOf(compared) === comparedTextOf(keptValues[index])) return [];
    return [labelled(label, value)];
  });
  return differing.length === 0 ? name : `${name} (${differing.join("; ")})`;
};

const droppedCabangEntryOf = (
  cabang: JsonObject,
  index: number,
  kept: ProposedCabang[],
  yearReference: CalendarMonth,
): LeftOutEntry => {
  const name = cabangNameOf(cabang, index);
  if (index >= MAX_REPOST_CATEGORIES) {
    return { kind: "cabang_over_limit", text: name, cabangPosition: null };
  }
  const [alone] = proposedCabangOf([cabang], yearReference);
  if (alone === undefined) return { kind: "refused_cabang", text: name, cabangPosition: null };

  const key = repostCabangKeyOf(alone.category);
  const cabangPosition = kept.findIndex((entry) => repostCabangKeyOf(entry.category) === key);
  const keptAnswer = kept[cabangPosition]?.answerCabang ?? {};
  const text = mergedTextOf(name, cabang, keptAnswer, alone.category.mode, yearReference);
  return { kind: "merged_cabang", text, cabangPosition };
};

const droppedCabangEntriesOf = (
  answerCabang: JsonObject[],
  kept: ProposedCabang[],
  yearReference: CalendarMonth,
): LeftOutEntry[] =>
  answerCabang.flatMap((cabang, index) => {
    if (kept.some((entry) => entry.answerCabang === cabang)) return [];
    return [droppedCabangEntryOf(cabang, index, kept, yearReference)];
  });

const lombaEntriesOf = (answer: JsonObject, proposal: RepostInput): LeftOutEntry[] =>
  LOMBA_NAME_FIELDS.flatMap(({ field, valueOf }) => {
    const value = valueOf(answer);
    if (value === "" || proposal[field] !== undefined || isPromoName(value)) return [];
    const text = labelled(REPOST_FIELD_LABELS[field], value);
    return [{ kind: "refused_lomba_field", text, cabangPosition: null }];
  });

// True when the address is the registration link or a guidebook link of the proposal.
const isLinkOfAnotherField = (address: string, proposal: RepostInput): boolean => {
  const key = repostLinkKey(address);
  if (key === null) return false;
  const cabangLinks = (proposal.categories ?? []).flatMap((cabang) => [
    cabang.registrationUrl,
    cabang.guidebookUrl,
  ]);
  const guidebookLinks = (proposal.guidebooks ?? []).map((guidebook) => guidebook.url);
  return [...cabangLinks, ...guidebookLinks].some(
    (link) => typeof link === "string" && repostLinkKey(link) === key,
  );
};

// True when a contact of the proposal holds the number the address opens a WhatsApp chat with.
const isChatOfAContact = (address: string, proposal: RepostInput): boolean => {
  const number = whatsappNumberOf(address);
  if (number === null) return false;
  const chat = phoneIdentityOf(number);
  return (proposal.contacts ?? []).some(
    ({ phone }) => typeof phone === "string" && phoneIdentityOf(phone) === chat,
  );
};

// A website of a promo account is not worth telling, and one another field holds is not lost.
const leftOutWebsiteEntriesOf = (answer: JsonObject, proposal: RepostInput): LeftOutEntry[] => {
  const value = withDotsForHostStars(textOf(answer.organizer_website));
  if (value === "" || isPromoName(value) || isPromoWebsite(value)) return [];
  if (proposal.organizerWebsiteUrl !== undefined) return [];
  const address = websiteAddressOf(value);
  if (isLinkOfAnotherField(address, proposal) || isChatOfAContact(address, proposal)) return [];
  const text = labelled(REPOST_FIELD_LABELS.organizerWebsiteUrl, value);
  return [{ kind: "refused_lomba_field", text, cabangPosition: null }];
};

const awardingDateEntriesOf = (
  answer: JsonObject,
  yearReference: CalendarMonth,
): LeftOutEntry[] => {
  const parts = answer.awarding_date;
  if (!isNoRealDate(parts, yearReference)) return [];
  const text = labelled(REPOST_FIELD_LABELS.awardingDate, printedNumbersOf(parts) ?? "");
  return [{ kind: "no_real_date", text, cabangPosition: null }];
};

const STAGE_ENTRY_KINDS: Record<LeftOutStage["reason"], LeftOutKind> = {
  refused: "refused_field",
  over_limit: "refused_field",
  no_day: "no_real_date",
  no_last_day: "no_real_date",
};

// A stage line as the notes for staff write it, without its empty parts.
const stageTextOf = (line: string, categories: readonly RepostCabangInput[]): string => {
  const titles = categories.map((category) => category.title);
  const { name, firstDay, lastDay, cabang } = stageLineOf(line, titles);
  return joinedOrNull([name, firstDay, lastDay, cabang], " · ") ?? "";
};

const stageEntryOf = (
  { line, reason }: LeftOutStage,
  categories: readonly RepostCabangInput[],
  yearReference: CalendarMonth,
): LeftOutEntry => {
  const isLastDay = reason === "no_last_day";
  const label = isLastDay ? REPOST_STAGE_FIELD_LABELS.endDate : REPOST_FORM_WORDS.id.stages.heading;
  const postDates = postDatesOf(yearReference);
  const { name, firstDay, lastDay, cabang } = completedStageLineOf(line, categories, postDates);
  const shown: ShownInForm = {
    field: isLastDay ? "stageEnd" : "stage",
    name,
    firstDay: firstDay || null,
    lastDay: lastDay || null,
    cabang,
  };
  const text = stageTextOf(line, categories);
  const entry = entryShownInForm(STAGE_ENTRY_KINDS[reason], label, text, shown);
  return { ...entry, cabangPosition: null };
};

const yearToCheckEntryOf = ({ title, startDate }: RepostStageInput): LeftOutEntry => ({
  kind: "year_to_check",
  text: `${title}, ${longDateOf(startDate)}`,
  cabangPosition: null,
  stageWithYearToCheck: { title, startDate },
});

// A disputed stage is shown by its check, and one the poster settled has no year left to check.
const undisputedStagesOf = (
  stages: readonly RepostStageInput[],
  judgedStages: readonly JudgedStage[],
): RepostStageInput[] => {
  const disputed = judgedStages.filter(({ checks }) => checks.length > 0);
  const disputedKeys = new Set(disputed.map(({ stage }) => stageKeyOf(stage)));
  return stages.filter((stage) => !disputedKeys.has(stageKeyOf(stage)));
};

// A contact is held by its number, and by its name when the post prints none.
const isHeldContact = (contact: JsonObject, proposal: RepostInput): boolean => {
  const name = textOf(contact.name).toLowerCase();
  const printedPhone = textOf(contact.phone);
  const phone = toDialDigits(printedPhone);
  return (proposal.contacts ?? []).some((held) => {
    if (printedPhone === "") return held.name.toLowerCase() === name;
    return phone !== null && held.phone === phone;
  });
};

const contactEntriesOf = (answerCabang: JsonObject[], proposal: RepostInput): LeftOutEntry[] => {
  const texts = answerCabang
    .flatMap((cabang) => objectsOf(cabang.contacts))
    .filter((contact) => !isPromoName(textOf(contact.name)) && !isHeldContact(contact, proposal))
    .map((contact) => joinedOrNull([textOf(contact.name), textOf(contact.phone)], " "))
    .filter((text) => text !== null);
  return [...new Set(texts)].map((text) => ({
    kind: "contact_left_out",
    text,
    cabangPosition: null,
  }));
};

// A guidebook line reads "name | link".
const guidebookTargetOf = (line: string): string => line.slice(line.lastIndexOf("|") + 1).trim();

const guidebookEntriesOf = (answer: JsonObject, proposal: RepostInput): LeftOutEntry[] => {
  const held = new Set((proposal.guidebooks ?? []).map(guidebookIdentityOf));
  const lines = textsOf(answer.guidebooks)
    .map((line) => line.trim())
    .filter((line) => {
      if (line === "") return false;
      const target = withDotsForHostStars(guidebookTargetOf(line));
      const identity = guidebookIdentityOf({ url: withWebScheme(target), fileId: null });
      return !held.has(identity) && !isPromoWebsite(target);
    });
  return [...new Set(lines)].map((text) => ({
    kind: "guidebook_left_out",
    text,
    cabangPosition: null,
  }));
};

/** What the checked reading of an answer holds about its stages. */
type CheckedStages = Pick<CheckedRepostReading, "stagesLeftOut" | "judgedStages">;

/**
 * Each value the answer gives that the proposal built from it does not hold, each text the reading
 * cut or cleaned, and each stage of that proposal whose year is to be checked and that no check of
 * the reading disputes, with an entry for each stage the reading left out. A date without a year is
 * completed against `yearReference`. The answer is not changed.
 */
export const readingLeftOutOf = (
  answer: unknown,
  yearReference: CalendarMonth,
  { stagesLeftOut = [], judgedStages = [] }: CheckedStages = {},
): LeftOutEntry[] => {
  const proposal = buildProposal(answer, yearReference);
  if (!isBody(answer)) return [];
  const answerCabang = objectsOf(answer.cabang);
  const kept = proposedCabangOf(answerCabang, yearReference);
  const categories = proposal.categories ?? [];
  const stages = answerStagesOf(answer, categories, yearReference);
  const stageEntries = [...stages.leftOut, ...stagesLeftOut].map((stage) =>
    stageEntryOf(stage, categories, yearReference),
  );
  return [
    ...lombaEntriesOf(answer, proposal),
    ...leftOutWebsiteEntriesOf(answer, proposal),
    ...awardingDateEntriesOf(answer, yearReference),
    ...kept.flatMap((cabang, position) => keptCabangEntriesOf(cabang, position, yearReference)),
    ...droppedCabangEntriesOf(answerCabang, kept, yearReference),
    ...stageEntries,
    ...undisputedStagesOf(stages.yearToCheck, judgedStages).map(yearToCheckEntryOf),
    ...contactEntriesOf(answerCabang, proposal),
    ...guidebookEntriesOf(answer, proposal),
  ];
};

/**
 * The entries the form shows, each with the title of its cabang when the proposal has more than
 * one.
 */
export const notFilledInOf = (
  entries: readonly LeftOutEntry[],
  cabang: readonly RepostCabangInput[],
): NotFilledIn[] =>
  entries.flatMap(({ shownInForm, cabangPosition }) => {
    if (shownInForm === undefined) return [];
    const isOfOneCabang = cabangPosition !== null && cabang.length > 1;
    const cabangTitle = isOfOneCabang ? (cabang[cabangPosition]?.title ?? null) : null;
    return [{ ...shownInForm, cabangTitle }];
  });

/** The stages of the entries whose year is to be checked. */
export const stagesWithYearToCheckOf = (entries: readonly LeftOutEntry[]): StageWithYearToCheck[] =>
  entries.flatMap(({ stageWithYearToCheck }) => stageWithYearToCheck ?? []);

/**
 * The entries without those about a date or link that the poster's value filled: one the draft's
 * cabang list holds and the reading's cabang list does not. Both lists are in the proposal's order.
 */
export const leftOutUnlessPosterFilled = (
  entries: readonly LeftOutEntry[],
  draftCabang: readonly RepostCabangInput[],
  readCabang: readonly RepostCabangInput[],
): LeftOutEntry[] =>
  entries.filter(({ cabangPosition, cabangField }) => {
    if (cabangPosition === null || cabangField === undefined) return true;
    const inDraft = draftCabang[cabangPosition]?.[cabangField];
    if (!inDraft) return true;
    return isDeepStrictEqual(inDraft, readCabang[cabangPosition]?.[cabangField]);
  });
