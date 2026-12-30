// The points of the Linimasa of a repost: five at most that each stand for a date every cabang
// shares, and one per dated stage. A plain module, so the page of either visitor builds its points
// from the dates it is allowed to hold.

import type { CompetitionPhase } from "@/lib/competitions/competition-phase";
import { formatWibDateStamp } from "@/lib/dates/date-format";
import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { COMPETITION_PAGE_WORDS } from "@/lib/language/words/competition-page-words";
import { COMPETITION_TIMELINE_WORDS } from "@/lib/language/words/competition-timeline-words";
import type { RepostCabangView } from "@/server/reposts/repost-public-read";
import type { RepostStageInput } from "@/server/reposts/repost-stages";
import { END_OF_DAY_WIB, START_OF_DAY_WIB, wibInstant } from "@/server/reposts/repost-wib";
import type { LinimasaNode } from "./linimasa-nodes";

type OpeningDates = Pick<
  RepostCabangView,
  | "registrationStartAt"
  | "registrationEndAt"
  | "registrationEndHasTime"
  | "eventStartAt"
  | "eventEndAt"
>;

type LaterDates = Pick<
  RepostCabangView,
  "submissionDeadlineAt" | "submissionDeadlineHasTime" | "resultAnnouncementAt"
>;

/** The dates of one cabang. A visitor who is not signed in is handed the opening dates alone. */
export type TimelineCabang = OpeningDates & Partial<LaterDates>;

type TimelineState = { now: Date; phase: CompetitionPhase };

type StatedDate = { at: Date; hasTime: boolean };

// datesPerCabang holds, for each cabang in turn, what that cabang states for the point.
type Point = { key: string; label: string; datesPerCabang: StatedDate[][] };

const statedDateOf = (
  at: Date | null | undefined,
  hasTime: boolean | null | undefined,
): StatedDate[] => (at ? [{ at, hasTime: hasTime === true }] : []);

// A date that is shown with no clock time, whatever hour it is stored at.
const statedDayOf = (at: Date | null | undefined): StatedDate[] => statedDateOf(at, false);

// A first day with no last one is an event of that one day. The day is stored at its start, so the
// last day is its last minute.
const eventLastDayOf = ({ eventStartAt, eventEndAt }: TimelineCabang): Date | null => {
  if (eventEndAt || !eventStartAt) return eventEndAt;
  return wibInstant(formatWibDateStamp(eventStartAt), END_OF_DAY_WIB);
};

const pointsOf = (cabang: readonly TimelineCabang[], language: AppLanguage): Point[] => {
  const { nodes } = wordsIn(COMPETITION_TIMELINE_WORDS, language);
  const words = wordsIn(COMPETITION_PAGE_WORDS, language);
  return [
    {
      key: "registration-start",
      label: nodes.registrationStart,
      datesPerCabang: cabang.map((entry) => statedDayOf(entry.registrationStartAt)),
    },
    {
      key: "registration-close",
      label: words.registrationCloses,
      datesPerCabang: cabang.map((entry) =>
        statedDateOf(entry.registrationEndAt, entry.registrationEndHasTime),
      ),
    },
    {
      key: "submission",
      label: words.submissionDeadline,
      datesPerCabang: cabang.map((entry) =>
        statedDateOf(entry.submissionDeadlineAt, entry.submissionDeadlineHasTime),
      ),
    },
    {
      key: "event",
      label: words.eventDates,
      datesPerCabang: cabang.map((entry) => [
        ...statedDayOf(entry.eventStartAt),
        ...statedDayOf(eventLastDayOf(entry)),
      ]),
    },
    {
      key: "results",
      label: words.resultsAnnouncement,
      datesPerCabang: cabang.map((entry) => statedDayOf(entry.resultAnnouncementAt)),
    },
  ];
};

const wibDaysOf = (dates: StatedDate[]): string =>
  dates.map((date) => formatWibDateStamp(date.at)).join(" ");

// Every cabang's dates when all of them state the same WIB days, else none.
const sharedDatesOf = (datesPerCabang: StatedDate[][]): StatedDate[] => {
  const [firstCabangDates = []] = datesPerCabang;
  const firstCabangDays = wibDaysOf(firstCabangDates);
  const isShared = datesPerCabang.every((dates) => wibDaysOf(dates) === firstCabangDays);
  return isShared ? datesPerCabang.flat() : [];
};

// No node for a point with no shared date. The range is named only across two WIB days, and a
// clock time only when every stated date is the same instant and has one. Within one day the point
// stands at its latest date, so it has not passed while a cabang is still ahead.
const nodesOfPoint = (
  { key, label, datesPerCabang }: Point,
  state: TimelineState,
): LinimasaNode[] => {
  const dates = sharedDatesOf(datesPerCabang);
  if (dates.length === 0) return [];
  const instants = dates.map((date) => date.at.getTime());
  const earliest = new Date(Math.min(...instants));
  const latest = new Date(Math.max(...instants));
  const spansDays = formatWibDateStamp(earliest) !== formatWibDateStamp(latest);
  const isOneInstant = earliest.getTime() === latest.getTime();
  const isCloseAhead = key === "registration-close" && latest.getTime() > state.now.getTime();
  return [
    {
      key,
      label,
      at: (spansDays ? earliest : latest).toISOString(),
      endsAt: spansDays ? latest.toISOString() : null,
      hasTime: isOneInstant && dates.every((date) => date.hasTime),
      badge: null,
      note: null,
      isKeyDate: isCloseAhead && state.phase !== "cancelled",
      isLate: false,
    },
  ];
};

// A stage of one day stands at the end of that day, so it has not passed while the day runs.
const nodeOfStage = (
  { title, startDate, endDate }: RepostStageInput,
  position: number,
): LinimasaNode => {
  const firstDay = wibInstant(startDate, START_OF_DAY_WIB).toISOString();
  const lastDayEnd = wibInstant(endDate ?? startDate, END_OF_DAY_WIB).toISOString();
  return {
    key: `stage-${position}`,
    label: title,
    at: endDate === null ? lastDayEnd : firstDay,
    endsAt: endDate === null ? null : lastDayEnd,
    hasTime: false,
    badge: null,
    note: null,
    isKeyDate: false,
    isLate: false,
  };
};

const byStandingDate = (first: LinimasaNode, second: LinimasaNode): number =>
  Date.parse(first.at!) - Date.parse(second.at!);

const byStandingDay = (first: LinimasaNode, second: LinimasaNode): number => {
  const firstDay = formatWibDateStamp(new Date(first.at!));
  const secondDay = formatWibDateStamp(new Date(second.at!));
  return firstDay.localeCompare(secondDay);
};

/**
 * The other dates of a repost and one point per stage, in the order of the day each stands at. On one
 * day another date comes before a stage.
 */
export const withStageNodes = (
  dateNodes: readonly LinimasaNode[],
  stages: readonly RepostStageInput[],
): LinimasaNode[] => [...dateNodes, ...stages.map(nodeOfStage)].sort(byStandingDay);

/**
 * The Linimasa of a repost: one point per kind of shared date and one per stage, in the order of the
 * day each stands at. On one day a shared date comes before a stage.
 */
export const repostTimelineNodesOf = (
  cabang: readonly TimelineCabang[],
  state: TimelineState,
  language: AppLanguage,
  stages: readonly RepostStageInput[] = [],
): LinimasaNode[] => {
  const sharedDateNodes = pointsOf(cabang, language)
    .flatMap((point) => nodesOfPoint(point, state))
    .sort(byStandingDate);
  return withStageNodes(sharedDateNodes, stages);
};
