// The points of the Linimasa of a repost, five at most, each over the dates of every cabang. A plain
// module, so the page of either visitor builds its points from the dates it is allowed to hold.

import type { CompetitionPhase } from "@/lib/competitions/competition-phase";
import { formatWibDateStamp } from "@/lib/dates/date-format";
import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { COMPETITION_PAGE_WORDS } from "@/lib/language/words/competition-page-words";
import { COMPETITION_TIMELINE_WORDS } from "@/lib/language/words/competition-timeline-words";
import type { RepostCabangView } from "@/server/reposts/repost-public-read";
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

type Point = { key: string; label: string; dates: StatedDate[] };

const statedDateOf = (
  at: Date | null | undefined,
  hasTime: boolean | null | undefined,
): StatedDate[] => (at ? [{ at, hasTime: hasTime === true }] : []);

// A date that is shown with no clock time, whatever hour it is stored at.
const statedDayOf = (at: Date | null | undefined): StatedDate[] => statedDateOf(at, false);

const pointsOf = (cabang: readonly TimelineCabang[], language: AppLanguage): Point[] => {
  const { nodes } = wordsIn(COMPETITION_TIMELINE_WORDS, language);
  const words = wordsIn(COMPETITION_PAGE_WORDS, language);
  return [
    {
      key: "registration-start",
      label: nodes.registrationStart,
      dates: cabang.flatMap((entry) => statedDayOf(entry.registrationStartAt)),
    },
    {
      key: "registration-close",
      label: words.registrationCloses,
      dates: cabang.flatMap((entry) =>
        statedDateOf(entry.registrationEndAt, entry.registrationEndHasTime),
      ),
    },
    {
      key: "submission",
      label: words.submissionDeadline,
      dates: cabang.flatMap((entry) =>
        statedDateOf(entry.submissionDeadlineAt, entry.submissionDeadlineHasTime),
      ),
    },
    {
      key: "event",
      label: words.eventDates,
      dates: cabang.flatMap((entry) => [
        ...statedDayOf(entry.eventStartAt),
        ...statedDayOf(entry.eventEndAt),
      ]),
    },
    {
      key: "results",
      label: words.resultsAnnouncement,
      dates: cabang.flatMap((entry) => statedDayOf(entry.resultAnnouncementAt)),
    },
  ];
};

// No node for a point that no cabang states. The range is named only across two WIB days, and a
// clock time only when every stated date is the same instant and has one.
const nodesOfPoint = ({ key, label, dates }: Point, state: TimelineState): LinimasaNode[] => {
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
      at: earliest.toISOString(),
      endsAt: spansDays ? latest.toISOString() : null,
      hasTime: isOneInstant && dates.every((date) => date.hasTime),
      badge: null,
      note: null,
      isKeyDate: isCloseAhead && state.phase !== "cancelled",
      isLate: key === "results" && state.phase === "results_overdue",
    },
  ];
};

const byEarliestDate = (first: LinimasaNode, second: LinimasaNode): number =>
  Date.parse(first.at!) - Date.parse(second.at!);

/** The Linimasa of a repost: one point per kind of date, in the order of its earliest date. */
export const repostTimelineNodesOf = (
  cabang: readonly TimelineCabang[],
  state: TimelineState,
  language: AppLanguage,
): LinimasaNode[] =>
  pointsOf(cabang, language)
    .flatMap((point) => nodesOfPoint(point, state))
    .sort(byEarliestDate);
