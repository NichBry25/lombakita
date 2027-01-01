import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/instagram-worker/instagram-open-cabang");

import { logger } from "@/lib/logger";
import {
  isClosedBefore,
  openNowCabangNameOf,
  withPosterValuesAsDefault,
} from "@/server/instagram-worker/instagram-post-checks";
import { isBody, type Body } from "@/server/reposts/repost-body-readers";
import type { RepostInput } from "@/server/reposts/repost-fields";
import {
  checkedReadingOfAnswer,
  completedDayOf,
  disputedStageOf,
  isStageNamed,
  parseReadingCheckLine,
  type CheckedRepostReading,
  type ParsedReadingCheckLine,
  type ReadingSource,
} from "@/server/reposts/repost-reading-checks";
import {
  completeDate,
  objectsOf,
  printedYearOf,
  textOf,
  textsOf,
  tidyText,
  type CalendarMonth,
  type JsonObject,
} from "@/server/reposts/repost-reading-proposal";
import { positionsNamedBy, stageLineOf } from "@/server/reposts/repost-reading-stages";

type OpenCabangRead = {
  answer: unknown;
  reading: CheckedRepostReading;
  sentSources: ReadingSource[];
  // The month the reading's dates were completed from.
  yearReference: CalendarMonth;
};

export type OpenCabangReading = { answer: unknown; reading: CheckedRepostReading };

type CabangState = "closed" | "open" | "no_category";

type Judging = {
  answer: Body;
  sentSources: readonly ReadingSource[];
  yearReference: CalendarMonth;
  now: Date;
};

type CheckLine = { line: unknown; positions: number[] };

type StageNaming = {
  titles: readonly string[];
  stageLines: readonly string[];
  yearReference: CalendarMonth;
};

const positionsNamedByStageLine = (line: string, titles: readonly string[]): number[] =>
  positionsNamedBy(titles, tidyText(stageLineOf(line, titles).cabang));

// The first and last day of a stage line, completed as the values of a differ line are.
const daysOfStageLine = (line: string, yearReference: CalendarMonth): string[] => {
  const { firstDay, lastDay } = stageLineOf(line);
  return [firstDay, lastDay].map((day) => completedDayOf(day, yearReference));
};

const isStageLineNamed = (line: string, stageName: string, titles: readonly string[]): boolean => {
  const { name, cabang } = stageLineOf(line, titles);
  const positions = positionsNamedByStageLine(line, titles);
  const namedTitles = positions.length === 1 ? positions.map((position) => titles[position]!) : [];
  return isStageNamed(name, stageName, [cabang, ...namedTitles]);
};

// A check line on a stage names the stage, so its cabang are those of the stage line it disputes,
// or of every stage line of that name when its days do not tell them apart.
const positionsNamedByStageName = (
  { cabang: stageName, values }: ParsedReadingCheckLine,
  { stageLines, titles, yearReference }: StageNaming,
): number[] => {
  const namedLines = stageLines.filter((line) => isStageLineNamed(line, stageName, titles));
  const disputed = disputedStageOf(
    namedLines,
    (line) => daysOfStageLine(line, yearReference),
    values.map(({ value }) => completedDayOf(value, yearReference)),
  );
  const concerned = disputed === null ? namedLines : [disputed];
  return concerned.flatMap((line) => positionsNamedByStageLine(line, titles));
};

const positionsNamedByLine = (line: unknown, naming: StageNaming): number[] => {
  const { titles } = naming;
  if (typeof line !== "string") return [];
  const openNowName = openNowCabangNameOf(line);
  if (openNowName !== null) return positionsNamedBy(titles, openNowName);
  const parsed = parseReadingCheckLine(line);
  // A line on a guidebook link is about the whole lomba, so a closed cabang never takes it out.
  if (parsed === null || parsed.field === "guidebook_link") return [];
  if (parsed.field === "stage") return positionsNamedByStageName(parsed, naming);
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
  const reading = checkedReadingOfAnswer(alone, judging.sentSources, judging.yearReference);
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
  const stageLines = textsOf(answer.stages);
  const { sentSources, yearReference } = read;
  const naming = { titles, stageLines, yearReference };
  const checkLines = lines.map((line) => ({
    line,
    positions: positionsNamedByLine(line, naming),
  }));
  const judging = { answer, sentSources, yearReference, now };

  const states = cabang.map((one, position) =>
    stateOfCabang(judging, one, linesNaming(checkLines, position)),
  );
  if (!states.includes("closed") || !states.includes("open")) return asGiven;

  const openCabang = cabang.filter((_, position) => states[position] !== "closed");
  const keptLines = checkLines
    .filter((entry) => !namesOnlyClosedCabang(entry.positions, states))
    .map((entry) => entry.line);
  const keptStages = stageLines.filter(
    (line) => !namesOnlyClosedCabang(positionsNamedByStageLine(line, titles), states),
  );
  const withoutClosed = {
    ...answer,
    cabang: openCabang,
    stages: keptStages,
    reading_checks: keptLines,
  };
  const reading = checkedReadingOfAnswer(withoutClosed, sentSources, yearReference);
  return { answer: withoutClosed, reading };
};

const isDateWithoutPrintedYear = (parts: unknown, yearReference: CalendarMonth): boolean =>
  completeDate(parts, yearReference) !== null && printedYearOf(parts) === null;

// In a differ line a year that is not printed is written as 0000.
const isPosterCloseWithoutYear = (line: unknown): boolean => {
  if (typeof line !== "string") return false;
  const parsed = parseReadingCheckLine(line);
  if (parsed === null || parsed.field !== "registration_close") return false;
  return parsed.values.some(
    ({ source, value }) => source === "poster" && value.startsWith("0000-"),
  );
};

// A close date stands in a cabang of the answer, or on its poster where the sources differ.
const holdsCloseWithoutPrintedYear = (answer: unknown, yearReference: CalendarMonth): boolean => {
  if (!isBody(answer)) return false;
  const lines: unknown[] = Array.isArray(answer.reading_checks) ? answer.reading_checks : [];
  if (lines.some(isPosterCloseWithoutYear)) return true;
  return objectsOf(answer.cabang).some((cabang) =>
    isDateWithoutPrintedYear(cabang.registration_close, yearReference),
  );
};

type ClosedPost = {
  postId: string;
  answer: unknown;
  // The draft the post would have made, whose cabang have all closed.
  proposal: RepostInput;
  yearReference: CalendarMonth;
};

/** Logs the close dates of a closed post when a year of one of them was not printed. */
export const logClosedByCompletedYear = ({
  postId,
  answer,
  proposal,
  yearReference,
}: ClosedPost): void => {
  if (!holdsCloseWithoutPrintedYear(answer, yearReference)) return;
  const closeDates = (proposal.categories ?? []).flatMap(
    (category) => category.registrationEnd?.date ?? [],
  );
  logger.info("instagram.worker.closed_by_completed_year", { postId, closeDates });
};
