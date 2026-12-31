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

// An empty part before the first day stands for a day that is not printed, so it ends no name.
const nameOfParts = (parts: readonly string[]): string => {
  const named = [...parts];
  while (named.length > 1 && named.at(-1) === "") named.pop();
  return named.join(" | ");
};

// A name and a cabang may each hold bars, so the first day is found by how it is written. A line
// with no written day has its last three parts after the name.
export const stageLineOf = (line: string): StageLine => {
  const parts = line.split("|").map((part) => part.trim());
  const dayAt = parts.findIndex((part, at) => at > 0 && PRINTED_DAY.test(part));
  const nameLength = dayAt === -1 ? Math.max(parts.length - PARTS_AFTER_NAME, 1) : dayAt;
  const name = nameOfParts(parts.slice(0, nameLength));
  const [firstDay = "", lastDay = "", ...cabang] = parts.slice(nameLength);
  return { name, firstDay, lastDay, cabang: cabang.join(" | ") };
};

const dayPartsOf = (written: string): DayParts | null => {
  const match = PRINTED_DAY.exec(written);
  if (match === null) return null;
  return { year: Number(match[1]), month: Number(match[2]), day: Number(match[3]) };
};

const datesHeldBy = (cabang: RepostCabangInput): string[] =>
  [
    cabang.registrationStartDate,
    cabang.registrationEnd?.date,
    cabang.submissionDeadline?.date,
    cabang.resultAnnouncementDate,
  ].flatMap((date) => date ?? []);

/**
 * The first day of a stage as YYYY-MM-DD, or null when the written text is no date. A day printed
 * without a year that is completed to a day after every date of the judged cabang is of the year
 * before, when that is not before an opening of theirs.
 */
export const firstStageDayOf = (
  written: string,
  judged: readonly RepostCabangInput[],
  dateOf: DateOfParts,
): string | null => {
  const parts = dayPartsOf(written);
  if (parts === null) return null;
  const date = dateOf(parts);
  if (date === null || parts.year !== 0) return date;
  const yearBefore = sameDayYearsLater(date, -1);
  if (yearBefore === null) return date;

  const isAfterEveryDate = judged.flatMap(datesHeldBy).every((held) => date > held);
  const isNotBeforeAnOpening = judged.some(
    ({ registrationStartDate }) =>
      typeof registrationStartDate === "string" && yearBefore >= registrationStartDate,
  );
  return isAfterEveryDate && isNotBeforeAnOpening ? yearBefore : date;
};

// A last day printed without a year is the first such day on or after the first day.
const lastDayOf = (written: string, firstDay: string, dateOf: DateOfParts): string | null => {
  const parts = dayPartsOf(written);
  if (parts === null) return null;
  if (parts.year !== 0) return dateOf(parts);
  const firstYear = Number(firstDay.slice(0, 4));
  const inFirstYear = dateOf({ ...parts, year: firstYear });
  if (inFirstYear !== null && inFirstYear >= firstDay) return inFirstYear;
  return dateOf({ ...parts, year: firstYear + 1 });
};

const wordsOf = (text: string): string[] =>
  normalizeSearchText(text)
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word !== "");

// Where the words of a phrase first stand together among the words, or -1.
const phraseStartIn = (words: readonly string[], phrase: readonly string[]): number => {
  if (phrase.length === 0) return -1;
  for (let start = 0; start + phrase.length <= words.length; start += 1) {
    if (phrase.every((word, offset) => words[start + offset] === word)) return start;
  }
  return -1;
};

const withoutPhrase = (words: string[], phrase: readonly string[]): string[] => {
  const start = phraseStartIn(words, phrase);
  if (start === -1) return words;
  return [...words.slice(0, start), ...words.slice(start + phrase.length)];
};

export const holdsAsWholeWords = (text: string, part: string): boolean =>
  phraseStartIn(wordsOf(text), wordsOf(part)) !== -1;

const positionsWhere = (titles: readonly string[], test: (title: string) => boolean): number[] =>
  titles.flatMap((title, position) => (test(title) ? [position] : []));

/**
 * The positions of the titles a written name means: those equal to it, else those that hold it or
 * stand in it as whole words. An empty name means every title.
 */
export const positionsNamedBy = (titles: readonly string[], name: string): number[] => {
  if (name === "") return titles.map((_, position) => position);
  const wanted = normalizeSearchText(name);
  const equal = positionsWhere(titles, (title) => normalizeSearchText(title) === wanted);
  if (equal.length > 0) return equal;
  return positionsWhere(
    titles,
    (title) => holdsAsWholeWords(title, name) || holdsAsWholeWords(name, title),
  );
};

// The one cabang a line names, or null when it names none or several.
const namedCabangOf = (
  categories: readonly RepostCabangInput[],
  written: string,
): RepostCabangInput | null => {
  if (written === "") return null;
  const titles = categories.map((category) => category.title);
  const [first, second] = positionsNamedBy(titles, written);
  if (first === undefined || second !== undefined) return null;
  return categories[first] ?? null;
};

// The cabang a line is judged against: the named one, else the one whose title stands in the name,
// else every cabang.
const judgedCabangOf = (
  name: string,
  named: RepostCabangInput | null,
  categories: readonly RepostCabangInput[],
): readonly RepostCabangInput[] => {
  if (named !== null) return [named];
  const inName = categories.filter((category) => holdsAsWholeWords(name, category.title));
  return inName.length === 1 ? inName : categories;
};

// Among several cabang a stage says which it belongs to.
const titleOf = (name: string, cabangName: string, cabangCount: number): string => {
  if (name === "" || cabangName === "" || cabangCount < 2) return name;
  return holdsAsWholeWords(name, cabangName) ? name : `${cabangName}: ${name}`;
};

// The date fields of a cabang that a post also prints as a date of its own, each with the words of
// a name that says so.
const REPEATABLE_DATES: ReadonlyArray<{
  words: readonly string[];
  daysOf: (cabang: RepostCabangInput) => (string | null | undefined)[];
}> = [
  {
    words: ["pendaftaran", "registrasi", "registration"],
    daysOf: (cabang) => [cabang.registrationStartDate, cabang.registrationEnd?.date],
  },
  {
    words: ["pengumpulan", "pengiriman", "submission"],
    daysOf: (cabang) => [cabang.submissionDeadline?.date],
  },
  {
    words: ["pengumuman", "announcement"],
    daysOf: (cabang) => [cabang.resultAnnouncementDate],
  },
];

// Words of a name that say nothing about which date it means.
const PLAIN_FILLER_WORDS: readonly string[] = [
  "batas",
  "akhir",
  "awal",
  "terakhir",
  "tanggal",
  "hari",
  "periode",
  "masa",
  "buka",
  "dibuka",
  "pembukaan",
  "tutup",
  "ditutup",
  "penutupan",
  "deadline",
  "karya",
  "hasil",
  "juara",
  "pemenang",
  "lomba",
  "dan",
  "and",
  "open",
  "opening",
  "close",
  "closing",
  "result",
  "results",
  "winner",
  "winners",
];

const WORDS_OF_A_REPEAT = new Set([
  ...PLAIN_FILLER_WORDS,
  ...REPEATABLE_DATES.flatMap(({ words }) => words),
]);

// A line repeats a date when its name says nothing more than which date, of which cabang, and every
// judged cabang holds its days.
const isRepeatOfCabangDate = (
  name: string,
  { startDate, endDate }: RepostStageInput,
  judged: readonly RepostCabangInput[],
): boolean => {
  const nameWords = judged.reduce(
    (words, { title }) => withoutPhrase(words, wordsOf(title)),
    wordsOf(name),
  );
  const saysMore = nameWords.some((word) => !WORDS_OF_A_REPEAT.has(word));
  if (saysMore || judged.length === 0) return false;

  const days = endDate === null ? [startDate] : [startDate, endDate];
  return REPEATABLE_DATES.some(
    ({ words, daysOf }) =>
      words.some((word) => nameWords.includes(word)) &&
      judged.every((cabang) => {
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
  const namedCabang = namedCabangOf(categories, cabang);
  const judged = judgedCabangOf(name, namedCabang, categories);
  const startDate = firstStageDayOf(firstDay, judged, dateOf);
  if (startDate === null) return { line, stage: null, leftOut: [{ line, reason: "no_day" }] };

  const endDate = lastDayOf(lastDay, startDate, dateOf);
  const isLastDayUnread = lastDay !== "" && endDate === null;
  const title = titleOf(name, namedCabang?.title ?? cabang, categories.length);
  const stage = acceptedStageOf({ title, startDate, endDate });
  if (stage === null) return { line, stage: null, leftOut: [{ line, reason: "refused" }] };

  if (isRepeatOfCabangDate(name, stage, judged)) return { line, stage: null, leftOut: [] };
  const leftOut: LeftOutStage[] = isLastDayUnread ? [{ line, reason: "no_last_day" }] : [];
  return { line, stage, leftOut };
};

// Two stages with one key are one row of the timeline.
export const stageKeyOf = ({ title, startDate, endDate }: RepostStageInput): string =>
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
