import { MAX_REPOST_STAGES } from "@/lib/reposts/repost-limits";
import { normalizeSearchText } from "@/lib/text/search-match";
import { awardingOrderBreakOf } from "@/server/reposts/repost-awarding-order";
import { isBody } from "@/server/reposts/repost-body-readers";
import type { RepostCabangInput } from "@/server/reposts/repost-category-fields";
import { repostLinkKey } from "@/server/reposts/repost-link-key";
import {
  buildProposal,
  completeDate,
  objectsOf,
  openingDateForClose,
  postDatesOf,
  printedYearOf,
  proposedCabangOf,
  textOf,
  textsOf,
  tidyText,
  withDotsForHostStars,
  withGivenSiteAsRegistrationLink,
  withWebScheme,
  type CalendarMonth,
  type ProposedCabang,
  type RepostProposal,
} from "@/server/reposts/repost-reading-proposal";
import {
  firstStageDayOf,
  holdsAsWholeWords,
  nameOfParts,
  stageLineOf,
  stagesWithCabangOf,
  wordsOf,
  type LeftOutStage,
  type StageWithCabang,
} from "@/server/reposts/repost-reading-stages";
import type { RepostStageInput } from "@/server/reposts/repost-stages";
import { isCalendarDate, sameDayYearsLater } from "@/server/reposts/repost-wib";

export type ReadingSource = "poster" | "caption" | "document" | "website";
export type ReadingCheckReason =
  | "sources_differ"
  | "not_stated"
  | "qr_only"
  | "words_only"
  | "date_before_close"
  | "named_after_event"
  | "awarding_out_of_order";
export type ReadingCheckField =
  | "competition_title"
  | "registration_open"
  | "registration_close"
  | "submission_deadline"
  | "event_start"
  | "event_end"
  | "result_date"
  | "location"
  | "fee"
  | "prize_total"
  | "prize_first"
  | "registration_link"
  | "guidebook_link"
  | "awarding_date"
  | "stage";
export type ReadingCheckCandidate = { source: ReadingSource | null; value: string };
export type ReadingCheck = {
  field: ReadingCheckField;
  // The position in the proposal's cabang list of the cabang the field belongs to, null for a field
  // of the whole lomba and for a cabang field that holds for every cabang.
  cabangIndex: number | null;
  cabangLabel: string | null;
  // The name of the stage a check on the stage field speaks of, as the answer wrote it.
  stageName?: string;
  reason: ReadingCheckReason;
  candidates: ReadingCheckCandidate[];
  suggestion: string | null;
};
export type ReadingLine = {
  kind: "differ" | "qr_only" | "words_only";
  field: ReadingCheckField;
  cabang: string;
  candidates: ReadingCheckCandidate[];
};

const READING_SOURCES: readonly string[] = ["poster", "caption", "document", "website"];
const LINE_KINDS: readonly string[] = ["differ", "qr_only", "words_only", "cut_off"];
const LINE_FIELD_NAMES: readonly string[] = [
  "competition_title",
  "registration_open",
  "registration_close",
  "submission_deadline",
  "event_start",
  "event_end",
  "result_date",
  "location_type",
  "city",
  "fee",
  "prize_total",
  "prize_first",
  "registration_link",
  "guidebook_link",
  "stage",
];
const DATE_FIELDS: readonly ReadingCheckField[] = [
  "registration_open",
  "registration_close",
  "submission_deadline",
  "event_start",
  "event_end",
  "result_date",
  "stage",
];
const MONEY_FIELDS: readonly ReadingCheckField[] = ["fee", "prize_total", "prize_first"];
const LINK_FIELDS: readonly ReadingCheckField[] = ["registration_link", "guidebook_link"];
const PRIZE_FIELDS: readonly ReadingCheckField[] = ["prize_total", "prize_first"];

type ParsedLineKind = "differ" | "qr_only" | "words_only" | "cut_off";

export type ParsedReadingCheckLine = {
  kind: ParsedLineKind;
  field: string;
  cabang: string;
  values: Array<{ source: string; value: string }>;
};

const valuesOfPairs = (text: string): ParsedReadingCheckLine["values"] =>
  text.split(";").flatMap((pair) => {
    const colon = pair.indexOf(":");
    if (colon === -1) return [];
    const source = pair.slice(0, colon).trim().toLowerCase();
    const value = pair.slice(colon + 1).trim();
    return source === "" || value === "" ? [] : [{ source, value }];
  });

const isLineKind = (kind: string): kind is ParsedLineKind => LINE_KINDS.includes(kind);

const withoutEmptyEnd = (parts: readonly string[]): string[] => {
  const said = [...parts];
  while (said.length > 0 && said.at(-1)!.trim() === "") said.pop();
  return said;
};

type NamedValues = Pick<ParsedReadingCheckLine, "cabang" | "values">;

const cabangAndValuesOf = ([cabang = "", ...values]: readonly string[]): NamedValues => ({
  cabang: cabang.trim(),
  values: valuesOfPairs(values.join("|")),
});

// A line on a stage names the stage where every other line names a cabang. That name may hold bars,
// so it is everything in front of the part with the values.
const stageNameAndValuesOf = (parts: readonly string[]): NamedValues => {
  const values = parts.length > 1 ? valuesOfPairs(parts.at(-1)!) : [];
  const nameParts = values.length > 0 ? parts.slice(0, -1) : parts;
  return { cabang: nameOfParts(nameParts.map((part) => part.trim())), values };
};

/** One line of the model's reading_checks, or null when it is not one of the four forms. */
export const parseReadingCheckLine = (line: string): ParsedReadingCheckLine | null => {
  const parts = line.split("|");
  if (parts.length < 4) return null;
  const kind = (parts[0] ?? "").trim().toLowerCase();
  const field = (parts[1] ?? "").trim().toLowerCase();
  if (!isLineKind(kind)) return null;
  if (kind !== "cut_off" && !LINE_FIELD_NAMES.includes(field)) return null;
  const afterField = withoutEmptyEnd(parts).slice(2);
  const readRest = field === "stage" ? stageNameAndValuesOf : cabangAndValuesOf;
  return { kind, field, ...readRest(afterField) };
};

// A price printed with a decimal part of zeros, such as Rp 75.000,00, is the same whole rupiah.
const ZERO_DECIMALS = /(?<=\d)[.,]00(?!\d)/g;
const FEE_BASIS_WORDS = /\bper\s+(orang|tim)\b/gi;

const digitRunsOf = (value: string): string => {
  const withoutZeroDecimals = value.replace(ZERO_DECIMALS, "");
  const withoutThousandsMarks = withoutZeroDecimals.replace(/(?<=\d)[.,](?=\d)/g, "");
  return (withoutThousandsMarks.match(/\d+/g) ?? []).join(",");
};

const tidiedValueOf = (field: ReadingCheckField, value: string): string => {
  if (MONEY_FIELDS.includes(field)) return digitRunsOf(value);
  if (field === "location") return tidyText(value).replace(/^kota /, "");
  if (field === "competition_title") return tidyText(value);
  if (LINK_FIELDS.includes(field)) return repostLinkKey(withWebScheme(value)) ?? tidyText(value);
  return value;
};

/** The fee bases a value names, orang or tim, sorted and joined, or "" when it names none. */
const feeBasesOf = (value: string): string => {
  const matches = [...value.matchAll(FEE_BASIS_WORDS)];
  const words = matches.map((match) => (match[1] ?? "").toLowerCase());
  return [...new Set(words)].sort().join(",");
};

// A source that prints no basis is silent on it, which is no disagreement.
const statedFeeBasesAgree = (values: string[]): boolean => {
  const stated = values.map(feeBasesOf).filter((bases) => bases !== "");
  return stated.every((bases) => bases === stated[0]);
};

/**
 * True when every value is the same as the first once tidied the way its field is compared, and,
 * for a fee, when the values that name a basis name the same one.
 */
export const valuesAgreeAfterTidying = (field: ReadingCheckField, values: string[]): boolean => {
  const tidied = values.map((value) => tidiedValueOf(field, value));
  const tidiedAgree = tidied.every((value) => value === tidied[0]);
  if (field !== "fee") return tidiedAgree;
  return tidiedAgree && statedFeeBasesAgree(values);
};

const lineFieldOf = (name: string): ReadingCheckField =>
  name === "location_type" || name === "city" ? "location" : (name as ReadingCheckField);

const isSentSource = (source: string, sentSources: readonly ReadingSource[]): boolean =>
  READING_SOURCES.includes(source) && (sentSources as readonly string[]).includes(source);

const PRINTED_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

// closeDate is given for an opening date only, and null leaves every date in its completed year.
const dateValueOf = (
  value: string,
  yearReference: CalendarMonth,
  closeDate: string | null,
): string => {
  const match = PRINTED_DATE.exec(value);
  if (match === null) return value;
  const parts = { year: Number(match[1]), month: Number(match[2]), day: Number(match[3]) };
  const date = completeDate(parts, yearReference);
  return date === null ? value : openingDateForClose(date, parts, closeDate);
};

/** A written day of a line with its year completed, or the text itself when it is no date. */
export const completedDayOf = (value: string, yearReference: CalendarMonth): string =>
  dateValueOf(value, yearReference, null);

// A day of a stage takes its year as the day of the stage line it disputes does.
const stageDayValueOf = (
  value: string,
  yearReference: CalendarMonth,
  stageCabang: readonly RepostCabangInput[],
): string => {
  const day = firstStageDayOf(value, stageCabang, postDatesOf(yearReference));
  return day ?? value;
};

type CandidateDates = {
  yearReference: CalendarMonth;
  closeDate: string | null;
  stageCabang: readonly RepostCabangInput[];
};

const candidateValueOf = (
  field: ReadingCheckField,
  value: string,
  { yearReference, closeDate, stageCabang }: CandidateDates,
): string => {
  if (!DATE_FIELDS.includes(field)) return value;
  if (field === "stage") return stageDayValueOf(value, yearReference, stageCabang);
  return dateValueOf(value, yearReference, closeDate);
};

const candidatesOfLine = (
  parsed: ParsedReadingCheckLine,
  field: ReadingCheckField,
  sentSources: readonly ReadingSource[],
  dates: CandidateDates,
): ReadingCheckCandidate[] =>
  parsed.values
    .filter((pair) => isSentSource(pair.source, sentSources))
    .map((pair) => ({
      source: pair.source as ReadingSource,
      value: candidateValueOf(field, pair.value, dates),
    }));

// The cabang the days of a line on a stage are completed against: those of the one stage of the
// answer the line is about, else every cabang.
const cabangOfDisputedStage = (
  { cabang: stageName, values }: ParsedReadingCheckLine,
  yearReference: CalendarMonth,
  { stageCabang = [], stageLines = [], lombaName = "" }: LineContext,
): readonly RepostCabangInput[] => {
  const lomba = { categories: stageCabang, lombaName };
  const stages = stagesWithCabangOf(stageLines, lomba, postDatesOf(yearReference));
  const writtenCabang = stageLines.map((line) => stageLineOf(line).cabang);
  const cabangNames = [...stageCabang.map((cabang) => cabang.title), ...writtenCabang];
  const fitting = stages.filter(({ stage }) => isStageNamed(stageName, stage.title, cabangNames));
  const holdsAValue = ({ stage, judged }: StageWithCabang): boolean => {
    const days = values.map(({ value }) => stageDayValueOf(value, yearReference, judged));
    return days.includes(stage.startDate) || days.includes(stage.endDate ?? "");
  };
  const meant = fitting.length > 1 ? fitting.filter(holdsAValue) : fitting;
  const [only] = meant;
  return meant.length === 1 && only ? only.judged : stageCabang;
};

const lineOf = (
  parsed: ParsedReadingCheckLine,
  sentSources: readonly ReadingSource[],
  yearReference: CalendarMonth,
  closeDate: string | null = null,
  context: LineContext = NO_LINE_CONTEXT,
): ReadingLine | null => {
  if (parsed.kind === "cut_off") return null;
  const field = lineFieldOf(parsed.field);
  const stageCabang =
    field === "stage" ? cabangOfDisputedStage(parsed, yearReference, context) : [];
  const dates = { yearReference, closeDate, stageCabang };
  const candidates = candidatesOfLine(parsed, field, sentSources, dates);
  const { kind, cabang } = parsed;
  if (kind === "differ") {
    if (candidates.length < 2) return null;
    const values = candidates.map((candidate) => candidate.value);
    return valuesAgreeOnLine(parsed, values, context) ? null : { kind, field, cabang, candidates };
  }
  if (kind === "qr_only") {
    return LINK_FIELDS.includes(field) ? { kind, field, cabang, candidates: [] } : null;
  }
  const isPrizeWithWords = PRIZE_FIELDS.includes(field) && candidates.length > 0;
  return isPrizeWithWords ? { kind, field, cabang, candidates } : null;
};

const checkLinesOf = (answer: unknown): string[] => {
  if (!isBody(answer) || !Array.isArray(answer.reading_checks)) return [];
  return answer.reading_checks.filter((item): item is string => typeof item === "string");
};

/**
 * What the lines of a reading are judged against. titles and closeDates are those of each cabang,
 * both lists in the same order.
 */
export type LineContext = {
  titles: readonly string[];
  closeDates: readonly (string | null)[];
  // The cabang a day of a stage is judged against; without them it keeps its completed year.
  stageCabang?: readonly RepostCabangInput[];
  // The stage lines of the answer and the name of its lomba, which say what cabang a disputed stage
  // belongs to.
  stageLines?: readonly string[];
  lombaName?: string;
  // The city the answer gives for each cabang, in the order of titles. Given only where such a city
  // settles a line on shorter printings of it.
  answeredCities?: readonly string[];
  // True where two links of a line count as the same when one writes a star for a dot of its host.
  readsHostStarsAsDots?: boolean;
};

const NO_LINE_CONTEXT: LineContext = { titles: [], closeDates: [] };

// A place is split at commas, brackets and a dash with a space on each side.
const PLACE_PART_BREAK = /[,()[\]]|\s\p{Pd}\s/u;
type KindOfPlace = "kota" | "kabupaten";
// The words in front of a name that say which kind of place carries it.
const KIND_SAID_BY_WORD: ReadonlyMap<string, KindOfPlace> = new Map([
  ["kota", "kota"],
  ["kabupaten", "kabupaten"],
  ["kab", "kabupaten"],
]);
const POSTAL_CODE = /^\d{5}$/;
const AREAS_OF_JAKARTA: ReadonlySet<string> = new Set([
  "selatan",
  "utara",
  "barat",
  "timur",
  "pusat",
]);
const STREET_WORDS: ReadonlySet<string> = new Set(["jl", "jln", "jalan"]);

// The words of one part of a place, without a postal code behind them.
const placeWordsOf = (part: string): string[] => {
  const words = wordsOf(part);
  if (POSTAL_CODE.test(words.at(-1) ?? "")) words.pop();
  return words;
};

// The words of a part that say which place it is, without a kota or kabupaten in front of them.
const placeNameOf = (words: readonly string[]): string[] => {
  const nameStart = words.findIndex((word) => !KIND_SAID_BY_WORD.has(word));
  return nameStart === -1 ? [] : words.slice(nameStart);
};

const placePartsOf = (place: string): string[][] =>
  place
    .split(PLACE_PART_BREAK)
    .map(placeWordsOf)
    .filter((words) => placeNameOf(words).length > 0);

// The kind the word in front of the last nameLength words says, if it says one.
const kindInFrontOf = (words: readonly string[], nameLength: number): KindOfPlace | undefined =>
  KIND_SAID_BY_WORD.get(words.at(-nameLength - 1) ?? "");

// True when two parts say kota and kabupaten in front of the same name.
const sayOtherKindsOfOneName = (part: readonly string[], otherPart: readonly string[]): boolean => {
  const names = [placeNameOf(part), placeNameOf(otherPart)];
  const [shorter = [], longer = []] = names.sort((one, other) => one.length - other.length);
  if (longer.slice(-shorter.length).join(" ") !== shorter.join(" ")) return false;
  const kind = kindInFrontOf(part, shorter.length);
  const otherKind = kindInFrontOf(otherPart, shorter.length);
  return kind !== undefined && otherKind !== undefined && kind !== otherKind;
};

// cityPart is one part of the answered city, valuePart one part of a value of a line.
const placePartsAgree = (
  cityPart: readonly string[],
  valuePart: readonly string[],
  isLastCityPart: boolean,
): boolean => {
  if (sayOtherKindsOfOneName(cityPart, valuePart)) return false;
  const cityName = placeNameOf(cityPart);
  const valueName = placeNameOf(valuePart);
  const value = valueName.join(" ");
  if (cityName.join(" ") === value) return true;
  const [first = "", second = ""] = cityName;
  const isAreaOfJakarta =
    cityName.length === 2 && first === "jakarta" && AREAS_OF_JAKARTA.has(second);
  if (isAreaOfJakarta && value === "jakarta") return true;
  const endsWithValue = cityName.slice(-valueName.length).join(" ") === value;
  return isLastCityPart && endsWithValue && !STREET_WORDS.has(first);
};

const isSameName = (part: readonly string[], otherPart: readonly string[]): boolean =>
  placeNameOf(part).join(" ") === placeNameOf(otherPart).join(" ");

// True when the values of a line themselves give one name as kota and as kabupaten, which no city of
// the answer settles. A longer name that ends with a town, such as a venue, is another name.
const giveOneNameBothKinds = (values: readonly string[]): boolean => {
  const parts = values.flatMap(placePartsOf);
  return parts.some((part) =>
    parts.some((other) => isSameName(part, other) && sayOtherKindsOfOneName(part, other)),
  );
};

// True when each part of the value agrees with a part of the city, in any order.
const holdsPlace = (city: string, value: string): boolean => {
  const cityParts = placePartsOf(city);
  const valueParts = placePartsOf(value);
  const isInCity = (valuePart: string[]): boolean =>
    cityParts.some((cityPart, at) =>
      placePartsAgree(cityPart, valuePart, at === cityParts.length - 1),
    );
  return valueParts.length > 0 && valueParts.every(isInCity);
};

const valuesAgreeOnLine = (
  { field: lineField, cabang }: ParsedReadingCheckLine,
  values: string[],
  { titles, answeredCities, readsHostStarsAsDots }: LineContext,
): boolean => {
  if (answeredCities !== undefined && lineField === "city") {
    const index = cabangIndexOf(titles, cabang);
    const ofLine = index === null ? answeredCities : [answeredCities[index] ?? ""];
    const concerned = ofLine.filter((city) => city !== "");
    if (concerned.length > 0) {
      if (giveOneNameBothKinds(values)) return false;
      return concerned.every((city) => values.every((value) => holdsPlace(city, value)));
    }
  }
  const field = lineFieldOf(lineField);
  const isLinkWithStars = readsHostStarsAsDots && LINK_FIELDS.includes(field);
  const judgedValues = isLinkWithStars ? values.map(withDotsForHostStars) : values;
  return valuesAgreeAfterTidying(field, judgedValues);
};

// keepOneCheckPerTarget keeps the first of two lines on one cabang, so a draft takes no later one.
const firstLineOfEachCabang = (
  titles: readonly string[],
  lines: readonly ReadingLine[],
): ReadingLine[] => {
  const targets = lines.map((line) => cabangIndexOf(titles, line.cabang));
  return lines.filter((_, at) => targets.indexOf(targets[at]!) === at);
};

// The date a draft takes from one line, as withPosterValuesAsDefault reads it, or null.
const posterDateOf = (line: ReadingLine): string | null => {
  const ofPoster = line.candidates.find((candidate) => candidate.source === "poster");
  return ofPoster && isCalendarDate(ofPoster.value) ? ofPoster.value : null;
};

// The close a draft takes for one cabang where the sources differ on it: the poster's date of the
// last line that gives one, because each line writes over the one before, else the latest any source
// gives. Null when no line concerns the cabang.
const disputedCloseOf = (
  titles: readonly string[],
  position: number,
  closeLines: readonly ReadingLine[],
): string | null => {
  const concerningLines = closeLines.filter((line) => {
    const index = cabangIndexOf(titles, line.cabang);
    return index === null || index === position;
  });
  const posterDates = concerningLines.map(posterDateOf).filter((date) => date !== null);
  const lastPosterDate = posterDates.at(-1);
  if (lastPosterDate !== undefined) return lastPosterDate;
  const dates = concerningLines
    .flatMap((line) => line.candidates)
    .map((candidate) => candidate.value)
    .filter(isCalendarDate);
  return dates.sort().at(-1) ?? null;
};

// The close an opening date is judged against: that of the cabang its line names, or the earliest of
// all cabang for a line of the whole post.
const closeDateForOpeningLine = (
  cabang: string,
  { titles, closeDates }: LineContext,
  closeLines: readonly ReadingLine[],
): string | null => {
  const takenLines = firstLineOfEachCabang(titles, closeLines);
  const closes = closeDates.map(
    (closeDate, position) => disputedCloseOf(titles, position, takenLines) ?? closeDate,
  );
  const index = cabangIndexOf(titles, cabang);
  const concerned = index === null ? closes : [closes[index]];
  return concerned.filter((close) => typeof close === "string").sort()[0] ?? null;
};

/**
 * The lines the model wrote in reading_checks that are worth a check, in the model's order. A value
 * stated by a source that was not sent is dropped before a line is judged. An opening date is judged
 * against the close of the context, and keeps its completed year without one.
 */
export const readCheckLines = (
  answer: unknown,
  sentSources: readonly ReadingSource[],
  yearReference: CalendarMonth,
  context: LineContext = NO_LINE_CONTEXT,
): { lines: ReadingLine[]; imageCutOff: boolean } => {
  const parsedLines = checkLinesOf(answer)
    .map(parseReadingCheckLine)
    .filter((parsed) => parsed !== null);
  const closeLines = parsedLines
    .filter((parsed) => parsed.field === "registration_close")
    .map((parsed) => lineOf(parsed, sentSources, yearReference))
    .filter((line) => line !== null);
  const lines = parsedLines.flatMap((parsed) => {
    const closeDate =
      parsed.field === "registration_open"
        ? closeDateForOpeningLine(parsed.cabang, context, closeLines)
        : null;
    return lineOf(parsed, sentSources, yearReference, closeDate, context) ?? [];
  });
  const imageCutOff =
    sentSources.includes("poster") && parsedLines.some((parsed) => parsed.kind === "cut_off");
  return { lines, imageCutOff };
};

/**
 * The index of the cabang a name points at. An empty name is a field of every cabang and matches no
 * title, also an empty one. A name that matches one title keeps that index and a name that matches
 * two or more titles is every cabang. A single cabang is the match for any other name.
 */
export const cabangIndexOf = (cabangTitles: readonly string[], cabang: string): number | null => {
  const wanted = tidyText(cabang);
  if (wanted !== "") {
    const [first, second] = cabangTitles.flatMap((title, index) =>
      tidyText(title) === wanted ? [index] : [],
    );
    if (second !== undefined) return null;
    if (first !== undefined) return first;
  }
  return cabangTitles.length === 1 ? 0 : null;
};

// Two lines on one stage name with other days are two disputes.
const targetOf = ({ field, cabangIndex, stageName, candidates }: ReadingCheck): string => {
  const values = candidates.map((candidate) => candidate.value);
  const days = field === "stage" ? [...new Set(values)].sort().join(",") : "";
  return `${field}:${cabangIndex ?? "all"}:${tidyText(stageName ?? "")}:${days}`;
};

/**
 * One check per field, cabang and stage. A sources_differ check outranks a check of another reason.
 */
export const keepOneCheckPerTarget = (checks: ReadingCheck[]): ReadingCheck[] => {
  const kept: ReadingCheck[] = [];
  for (const check of checks) {
    const index = kept.findIndex((earlier) => targetOf(earlier) === targetOf(check));
    const earlier = kept[index];
    if (earlier === undefined) {
      kept.push(check);
    } else if (check.reason === "sources_differ" && earlier.reason !== "sources_differ") {
      kept[index] = check;
    } else if (check.reason === "sources_differ" && check.field === "location") {
      kept[index] = { ...earlier, candidates: [...earlier.candidates, ...check.candidates] };
    }
  }
  return kept;
};

/** The same day and month one year later as YYYY-MM-DD, or null when that is not a real date. */
export const nextYearOf = (date: string): string | null => sameDayYearsLater(date, 1);

export const resultDateBeforeCloseCheck = (
  resultDate: string,
  cabangIndex: number | null,
  cabangLabel: string | null,
): ReadingCheck => ({
  field: "result_date",
  cabangIndex,
  cabangLabel,
  reason: "date_before_close",
  candidates: [{ source: null, value: resultDate }],
  suggestion: nextYearOf(resultDate),
});

/** What a form holds, so that the checks of a reading skip what it cannot show and read what it has. */
export type ReadingForm = {
  lombaFields: readonly ReadingCheckField[];
  cabangFields: readonly ReadingCheckField[];
  cabangTitles: readonly string[];
  // In the order of cabangTitles. A form that gives none keeps each opening date as completed.
  cabangCloseDates?: readonly (string | null)[];
  stageCabang?: readonly RepostCabangInput[];
  answeredCities?: readonly string[];
  readsHostStarsAsDots?: boolean;
  holdsLocation: boolean;
  // False for a reading that found nothing: it then gets no location check, so the form can say that nothing was found.
  holdsAnyValue: boolean;
  holdsValue: (field: ReadingCheckField, cabangIndex: number | null) => boolean;
};

const checkWithoutLine = (field: ReadingCheckField, reason: ReadingCheckReason): ReadingCheck => ({
  field,
  cabangIndex: null,
  cabangLabel: null,
  reason,
  candidates: [],
  suggestion: null,
});

const everyCabangIsNamedAfterEvent = (
  answer: unknown,
  cabangTitles: readonly string[],
): boolean => {
  const competitionName = tidyText(textOf(isBody(answer) ? answer.competition_name : undefined));
  if (competitionName === "" || cabangTitles.length < 2) return false;
  return cabangTitles.every((title) => tidyText(title) === competitionName);
};

const codeChecksOf = (answer: unknown, form: ReadingForm): ReadingCheck[] => {
  const checks: ReadingCheck[] = [];
  if (everyCabangIsNamedAfterEvent(answer, form.cabangTitles)) {
    checks.push(checkWithoutLine("competition_title", "named_after_event"));
  }
  if (!form.holdsLocation && form.holdsAnyValue) {
    checks.push(checkWithoutLine("location", "not_stated"));
  }
  return checks;
};

const REASON_OF_LINE_KIND: Record<ReadingLine["kind"], ReadingCheckReason> = {
  differ: "sources_differ",
  qr_only: "qr_only",
  words_only: "words_only",
};

const checkOfLine = (line: ReadingLine, form: ReadingForm): ReadingCheck | null => {
  const isLomba = form.lombaFields.includes(line.field);
  if (!isLomba && !form.cabangFields.includes(line.field)) return null;
  const cabangIndex = isLomba ? null : cabangIndexOf(form.cabangTitles, line.cabang);
  if (line.kind !== "differ" && form.holdsValue(line.field, cabangIndex)) return null;
  const check: ReadingCheck = {
    field: line.field,
    cabangIndex,
    cabangLabel: isLomba || line.cabang === "" ? null : line.cabang,
    reason: REASON_OF_LINE_KIND[line.kind],
    candidates: line.candidates,
    suggestion: null,
  };
  // A line on a stage names the stage where every other line names a cabang.
  if (line.field === "stage" && line.cabang !== "") check.stageName = line.cabang;
  return check;
};

/**
 * The checks of one reading for a form: the code checks, the result-date checks the form passes in,
 * then the lines of the model that the form can hold, one per field and cabang.
 */
export const collectReadingChecks = (
  answer: unknown,
  sentSources: readonly ReadingSource[],
  yearReference: CalendarMonth,
  form: ReadingForm,
  resultDateChecks: ReadingCheck[],
): { checks: ReadingCheck[]; imageCutOff: boolean } => {
  const context = {
    titles: form.cabangTitles,
    closeDates: form.cabangCloseDates ?? [],
    stageCabang: form.stageCabang,
    stageLines: textsOf(isBody(answer) ? answer.stages : undefined),
    lombaName: textOf(isBody(answer) ? answer.competition_name : undefined),
    answeredCities: form.answeredCities,
    readsHostStarsAsDots: form.readsHostStarsAsDots,
  };
  const { lines, imageCutOff } = readCheckLines(answer, sentSources, yearReference, context);
  const lineChecks = lines.map((line) => checkOfLine(line, form)).filter((check) => check !== null);
  const codeChecks = [...codeChecksOf(answer, form), ...resultDateChecks];
  return { checks: keepOneCheckPerTarget([...codeChecks, ...lineChecks]), imageCutOff };
};

// A repost holds one guidebook list and one stage list for the whole lomba.
const REPOST_LOMBA_FIELDS: readonly ReadingCheckField[] = ["guidebook_link", "stage"];

const REPOST_CABANG_FIELDS: readonly ReadingCheckField[] = [
  "competition_title",
  "registration_open",
  "registration_close",
  "submission_deadline",
  "result_date",
  "location",
  "fee",
  "prize_total",
  "prize_first",
  "registration_link",
];

// A line on a prize names an amount and not a row, so it stays a check and the prize rows stay.
const REPOST_CABANG_LEFT_OUT: Partial<Record<ReadingCheckField, Partial<RepostCabangInput>>> = {
  competition_title: { title: "" },
  registration_open: { registrationStartDate: null },
  registration_close: { registrationEnd: null },
  submission_deadline: { submissionDeadline: null },
  result_date: { resultAnnouncementDate: null },
  location: { location: null, locationCity: null },
  fee: { feeState: null, feeBasis: null, feeWaves: [] },
  registration_link: { registrationUrl: null },
};

// A qr_only line on the sign-up link is not judged here: withoutSettledQrChecks settles it once it
// is known which link each cabang keeps.
const repostHoldsValue =
  (proposal: RepostProposal) =>
  (field: ReadingCheckField, cabangIndex: number | null): boolean => {
    const categories = proposal.categories ?? [];
    const concerned =
      cabangIndex === null ? categories : categories.slice(cabangIndex, cabangIndex + 1);
    if (field === "guidebook_link") {
      return (proposal.guidebooks ?? []).some((guidebook) => guidebook.url !== null);
    }
    if (PRIZE_FIELDS.includes(field)) {
      return concerned.some((one) => (one.prizes ?? []).length > 0);
    }
    return false;
  };

// The latest cabang close date of a proposal, or null when no cabang states one.
const latestCloseDateOf = (proposal: RepostProposal): string | null => {
  const closes = (proposal.categories ?? []).flatMap((one) =>
    one.registrationEnd === null ? [] : [one.registrationEnd.date],
  );
  return closes.sort().at(-1) ?? null;
};

const latestResultDateOf = (proposal: RepostProposal): string | null => {
  const resultDates = (proposal.categories ?? [])
    .map((cabang) => cabang.resultAnnouncementDate)
    .filter((date): date is string => Boolean(date));
  return resultDates.sort().at(-1) ?? null;
};

const latestStageDayOf = (proposal: RepostProposal): string | null => {
  const lastDays = (proposal.stages ?? []).map((stage) => stage.endDate ?? stage.startDate);
  return lastDays.sort().at(-1) ?? null;
};

/** True when writtenAs is the name of a stage, alone or behind the name of a cabang. */
export const isStageNamed = (
  name: string,
  writtenAs: string,
  cabangNames: readonly string[],
): boolean => {
  const names = [name, ...cabangNames.map((cabang) => `${cabang}: ${name}`)];
  const wanted = normalizeSearchText(writtenAs);
  return names.some((one) => normalizeSearchText(one) === wanted);
};

/**
 * The one stage a differ line is about among those its name fits, or null. Of several it is the one
 * whose own first or last day stands among the values of the line.
 */
export const disputedStageOf = <Stage>(
  fitting: readonly Stage[],
  daysOf: (stage: Stage) => readonly (string | null)[],
  values: readonly string[],
): Stage | null => {
  const holdsValue = (stage: Stage): boolean =>
    daysOf(stage).some((day) => day !== null && values.includes(day));
  const meant = fitting.length > 1 ? fitting.filter(holdsValue) : fitting;
  return meant.length === 1 ? meant[0]! : null;
};

/** A stage of a reading with the checks that dispute a day of it, none for an undisputed stage. */
export type JudgedStage = { stage: RepostStageInput; checks: readonly ReadingCheck[] };

const judgedStagesOf = (
  answer: unknown,
  proposal: RepostProposal,
  checks: ReadingCheck[],
): JudgedStage[] => {
  const stages = proposal.stages ?? [];
  const cabangTitles = (proposal.categories ?? []).map((category) => category.title);
  const answerLines = textsOf(isBody(answer) ? answer.stages : undefined);
  const writtenCabang = answerLines.map((line) => stageLineOf(line).cabang);
  const cabangNames = [...cabangTitles, ...writtenCabang];
  const disputes = checks.flatMap((check) => {
    const { field, reason, stageName, candidates } = check;
    if (field !== "stage" || reason !== "sources_differ" || stageName === undefined) return [];
    const fitting = stages.filter(({ title }) => isStageNamed(stageName, title, cabangNames));
    const values = candidates.map((candidate) => candidate.value ?? "");
    const stage = disputedStageOf(fitting, (one) => [one.startDate, one.endDate], values);
    return stage === null ? [] : [{ stage, check }];
  });
  return stages.map((stage) => {
    const ofStage = disputes.filter((dispute) => dispute.stage === stage);
    return { stage, checks: ofStage.map((dispute) => dispute.check) };
  });
};

const withDisputedStagesLeftOut = (
  proposal: RepostProposal,
  judgedStages: readonly JudgedStage[],
): RepostProposal => {
  if (proposal.stages === undefined) return proposal;
  const stages = judgedStages.filter(({ checks }) => checks.length === 0).map(({ stage }) => stage);
  if (stages.length > 0) return { ...proposal, stages };
  const withoutStages = { ...proposal };
  delete withoutStages.stages;
  return withoutStages;
};

const repostResultDateChecks = (proposal: RepostProposal): ReadingCheck[] =>
  (proposal.categories ?? []).flatMap((cabang, index) => {
    const resultDate = cabang.resultAnnouncementDate;
    const closeDate = cabang.registrationEnd?.date;
    if (!resultDate || closeDate === undefined || resultDate >= closeDate) return [];
    return [
      resultDateBeforeCloseCheck(resultDate, index, cabang.title === "" ? null : cabang.title),
    ];
  });

const leftOutOfCategory = (
  category: RepostCabangInput,
  index: number,
  checks: ReadingCheck[],
): RepostCabangInput =>
  checks.reduce((current, check) => {
    const leftOut = REPOST_CABANG_LEFT_OUT[check.field];
    // A qr_only line disputes no value, so a link another cabang prints stays.
    const takesNothingOut = check.reason === "not_stated" || check.reason === "qr_only";
    if (leftOut === undefined || takesNothingOut) return current;
    if (check.cabangIndex !== null && check.cabangIndex !== index) return current;
    return { ...current, ...leftOut };
  }, category);

const withCheckedValuesLeftOut = (
  proposal: RepostProposal,
  checks: ReadingCheck[],
): RepostProposal => {
  if (proposal.categories === undefined) return { ...proposal };
  const categories = proposal.categories.map((category, index) =>
    leftOutOfCategory(category, index, checks),
  );
  return { ...proposal, categories };
};

// Every value of every differ line on a guidebook link. A post can print more than one guidebook,
// so more than one line can stand for the same field.
const disputedGuidebookValuesOf = (lines: ReadingLine[]): ReadingCheckCandidate[] => {
  const candidates = lines
    .filter((line) => line.kind === "differ" && line.field === "guidebook_link")
    .flatMap((line) => line.candidates);
  const bySourceAndValue = new Map(
    candidates.map((candidate) => [`${candidate.source}:${candidate.value}`, candidate]),
  );
  return [...bySourceAndValue.values()];
};

const withEveryDisputedGuidebookValue = (
  checks: ReadingCheck[],
  disputed: ReadingCheckCandidate[],
): ReadingCheck[] =>
  checks.map((check) =>
    check.field === "guidebook_link" && check.reason === "sources_differ"
      ? { ...check, candidates: disputed }
      : check,
  );

const withoutDisputedGuidebooks = (
  proposal: RepostProposal,
  disputed: ReadingCheckCandidate[],
): RepostProposal => {
  if (proposal.guidebooks === undefined) return proposal;
  const keyOf = (link: string): string =>
    tidiedValueOf("guidebook_link", withDotsForHostStars(link));
  const disputedKeys = new Set(disputed.map((candidate) => keyOf(candidate.value)));
  const guidebooks = proposal.guidebooks.filter(
    (guidebook) => guidebook.url === null || !disputedKeys.has(keyOf(guidebook.url)),
  );
  if (guidebooks.length > 0) return { ...proposal, guidebooks };
  const withoutList = { ...proposal };
  delete withoutList.guidebooks;
  return withoutList;
};

/** A repost reading after its checks: the proposal with every checked value left out. */
export type CheckedRepostReading = {
  proposal: RepostProposal;
  checks: ReadingCheck[];
  imageCutOff: boolean;
  // Every stage of the reading, also the disputed ones the proposal does not hold, in its order.
  judgedStages?: readonly JudgedStage[];
  // The stages the reading made of other values that no list of stages can take.
  stagesLeftOut?: readonly LeftOutStage[];
  // In the order of the proposal's cabang: the opening date as completed, before any close moved it,
  // of each cabang that keeps an opening the answer printed no year for, and null for every other.
  yearlessOpenings?: readonly (string | null)[];
};

// In the order of the proposal's cabang.
const proposedCabangOfAnswer = (
  answer: unknown,
  yearReference: CalendarMonth,
): ProposedCabang[] => {
  const answerCabang = objectsOf(isBody(answer) ? answer.cabang : undefined);
  return proposedCabangOf(answerCabang, yearReference);
};

const answeredCitiesOf = (answer: unknown, yearReference: CalendarMonth): string[] =>
  proposedCabangOfAnswer(answer, yearReference).map((entry) => textOf(entry.answerCabang.city));

/**
 * The checks of one repost reading, and a copy of the proposal with every checked value left out.
 * The proposal it is given is never changed.
 */
export const applyRepostReadingChecks = (
  answer: unknown,
  proposal: RepostProposal,
  sentSources: readonly ReadingSource[],
  yearReference: CalendarMonth,
): CheckedRepostReading => {
  const form: ReadingForm = {
    lombaFields: REPOST_LOMBA_FIELDS,
    cabangFields: REPOST_CABANG_FIELDS,
    cabangTitles: (proposal.categories ?? []).map((category) => category.title),
    cabangCloseDates: (proposal.categories ?? []).map(
      (category) => category.registrationEnd?.date ?? null,
    ),
    stageCabang: proposal.categories ?? [],
    answeredCities: answeredCitiesOf(answer, yearReference),
    readsHostStarsAsDots: true,
    holdsLocation: (proposal.categories ?? []).some((category) => category.location),
    holdsAnyValue: Object.keys(proposal).length > 0,
    holdsValue: repostHoldsValue(proposal),
  };
  const collected = collectReadingChecks(
    answer,
    sentSources,
    yearReference,
    form,
    repostResultDateChecks(proposal),
  );
  const guidebookContext = { ...NO_LINE_CONTEXT, readsHostStarsAsDots: true };
  const { lines } = readCheckLines(answer, sentSources, yearReference, guidebookContext);
  const disputed = disputedGuidebookValuesOf(lines);
  const checks = withEveryDisputedGuidebookValue(collected.checks, disputed);
  const withoutCheckedValues = withCheckedValuesLeftOut(proposal, checks);
  const judgedStages = judgedStagesOf(answer, proposal, checks);
  const withoutCheckedStages = withDisputedStagesLeftOut(withoutCheckedValues, judgedStages);
  const kept = withoutDisputedGuidebooks(withoutCheckedStages, disputed);
  return { proposal: kept, checks, imageCutOff: collected.imageCutOff, judgedStages };
};

const awardingOutOfOrderCheck = (awardingDate: string): ReadingCheck => ({
  field: "awarding_date",
  cabangIndex: null,
  cabangLabel: null,
  reason: "awarding_out_of_order",
  candidates: [{ source: null, value: awardingDate }],
  suggestion: null,
});

/**
 * The checked reading with an awards date that comes before its own result date, latest stage day or
 * latest close left out, and a check in its place. It reads only the dates the checks kept, so it
 * takes the result of applyRepostReadingChecks. The reading it is given is never changed.
 */
export const withAwardingDateInOrder = (reading: CheckedRepostReading): CheckedRepostReading => {
  const awardingDate = reading.proposal.awardingDate;
  if (!awardingDate) return reading;
  const orderBreak = awardingOrderBreakOf(awardingDate, {
    resultDate: latestResultDateOf(reading.proposal),
    latestStageDay: latestStageDayOf(reading.proposal),
    latestCloseDate: latestCloseDateOf(reading.proposal),
  });
  if (orderBreak === null) return reading;
  const proposal: RepostProposal = { ...reading.proposal };
  delete proposal.awardingDate;
  const checks = [...reading.checks, awardingOutOfOrderCheck(awardingDate)];
  return { ...reading, proposal, checks };
};

const AWARDING_STAGE_TITLE = "Penganugerahan";
const WORDS_OF_AN_AWARD: readonly string[] = [
  "award",
  "awarding",
  "penganugerahan",
  "penyerahan hadiah",
  "penghargaan",
  "pameran",
];

const isAwardStageOn = ({ title, startDate, endDate }: RepostStageInput, day: string): boolean => {
  const coversDay = startDate <= day && day <= (endDate ?? startDate);
  return coversDay && WORDS_OF_AN_AWARD.some((words) => holdsAsWholeWords(title, words));
};

// The awards date as a stage of its own, unless a stage of that day already speaks of an award.
const withAwardingStage = (
  reading: CheckedRepostReading,
  awardingDate: string,
): CheckedRepostReading => {
  const stages = reading.proposal.stages ?? [];
  const judgedStages = reading.judgedStages ?? stages.map((stage) => ({ stage, checks: [] }));
  if (judgedStages.some(({ stage }) => isAwardStageOn(stage, awardingDate))) return reading;
  if (judgedStages.length >= MAX_REPOST_STAGES) {
    const line = `${AWARDING_STAGE_TITLE} | ${awardingDate} |  | `;
    return { ...reading, stagesLeftOut: [{ line, reason: "over_limit" }] };
  }
  const stage = { title: AWARDING_STAGE_TITLE, startDate: awardingDate, endDate: null };
  return {
    ...reading,
    proposal: { ...reading.proposal, stages: [...stages, stage] },
    judgedStages: [...judgedStages, { stage, checks: [] }],
  };
};

/**
 * The checked reading where each cabang with no result date takes the awards date as its result
 * date, unless a check stands on its result date, and where the proposal holds no awards date any
 * more. An awards date no cabang takes, and that is not the result date of every cabang, becomes a
 * stage. The reading it is given is never changed.
 */
export const withAwardingDateAsResult = (reading: CheckedRepostReading): CheckedRepostReading => {
  const { awardingDate, ...proposal } = reading.proposal;
  const dated = { ...reading, proposal };
  if (!awardingDate) return dated;
  const categories = proposal.categories ?? [];
  const resultChecks = reading.checks.filter((check) => check.field === "result_date");
  const isResultChecked = (index: number): boolean =>
    resultChecks.some((check) => check.cabangIndex === null || check.cabangIndex === index);
  const takesAwardingDate = (cabang: RepostCabangInput, index: number): boolean =>
    !cabang.resultAnnouncementDate && !isResultChecked(index);

  if (categories.some(takesAwardingDate)) {
    const withResults = categories.map((cabang, index) => {
      if (!takesAwardingDate(cabang, index)) return cabang;
      return { ...cabang, resultAnnouncementDate: awardingDate };
    });
    return { ...reading, proposal: { ...proposal, categories: withResults } };
  }
  const isResultOfEveryCabang =
    categories.length > 0 &&
    categories.every((cabang) => cabang.resultAnnouncementDate === awardingDate);
  return isResultOfEveryCabang ? dated : withAwardingStage(dated, awardingDate);
};

const yearlessOpeningsOf = (answer: unknown, yearReference: CalendarMonth): (string | null)[] =>
  proposedCabangOfAnswer(answer, yearReference).map(({ category, answerCabang: cabang }) => {
    const parts = cabang.registration_open;
    if (!category.registrationStartDate || printedYearOf(parts) !== null) return null;
    return completeDate(parts, yearReference);
  });

/**
 * The checked reading of one answer of the model: its proposal, with the given organiser site in
 * place of its bare address, the checks on it, and the awards date put in order and given to each
 * cabang with no result date. The answer is never changed.
 */
export const checkedReadingOfAnswer = (
  answer: unknown,
  sentSources: readonly ReadingSource[],
  yearReference: CalendarMonth,
  websiteUrl: string | null = null,
  guidebookFileIds: readonly string[] = [],
): CheckedRepostReading => {
  const built = buildProposal(answer, yearReference, guidebookFileIds);
  const withSite = withGivenSiteAsRegistrationLink(built, websiteUrl);
  const checked = applyRepostReadingChecks(answer, withSite, sentSources, yearReference);
  const ordered = withAwardingDateInOrder(checked);
  const dated = withAwardingDateAsResult(ordered);
  return { ...dated, yearlessOpenings: yearlessOpeningsOf(answer, yearReference) };
};
