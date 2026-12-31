// The other dates of a post, one text line of an answer each, read as the stages a repost stores.

import { MAX_REPOST_STAGES } from "@/lib/reposts/repost-limits";
import { normalizeSearchText } from "@/lib/text/search-match";
import type { RepostCabangInput } from "@/server/reposts/repost-category-fields";
import { RepostError } from "@/server/reposts/repost-error";
import { readRepostStages, type RepostStageInput } from "@/server/reposts/repost-stages";
import { sameDayYearsLater } from "@/server/reposts/repost-wib";

/** The four parts of a line "name | first day | last day | cabang", as the answer wrote them. */
export type StageLine = { name: string; firstDay: string; lastDay: string; cabang: string };

export type LeftOutStage = {
  line: string;
  reason: "refused" | "no_day" | "no_last_day" | "over_limit";
};

export type ReadingStages = { stages: RepostStageInput[]; leftOut: LeftOutStage[] };

export type DayParts = { year: number; month: number; day: number };

// The date of the parts with its year completed, or null when they are no date.
export type DateOfParts = (parts: DayParts) => string | null;

const PARTS_AFTER_NAME = 3;
const PRINTED_DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

// A name may hold a bar of its own, so the other three parts are counted from the end.
export const stageLineOf = (line: string): StageLine => {
  const parts = line.split("|").map((part) => part.trim());
  const nameParts = Math.max(parts.length - PARTS_AFTER_NAME, 1);
  const name = parts.slice(0, nameParts).join(" | ");
  const [firstDay = "", lastDay = "", cabang = ""] = parts.slice(nameParts);
  return { name, firstDay, lastDay, cabang };
};

const dayPartsOf = (written: string): DayParts | null => {
  const match = PRINTED_DAY.exec(written);
  if (match === null) return null;
  return { year: Number(match[1]), month: Number(match[2]), day: Number(match[3]) };
};

const firstDayOf = (written: string, dateOf: DateOfParts): string | null => {
  const parts = dayPartsOf(written);
  return parts === null ? null : dateOf(parts);
};

// A last day printed without a year that falls before the first day is of the year after it.
const lastDayOf = (written: string, firstDay: string, dateOf: DateOfParts): string | null => {
  const parts = dayPartsOf(written);
  if (parts === null) return null;
  const date = dateOf(parts);
  if (date === null || date >= firstDay || parts.year !== 0) return date;
  return sameDayYearsLater(date, 1);
};

const wordsOf = (text: string): string =>
  normalizeSearchText(text)
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

const holdsWords = (text: string, phrase: string): boolean =>
  ` ${wordsOf(text)} `.includes(` ${wordsOf(phrase)} `);

const isSameName = (one: string, other: string): boolean =>
  normalizeSearchText(one) === normalizeSearchText(other);

// The one cabang a line names, or null when it names none or several.
const namedCabangOf = (
  categories: readonly RepostCabangInput[],
  cabang: string,
): RepostCabangInput | null => {
  if (cabang === "") return null;
  const named = categories.filter((category) => isSameName(category.title, cabang));
  return named.length === 1 ? (named[0] ?? null) : null;
};

const titleOf = (name: string, cabang: RepostCabangInput | null, cabangCount: number): string => {
  if (name === "" || cabang === null || cabangCount < 2) return name;
  return holdsWords(name, cabang.title) ? name : `${cabang.title}: ${name}`;
};

// The date fields of a cabang that a post also prints as a date of its own, each with the words of
// a name that says so.
const REPEATABLE_DATES: ReadonlyArray<{
  words: RegExp;
  daysOf: (cabang: RepostCabangInput) => (string | null | undefined)[];
}> = [
  {
    words: /(?<!\p{L})(?:pendaftaran|registrasi|registration)(?!\p{L})/iu,
    daysOf: (cabang) => [cabang.registrationStartDate, cabang.registrationEnd?.date],
  },
  {
    words: /(?<!\p{L})(?:pengumpulan|pengiriman|submission)(?!\p{L})/iu,
    daysOf: (cabang) => [cabang.submissionDeadline?.date],
  },
  {
    words: /(?<!\p{L})(?:pengumuman|announcement)(?!\p{L})/iu,
    daysOf: (cabang) => [cabang.resultAnnouncementDate],
  },
];

// A name with one of these can be a date of its own on the same day.
const WORDS_OF_ANOTHER_DATE = /(?<!\p{L})(?:ulang|finalis|lolos|babak|tahap)(?!\p{L})/iu;

const isRepeatOfCabangDate = (
  name: string,
  { startDate, endDate }: RepostStageInput,
  categories: readonly RepostCabangInput[],
): boolean => {
  if (WORDS_OF_ANOTHER_DATE.test(name)) return false;
  const days = endDate === null ? [startDate] : [startDate, endDate];
  return REPEATABLE_DATES.some(
    ({ words, daysOf }) =>
      words.test(name) &&
      categories.some((cabang) => {
        const held = daysOf(cabang);
        return days.every((day) => held.includes(day));
      }),
  );
};

const acceptedStageOf = (candidate: RepostStageInput): RepostStageInput | null => {
  try {
    return readRepostStages([candidate])[0] ?? null;
  } catch (error) {
    if (!(error instanceof RepostError)) throw error;
    return null;
  }
};

type ReadLine = { line: string; stage: RepostStageInput | null; leftOut: LeftOutStage[] };

const readStageLine = (
  line: string,
  categories: readonly RepostCabangInput[],
  dateOf: DateOfParts,
): ReadLine => {
  const { name, firstDay, lastDay, cabang } = stageLineOf(line);
  const startDate = firstDayOf(firstDay, dateOf);
  if (startDate === null) return { line, stage: null, leftOut: [{ line, reason: "no_day" }] };

  const endDate = lastDayOf(lastDay, startDate, dateOf);
  const isLastDayUnread = lastDay !== "" && endDate === null;
  const namedCabang = namedCabangOf(categories, cabang);
  const title = titleOf(name, namedCabang, categories.length);
  const stage = acceptedStageOf({ title, startDate, endDate });
  if (stage === null) return { line, stage: null, leftOut: [{ line, reason: "refused" }] };

  const judgedCabang = namedCabang === null ? categories : [namedCabang];
  if (isRepeatOfCabangDate(name, stage, judgedCabang)) return { line, stage: null, leftOut: [] };
  const leftOut: LeftOutStage[] = isLastDayUnread ? [{ line, reason: "no_last_day" }] : [];
  return { line, stage, leftOut };
};

const stageKeyOf = ({ title, startDate, endDate }: RepostStageInput): string =>
  JSON.stringify([normalizeSearchText(title), startDate, endDate]);

const withoutRepeatedStages = (lines: ReadLine[]): ReadLine[] => {
  const seen = new Set<string>();
  return lines.map((read) => {
    if (read.stage === null) return read;
    const key = stageKeyOf(read.stage);
    if (seen.has(key)) return { ...read, stage: null, leftOut: [] };
    seen.add(key);
    return read;
  });
};

// Past the limit of the save, the stages with the earliest first days stay, in the order given.
const withStagesInLimit = (lines: ReadLine[]): ReadLine[] => {
  const dated = lines.flatMap((read) => (read.stage === null ? [] : [{ read, ...read.stage }]));
  const byDay = dated.sort((one, other) => one.startDate.localeCompare(other.startDate));
  const overLimit = new Set(byDay.slice(MAX_REPOST_STAGES).map(({ read }) => read));
  return lines.map((read): ReadLine => {
    if (!overLimit.has(read)) return read;
    return { ...read, stage: null, leftOut: [{ line: read.line, reason: "over_limit" }] };
  });
};

/**
 * The stages of the lines of an answer, for the cabang of its proposal, with each line that gave no
 * stage or lost its last day. A line that repeats another line, or a date a cabang holds, is in
 * neither list. Each stage passes the reader of the save alone.
 */
export const readingStagesOf = (
  lines: readonly string[],
  categories: readonly RepostCabangInput[],
  dateOf: DateOfParts,
): ReadingStages => {
  const read = lines
    .filter((line) => line.trim() !== "")
    .map((line) => readStageLine(line, categories, dateOf));
  const limited = withStagesInLimit(withoutRepeatedStages(read));
  return {
    stages: limited.flatMap(({ stage }) => (stage === null ? [] : [stage])),
    leftOut: limited.flatMap(({ leftOut }) => leftOut),
  };
};
