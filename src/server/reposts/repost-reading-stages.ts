// The other dates of a post, one text line of an answer each, read as the stages a repost stores.

import { MAX_REPOST_STAGES } from "@/lib/reposts/repost-limits";
import { normalizeSearchText } from "@/lib/text/search-match";
import type { RepostCabangInput } from "@/server/reposts/repost-category-fields";
import { RepostError } from "@/server/reposts/repost-error";
import type { CalendarMonth } from "@/server/reposts/repost-reading-proposal";
import { readRepostStages, type RepostStageInput } from "@/server/reposts/repost-stages";
import { sameDayYearsLater } from "@/server/reposts/repost-wib";

/** The four parts of a line "name | first day | last day | cabang", as the answer wrote them. */
export type StageLine = { name: string; firstDay: string; lastDay: string; cabang: string };

export type LeftOutStage = {
  line: string;
  reason: "refused" | "no_day" | "no_last_day" | "over_limit";
};

export type ReadingStages = {
  stages: RepostStageInput[];
  leftOut: LeftOutStage[];
  // The stages printed without a year where the year before lies shortly ahead of every date held,
  // whether or not the first day took it.
  yearToCheck: RepostStageInput[];
};

export type DayParts = { year: number; month: number; day: number };

// The date of the parts with its year completed, or null when they are no date.
export type DateOfParts = (parts: DayParts) => string | null;

/** How the dates of one post are completed, and the month of that post. */
export type PostDates = { dateOf: DateOfParts; postMonth: CalendarMonth };

const PARTS_AFTER_NAME = 3;
const PRINTED_DAY = /^(\d{4})-(\d{2})-(\d{2})$/;
const LETTER_OR_DIGIT = /[\p{L}\p{N}]/u;
const MILLISECONDS_PER_DAY = 24 * 60 * 60 * 1000;
const MAX_DAYS_AHEAD_OF_THE_DATES = 90;

const QUANTIFIERS_OF_EVERY_CABANG: ReadonlySet<string> = new Set([
  "semua",
  "seluruh",
  "setiap",
  "tiap",
  "all",
]);
const WORDS_BESIDE_A_QUANTIFIER: ReadonlySet<string> = new Set([
  "cabang",
  "lomba",
  "kategori",
  "peserta",
  "category",
  "categories",
]);

// True for a written cabang such as "Semua cabang", which names no cabang of its own unless one has
// it as its title.
const meansEveryCabang = (written: string, titles: readonly string[]): boolean => {
  const wanted = normalizeSearchText(written);
  if (titles.some((title) => normalizeSearchText(title) === wanted)) return false;
  const words = wordsOf(written);
  const holdsQuantifier = words.some((word) => QUANTIFIERS_OF_EVERY_CABANG.has(word));
  const saysNoMore = words.every(
    (word) => QUANTIFIERS_OF_EVERY_CABANG.has(word) || WORDS_BESIDE_A_QUANTIFIER.has(word),
  );
  return holdsQuantifier && saysNoMore;
};

// An empty part before the first day stands for a day that is not printed, so it ends no name.
export const nameOfParts = (parts: readonly string[]): string => {
  const named = [...parts];
  while (named.length > 1 && named.at(-1) === "") named.pop();
  return named.join(" | ");
};

// A name and a cabang may each hold bars, so the first day is found by how it is written. A line
// with no written day has its last three parts after the name. titles are those of the cabang.
export const stageLineOf = (line: string, titles: readonly string[] = []): StageLine => {
  const parts = line.split("|").map((part) => part.trim());
  const dayAt = parts.findIndex((part, at) => at > 0 && PRINTED_DAY.test(part));
  const nameLength = dayAt === -1 ? Math.max(parts.length - PARTS_AFTER_NAME, 1) : dayAt;
  const name = nameOfParts(parts.slice(0, nameLength));
  const [firstDay = "", lastDay = "", ...cabangParts] = parts.slice(nameLength);
  const writtenCabang = cabangParts.join(" | ");
  const namesCabang =
    LETTER_OR_DIGIT.test(writtenCabang) && !meansEveryCabang(writtenCabang, titles);
  const cabang = namesCabang ? writtenCabang : "";
  return { name, firstDay, lastDay, cabang };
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

const daysFrom = (earlier: string, later: string): number =>
  (Date.parse(later) - Date.parse(earlier)) / MILLISECONDS_PER_DAY;

const monthCountOf = ({ year, month }: CalendarMonth): number => year * 12 + month;

const isFromTheMonthBeforeThePost = (day: string, postMonth: CalendarMonth): boolean => {
  const [year = 0, month = 0] = day.split("-").map(Number);
  return monthCountOf({ year, month }) >= monthCountOf(postMonth) - 1;
};

type PlaceOfYearBefore =
  | "among_the_dates"
  | "ahead_of_the_dates"
  // Shortly ahead of the dates, and earlier than the month before the post.
  | "ahead_but_too_early_for_the_post"
  | null;

// Where the day one year before stands when it fits the dates of a lomba, given in order, better
// than a day behind all of them does. Null when it does not.
const placeOfYearBefore = (
  date: string,
  yearBefore: string,
  heldDates: readonly string[],
  postMonth: CalendarMonth,
): PlaceOfYearBefore => {
  const earliest = heldDates[0];
  const latest = heldDates.at(-1);
  if (earliest === undefined || latest === undefined || date <= latest) return null;
  if (yearBefore >= earliest) return "among_the_dates";
  const daysAhead = daysFrom(yearBefore, earliest);
  const isShortlyAhead =
    daysAhead <= MAX_DAYS_AHEAD_OF_THE_DATES && daysAhead < daysFrom(latest, date);
  if (!isShortlyAhead) return null;
  const isOfThePostMonths = isFromTheMonthBeforeThePost(yearBefore, postMonth);
  return isOfThePostMonths ? "ahead_of_the_dates" : "ahead_but_too_early_for_the_post";
};

// isYearToCheck is true where the year before lies shortly ahead of every date held, whichever of
// the two years date has.
type FirstStageDay = { date: string; isYearToCheck: boolean };

const readFirstStageDay = (
  written: string,
  judged: readonly RepostCabangInput[],
  { dateOf, postMonth }: PostDates,
): FirstStageDay | null => {
  const parts = dayPartsOf(written);
  if (parts === null) return null;
  const date = dateOf(parts);
  if (date === null) return null;
  const completed = { date, isYearToCheck: false };
  if (parts.year !== 0) return completed;
  const yearBefore = sameDayYearsLater(date, -1);
  if (yearBefore === null) return completed;
  const heldDates = judged.flatMap(datesHeldBy).sort();
  const place = placeOfYearBefore(date, yearBefore, heldDates, postMonth);
  if (place === null) return completed;
  if (place === "ahead_but_too_early_for_the_post") return { date, isYearToCheck: true };
  return { date: yearBefore, isYearToCheck: place === "ahead_of_the_dates" };
};

/**
 * The first day of a stage as YYYY-MM-DD, or null when the written text is no date. A day printed
 * without a year that is completed to a day after every date of the judged cabang is of the year
 * before, when that is among their dates, or shortly ahead of them and no earlier than the month
 * before the post.
 */
export const firstStageDayOf = (
  written: string,
  judged: readonly RepostCabangInput[],
  postDates: PostDates,
): string | null => readFirstStageDay(written, judged, postDates)?.date ?? null;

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

export const wordsOf = (text: string): string[] =>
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

type CabangOfLine = { written: string; named: RepostCabangInput | null };

// What stands in front of the name of a stage: among several cabang the one it belongs to, and with
// one cabang a written one that fits neither that cabang nor the lomba.
const cabangInTitleOf = (
  { written, named }: CabangOfLine,
  categories: readonly RepostCabangInput[],
  lombaName: string,
): string => {
  if (categories.length === 0) return "";
  if (categories.length > 1) return named?.title ?? written;
  const titles = categories.map((category) => category.title);
  const fitting = positionsNamedBy([...titles, lombaName], written);
  return fitting.length > 0 ? "" : written;
};

const titleOf = (name: string, cabangName: string): string => {
  if (name === "" || cabangName === "") return name;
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

const WORDS_FOR_A_DATE = new Set(REPEATABLE_DATES.flatMap(({ words }) => words));

const WORDS_OF_A_REPEAT = new Set([...PLAIN_FILLER_WORDS, ...WORDS_FOR_A_DATE]);

const JOINING_SIGNS: ReadonlySet<string> = new Set(["&", "+", "/", ","]);
const JOINS: ReadonlySet<string> = new Set(["dan", "and", ...JOINING_SIGNS]);
// Stands for a whole cabang title, so that a title with a join in it is not split. No name holds it.
const CABANG_TITLE = "*";

// The words of a text with each sign that joins two things kept as a word of its own.
const wordsAndSignsOf = (text: string): string[] =>
  normalizeSearchText(text).match(/[\p{L}\p{N}]+|[&+/,]/gu) ?? [];

const withTitleAsOneWord = (words: string[], title: readonly string[]): string[] => {
  const start = phraseStartIn(words, title);
  if (start === -1) return words;
  return [...words.slice(0, start), CABANG_TITLE, ...words.slice(start + title.length)];
};

// A name may write a cabang title with or without the signs of the title.
const nameWordsWithTitlesOf = (name: string, judged: readonly RepostCabangInput[]): string[] => {
  const titles = judged.flatMap(({ title }) => [wordsAndSignsOf(title), wordsOf(title)]);
  return titles.reduce(withTitleAsOneWord, wordsAndSignsOf(name));
};

const piecesBetweenJoinsOf = (words: readonly string[]): string[][] => {
  const pieces: string[][] = [[]];
  for (const word of words) {
    if (JOINS.has(word)) pieces.push([]);
    else pieces.at(-1)!.push(word);
  }
  return pieces;
};

const namesADate = (piece: readonly string[]): boolean =>
  piece.some((word) => WORDS_FOR_A_DATE.has(word));

const holdsNothingButTitles = (piece: readonly string[]): boolean =>
  piece.includes(CABANG_TITLE) && piece.every((word) => word === CABANG_TITLE || word === "lomba");

// A piece of titles alone belongs to the piece before it that names a date of a cabang. One that
// says "lomba" belongs only to a piece that says it too.
const withTitlesJoined = (pieces: readonly string[][]): string[][] =>
  pieces.reduce<string[][]>((joined, piece) => {
    const before = joined.at(-1) ?? [];
    const takesPiece = before.includes(CABANG_TITLE) && namesADate(before);
    const addsLomba = piece.includes("lomba") && !before.includes("lomba");
    if (!takesPiece || addsLomba || !holdsNothingButTitles(piece)) return [...joined, piece];
    return [...joined.slice(0, -1), [...before, ...piece]];
  }, []);

const isEventOfItsOwn = (piece: readonly string[]): boolean => {
  const isAboutLomba = piece.includes(CABANG_TITLE) || piece.includes("lomba");
  return isAboutLomba && !namesADate(piece);
};

// A line repeats a date when its name says nothing more than which dates, of which cabang, and for
// every judged cabang each of those dates is one of its days and each of its days one of them.
const isRepeatOfCabangDate = (
  name: string,
  { startDate, endDate }: RepostStageInput,
  judged: readonly RepostCabangInput[],
): boolean => {
  const words = nameWordsWithTitlesOf(name, judged);
  const nameWords = words.filter((word) => word !== CABANG_TITLE && !JOINING_SIGNS.has(word));
  const saysMore = nameWords.some((word) => !WORDS_OF_A_REPEAT.has(word));
  if (saysMore || judged.length === 0) return false;
  if (withTitlesJoined(piecesBetweenJoinsOf(words)).some(isEventOfItsOwn)) return false;

  const mentioned = REPEATABLE_DATES.filter((date) =>
    date.words.some((word) => nameWords.includes(word)),
  );
  if (mentioned.length === 0) return false;
  const days = endDate === null ? [startDate] : [startDate, endDate];
  return judged.every((cabang) => {
    const heldDates = mentioned.map(({ daysOf }) => daysOf(cabang));
    const isEveryDateOfTheLine = heldDates.every((held) => days.some((day) => held.includes(day)));
    const isEveryDayHeld = days.every((day) => heldDates.some((held) => held.includes(day)));
    return isEveryDateOfTheLine && isEveryDayHeld;
  });
};

const acceptedStageOf = (candidate: RepostStageInput): RepostStageInput | null => {
  try {
    return readRepostStages([candidate])[0] ?? null;
  } catch (error) {
    if (!(error instanceof RepostError)) throw error;
    return null;
  }
};

type ReadLine = {
  line: string;
  stage: RepostStageInput | null;
  // The cabang the days of the line are judged against.
  judged: readonly RepostCabangInput[];
  leftOut: LeftOutStage[];
  isYearToCheck: boolean;
};

/** The cabang of a proposal and the name of its lomba, which the stage lines are read against. */
export type StageLomba = {
  categories: readonly RepostCabangInput[];
  lombaName: string;
};

const readStageLine = (
  line: string,
  { categories, lombaName }: StageLomba,
  postDates: PostDates,
): ReadLine => {
  const titles = categories.map((category) => category.title);
  const { name, firstDay, lastDay, cabang } = stageLineOf(line, titles);
  const namedCabang = namedCabangOf(categories, cabang);
  const judged = judgedCabangOf(name, namedCabang, categories);
  const unread = { line, stage: null, judged, isYearToCheck: false };
  const first = readFirstStageDay(firstDay, judged, postDates);
  if (first === null) return { ...unread, leftOut: [{ line, reason: "no_day" }] };

  const { date: startDate, isYearToCheck } = first;
  const endDate = lastDayOf(lastDay, startDate, postDates.dateOf);
  const isLastDayUnread = lastDay !== "" && endDate === null;
  const written = { written: cabang, named: namedCabang };
  const title = titleOf(name, cabangInTitleOf(written, categories, lombaName));
  const stage = acceptedStageOf({ title, startDate, endDate });
  if (stage === null) return { ...unread, leftOut: [{ line, reason: "refused" }] };

  if (isRepeatOfCabangDate(name, stage, judged)) return { ...unread, leftOut: [] };
  const leftOut: LeftOutStage[] = isLastDayUnread ? [{ line, reason: "no_last_day" }] : [];
  return { line, stage, judged, leftOut, isYearToCheck };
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

const readDistinctStageLines = (
  lines: readonly string[],
  lomba: StageLomba,
  postDates: PostDates,
): ReadLine[] => {
  const read = lines
    .filter((line) => line.trim() !== "")
    .map((line) => readStageLine(line, lomba, postDates));
  return withoutRepeatedStages(read);
};

/**
 * The stages of the lines of an answer, for the cabang of its proposal, with each line that gave no
 * stage or lost its last day, and each stage whose year is to be checked. A line that repeats
 * another line, or a date a cabang holds, is in none of the lists. Each stage passes the reader of
 * the save alone.
 */
export const readingStagesOf = (
  lines: readonly string[],
  lomba: StageLomba,
  postDates: PostDates,
): ReadingStages => {
  const limited = withStagesInLimit(readDistinctStageLines(lines, lomba, postDates));
  return {
    stages: limited.flatMap(({ stage }) => (stage === null ? [] : [stage])),
    leftOut: limited.flatMap(({ leftOut }) => leftOut),
    yearToCheck: limited.flatMap(({ stage, isYearToCheck }) =>
      stage !== null && isYearToCheck ? [stage] : [],
    ),
  };
};

/** A stage the lines of an answer give, with the cabang its days were judged against. */
export type StageWithCabang = { stage: RepostStageInput; judged: readonly RepostCabangInput[] };

/** Every stage of the lines, also those past the limit of the save. */
export const stagesWithCabangOf = (
  lines: readonly string[],
  lomba: StageLomba,
  postDates: PostDates,
): StageWithCabang[] =>
  readDistinctStageLines(lines, lomba, postDates).flatMap(({ stage, judged }) =>
    stage === null ? [] : [{ stage, judged }],
  );

/**
 * The parts of a stage line with each day as YYYY-MM-DD, its year completed as the reader of the
 * stages completes it, or as written where it is no date.
 */
export const completedStageLineOf = (
  line: string,
  categories: readonly RepostCabangInput[],
  postDates: PostDates,
): StageLine => {
  const { dateOf } = postDates;
  const titles = categories.map((category) => category.title);
  const written = stageLineOf(line, titles);
  const namedCabang = namedCabangOf(categories, written.cabang);
  const judged = judgedCabangOf(written.name, namedCabang, categories);
  const startDate = firstStageDayOf(written.firstDay, judged, postDates);
  const lastDayParts = dayPartsOf(written.lastDay);
  const endDate =
    startDate === null
      ? lastDayParts && dateOf(lastDayParts)
      : lastDayOf(written.lastDay, startDate, dateOf);
  return {
    ...written,
    firstDay: startDate ?? written.firstDay,
    lastDay: endDate ?? written.lastDay,
  };
};
