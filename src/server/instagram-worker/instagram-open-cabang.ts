import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/instagram-worker/instagram-open-cabang");

import {
  isClosedBefore,
  openNowCabangNameOf,
  withPosterValuesAsDefault,
} from "@/server/instagram-worker/instagram-post-checks";
import { isBody, type Body } from "@/server/reposts/repost-body-readers";
import {
  checkedReadingOfAnswer,
  parseReadingCheckLine,
  type CheckedRepostReading,
  type ReadingSource,
} from "@/server/reposts/repost-reading-checks";
import {
  calendarMonthInWib,
  objectsOf,
  textOf,
  tidyText,
  type CalendarMonth,
  type JsonObject,
} from "@/server/reposts/repost-reading-proposal";

type OpenCabangRead = {
  answer: unknown;
  reading: CheckedRepostReading;
  sentSources: ReadingSource[];
};

type OpenCabangReading = { answer: unknown; reading: CheckedRepostReading };

type CabangState = "closed" | "open" | "no_category";

type Judging = {
  answer: Body;
  sentSources: readonly ReadingSource[];
  today: CalendarMonth;
  now: Date;
};

type CheckLine = { line: unknown; positions: number[] };

const wordsOf = (text: string): string[] =>
  text.split(/[^\p{L}\p{N}]+/u).filter((word) => word !== "");

const holdsAsWholeWords = (text: string, part: string): boolean => {
  const partWords = wordsOf(part);
  if (partWords.length === 0) return false;
  const words = wordsOf(text);
  for (let start = 0; start + partWords.length <= words.length; start += 1) {
    const isMatch = partWords.every((word, offset) => words[start + offset] === word);
    if (isMatch) return true;
  }
  return false;
};

const positionsWhere = (titles: readonly string[], test: (title: string) => boolean): number[] =>
  titles.flatMap((title, position) => (test(title) ? [position] : []));

const positionsNamedBy = (titles: readonly string[], name: string): number[] => {
  if (name === "") return titles.map((_, position) => position);
  const equal = positionsWhere(titles, (title) => title === name);
  if (equal.length > 0) return equal;
  return positionsWhere(
    titles,
    (title) => holdsAsWholeWords(title, name) || holdsAsWholeWords(name, title),
  );
};

const positionsNamedByLine = (line: unknown, titles: readonly string[]): number[] => {
  if (typeof line !== "string") return [];
  const openNowName = openNowCabangNameOf(line);
  if (openNowName !== null) return positionsNamedBy(titles, openNowName);
  const parsed = parseReadingCheckLine(line);
  // A line on a guidebook link is about the whole lomba, so a closed cabang never takes it out.
  if (parsed === null || parsed.field === "guidebook_link") return [];
  return positionsNamedBy(titles, tidyText(parsed.cabang));
};

const cabangTitleOf = (cabang: JsonObject): string => tidyText(textOf(cabang.competition_title));

// A cabang is read alone so that no value of another cabang decides whether it has closed.
const stateOfCabang = (
  judging: Judging,
  cabang: JsonObject,
  linesNamingIt: unknown[],
): CabangState => {
  const alone = { ...judging.answer, cabang: [cabang], reading_checks: linesNamingIt };
  const reading = checkedReadingOfAnswer(alone, judging.sentSources, judging.today);
  const [category] = withPosterValuesAsDefault(reading).categories ?? [];
  if (category === undefined) return "no_category";
  return isClosedBefore(category, judging.now) ? "closed" : "open";
};

const linesNaming = (checkLines: CheckLine[], position: number): unknown[] =>
  checkLines.filter((entry) => entry.positions.includes(position)).map((entry) => entry.line);

const namesOnlyClosedCabang = (positions: number[], states: CabangState[]): boolean =>
  positions.length > 0 && positions.every((position) => states[position] === "closed");

/**
 * The answer and checked reading of the post as if it had printed its open cabang only, or the given
 * answer with read.reading itself when no cabang has closed or none is open. The reading is built
 * again from the answer because the contacts and the organiser are still gathered from every cabang
 * of the answer. The given answer is never changed.
 */
export const readingOfOpenCabang = (read: OpenCabangRead, now: Date): OpenCabangReading => {
  const { answer } = read;
  const asGiven = { answer, reading: read.reading };
  if (!isBody(answer)) return asGiven;
  const cabang = objectsOf(answer.cabang);
  const lines: unknown[] = Array.isArray(answer.reading_checks) ? answer.reading_checks : [];
  const titles = cabang.map(cabangTitleOf);
  const checkLines = lines.map((line) => ({ line, positions: positionsNamedByLine(line, titles) }));
  const today = calendarMonthInWib(now);
  const judging = { answer, sentSources: read.sentSources, today, now };

  const states = cabang.map((one, position) =>
    stateOfCabang(judging, one, linesNaming(checkLines, position)),
  );
  if (!states.includes("closed") || !states.includes("open")) return asGiven;

  const openCabang = cabang.filter((_, position) => states[position] !== "closed");
  const keptLines = checkLines
    .filter((entry) => !namesOnlyClosedCabang(entry.positions, states))
    .map((entry) => entry.line);
  const withoutClosed = { ...answer, cabang: openCabang, reading_checks: keptLines };
  const reading = checkedReadingOfAnswer(withoutClosed, read.sentSources, today);
  return { answer: withoutClosed, reading };
};
