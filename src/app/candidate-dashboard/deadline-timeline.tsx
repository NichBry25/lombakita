"use client";

import { useState } from "react";
import { useLanguage } from "@/components/language/language-context";
import { useWords } from "@/components/language/use-words";
import { IconButton, type IconButtonVariant, type IconName } from "@/components/ui";
import { DATE_LOCALES, spellShortMonth, WIB_TIME_ZONE } from "@/lib/dates/date-format";
import type { AppLanguage } from "@/lib/language/app-languages";
import { CANDIDATE_DASHBOARD_WORDS } from "@/lib/language/words/candidate-dashboard-words";
import { COMPETITION_TIMELINE_WORDS } from "@/lib/language/words/competition-timeline-words";
import {
  countdownLabelOf,
  daysFromToday,
  isNearDeadline,
  isWibWeekend,
  wibDayNumber,
  wibWeekdayName,
} from "./dashboard-dates";

export type TimelineDeadline = {
  kind: "registration_closes" | "event_starts";
  // ISO string, so the server hands it to this client part unchanged.
  date: string;
  title: string;
};

// Eighteen days fit the wide layout with room for a name on each pill. The view opens two days
// before today so the today line is not on the edge.
const WINDOW_DAYS = 18;
const DAYS_BEFORE_TODAY = 2;
const DAY_MS = 24 * 60 * 60 * 1000;

const LANES: { kind: TimelineDeadline["kind"] }[] = [
  { kind: "registration_closes" },
  { kind: "event_starts" },
];

const STRIP_DATE_SHAPES = {
  dayMonth: { day: "numeric", month: "short" },
  monthYear: { month: "short", year: "numeric" },
  day: { day: "numeric" },
} satisfies Record<string, Intl.DateTimeFormatOptions>;

const formatStripDate = (
  date: Date,
  shape: keyof typeof STRIP_DATE_SHAPES,
  language: AppLanguage,
): string => {
  const options = { ...STRIP_DATE_SHAPES[shape], timeZone: WIB_TIME_ZONE };
  const formatter = new Intl.DateTimeFormat(DATE_LOCALES[language], options);
  const text = formatter.format(date);
  return spellShortMonth(text, language);
};

// A WIB day number back to a moment at WIB noon of that day, so formatting cannot slip a day.
const momentOfDay = (dayNumber: number): Date => new Date(dayNumber * DAY_MS + 5 * 60 * 60 * 1000);

const rangeLabelOf = (firstDay: number, lastDay: number, language: AppLanguage): string => {
  const first = momentOfDay(firstDay);
  const last = momentOfDay(lastDay);
  const firstMonthYear = formatStripDate(first, "monthYear", language);
  const lastMonthYear = formatStripDate(last, "monthYear", language);
  if (firstMonthYear === lastMonthYear) {
    const firstDayText = formatStripDate(first, "day", language);
    const lastDayText = formatStripDate(last, "day", language);
    return `${firstDayText}–${lastDayText} ${lastMonthYear}`;
  }
  const firstDayMonth = formatStripDate(first, "dayMonth", language);
  const lastDayMonth = formatStripDate(last, "dayMonth", language);
  const lastYear = lastMonthYear.split(" ").pop();
  return `${firstDayMonth} – ${lastDayMonth} ${lastYear}`;
};

const dayLabelOf = (day: number, language: AppLanguage): string => {
  const shortWeekday = wibWeekdayName(day, language).slice(0, 3);
  return `${shortWeekday} ${formatStripDate(momentOfDay(day), "dayMonth", language)}`;
};

// The pill of one deadline with its dot, as the wide strip and the phone strip both draw it.
function DeadlineMarker({ deadline, now }: { deadline: TimelineDeadline; now: Date }) {
  const language = useLanguage();
  const days = daysFromToday(new Date(deadline.date), now);
  return (
    <>
      <span className="deadline-timeline-dot" aria-hidden="true" />
      <span className="deadline-timeline-pill">
        <span className="deadline-timeline-title">{deadline.title}</span>
        <span className="deadline-timeline-countdown" data-near={isNearDeadline(days) || undefined}>
          {countdownLabelOf(days, language)}
        </span>
      </span>
    </>
  );
}

// The phone strip: the same window turned on its side, one row per day.
function DeadlineDayRows({
  deadlines,
  days,
  todayDay,
  now,
  onMove,
}: {
  deadlines: TimelineDeadline[];
  days: number[];
  todayDay: number;
  now: Date;
  onMove: (direction: -1 | 1) => void;
}) {
  const language = useLanguage();
  const words = useWords(CANDIDATE_DASHBOARD_WORDS).timeline;
  const { todayMarker } = useWords(COMPETITION_TIMELINE_WORDS);

  return (
    <div className="deadline-timeline-phone">
      <ul className="deadline-timeline-legend" aria-label={words.legendName}>
        {LANES.map((lane) => (
          <li key={lane.kind} className="deadline-timeline-item" data-kind={lane.kind}>
            <span className="deadline-timeline-dot" aria-hidden="true" />
            {words.laneNames[lane.kind]}
          </li>
        ))}
      </ul>
      <div className="brand-band deadline-timeline-rows-frame">
        <ol className="deadline-timeline-rows" aria-label={words.dayRowsName}>
          {days.map((day) => {
            const weekday = wibWeekdayName(day, language);
            const isWeekend = isWibWeekend(day);
            const isToday = day === todayDay;
            const dayDeadlines = deadlines.filter(
              (deadline) => wibDayNumber(new Date(deadline.date)) === day,
            );
            return (
              <li
                key={day}
                className="deadline-timeline-row"
                data-weekend={isWeekend || undefined}
                data-today={isToday || undefined}
              >
                {isToday ? (
                  <span className="deadline-timeline-row-today" aria-hidden="true">
                    <span>
                      {`${todayMarker} · `}
                      <time dateTime={now.toISOString()}>{dayLabelOf(todayDay, language)}</time>
                    </span>
                  </span>
                ) : null}
                <span className="deadline-timeline-row-day">
                  <span className="data-text">
                    <time dateTime={momentOfDay(day).toISOString()}>
                      {formatStripDate(momentOfDay(day), "day", language)}
                    </time>
                  </span>
                  <abbr title={weekday}>{weekday.charAt(0)}</abbr>
                </span>
                <ul className="deadline-timeline-row-items">
                  {dayDeadlines.map((deadline, index) => (
                    <li
                      key={`${deadline.kind}-${deadline.title}-${index}`}
                      className="deadline-timeline-item"
                      data-kind={deadline.kind}
                    >
                      <DeadlineMarker deadline={deadline} now={now} />
                    </li>
                  ))}
                </ul>
              </li>
            );
          })}
        </ol>
        <WindowButtons
          earlierIcon="arrow-up"
          laterIcon="arrow-down"
          variant="plain"
          className="deadline-timeline-nav-phone"
          onMove={onMove}
        />
      </div>
    </div>
  );
}

function TimelinePill({
  deadline,
  row,
  firstDay,
  now,
}: {
  deadline: TimelineDeadline;
  // Pills of one lane stack, one row each, so two on the same day never cover each other.
  row: number;
  firstDay: number;
  now: Date;
}) {
  const date = new Date(deadline.date);
  const dayIndex = wibDayNumber(date) - firstDay;
  // A pill on the right half of the view hangs to the left of its dot so it stays inside.
  const side = dayIndex < WINDOW_DAYS / 2 ? "end" : "start";
  return (
    <li
      className="deadline-timeline-item"
      data-kind={deadline.kind}
      data-side={side}
      style={{ ["--day-index" as string]: dayIndex, ["--row" as string]: row }}
    >
      <DeadlineMarker deadline={deadline} now={now} />
    </li>
  );
}

// The wide strip moves sideways and the phone strip moves down, so each breakpoint shows its own
// pair of arrows. The wide pair sits in the heading row and the phone pair inside the day panel. Both pairs say earlier and later, never left and right.
function WindowButtons({
  earlierIcon,
  laterIcon,
  variant,
  className,
  onMove,
}: {
  earlierIcon: IconName;
  laterIcon: IconName;
  variant: IconButtonVariant;
  className: string;
  onMove: (direction: -1 | 1) => void;
}) {
  const words = useWords(CANDIDATE_DASHBOARD_WORDS).timeline;

  return (
    <>
      <IconButton
        icon={earlierIcon}
        variant={variant}
        label={words.earlierButton}
        className={className}
        data-direction="earlier"
        onClick={() => onMove(-1)}
      />
      <IconButton
        icon={laterIcon}
        variant={variant}
        label={words.laterButton}
        className={className}
        data-direction="later"
        onClick={() => onMove(1)}
      />
    </>
  );
}

// The strip opens on today. When no deadline falls in that view it opens on the first deadline
// instead, so the candidate sees something without pressing the arrow.
const openingFirstDayOf = (deadlines: TimelineDeadline[], todayDay: number): number => {
  const todayView = todayDay - DAYS_BEFORE_TODAY;
  const deadlineDays = deadlines.map((deadline) => wibDayNumber(new Date(deadline.date)));
  const hasDeadlineInTodayView = deadlineDays.some(
    (day) => day >= todayView && day < todayView + WINDOW_DAYS,
  );
  if (hasDeadlineInTodayView || deadlineDays.length === 0) return todayView;
  return Math.min(...deadlineDays) - DAYS_BEFORE_TODAY;
};

/** Tenggat mendatang: the candidate's deadlines on a strip of days, one lane per kind. */
export function DeadlineTimeline({
  deadlines,
  nowIso,
}: {
  deadlines: TimelineDeadline[];
  nowIso: string;
}) {
  const language = useLanguage();
  const words = useWords(CANDIDATE_DASHBOARD_WORDS).timeline;
  const { todayMarker } = useWords(COMPETITION_TIMELINE_WORDS);
  const now = new Date(nowIso);
  const todayDay = wibDayNumber(now);
  const [firstDay, setFirstDay] = useState(() => openingFirstDayOf(deadlines, todayDay));
  const lastDay = firstDay + WINDOW_DAYS - 1;
  const days = Array.from({ length: WINDOW_DAYS }, (_, index) => firstDay + index);
  const inView = deadlines.filter((deadline) => {
    const day = wibDayNumber(new Date(deadline.date));
    return day >= firstDay && day <= lastDay;
  });
  const moveWindow = (direction: -1 | 1) =>
    setFirstDay((current) => current + direction * WINDOW_DAYS);
  const todayIndex = todayDay - firstDay;
  const showsToday = todayIndex >= 0 && todayIndex < WINDOW_DAYS;

  return (
    <section
      className="content-section deadline-timeline-block"
      aria-labelledby="deadlines-heading"
    >
      <div className="section-heading">
        <h2 id="deadlines-heading">{words.heading}</h2>
        <div className="deadline-timeline-nav">
          <p className="record-meta">
            {words.shownRangeLead}{" "}
            <strong>
              <time dateTime={momentOfDay(firstDay).toISOString()}>
                {rangeLabelOf(firstDay, lastDay, language)}
              </time>
            </strong>
          </p>
          <WindowButtons
            earlierIcon="arrow-left"
            laterIcon="arrow-right"
            variant="outline"
            className="deadline-timeline-nav-wide"
            onMove={moveWindow}
          />
        </div>
      </div>
      {/* Below 640px the wide strip is hidden and DeadlineDayRows shows the same window down the screen. */}
      <div className="deadline-timeline-scroll">
        <div
          className="brand-band deadline-timeline"
          style={{ ["--window-days" as string]: WINDOW_DAYS }}
        >
          {showsToday ? (
            <div
              className="deadline-timeline-today"
              style={{ ["--day-index" as string]: todayIndex }}
              aria-hidden="true"
            >
              <span>
                {`${todayMarker} · `}
                <time dateTime={now.toISOString()}>{dayLabelOf(todayDay, language)}</time>
              </span>
            </div>
          ) : null}
          {LANES.map((lane, laneIndex) => {
            const laneItems = inView.filter((deadline) => deadline.kind === lane.kind);
            return (
              <div
                key={lane.kind}
                className="deadline-timeline-lane"
                style={{ ["--lane-row" as string]: laneIndex + 2 }}
              >
                <span className="deadline-timeline-lane-label">{words.laneNames[lane.kind]}</span>
                <ul
                  className="deadline-timeline-track"
                  style={{ ["--rows" as string]: Math.max(laneItems.length, 1) }}
                >
                  {laneItems.map((deadline, index) => (
                    <TimelinePill
                      key={`${deadline.date}-${deadline.title}-${index}`}
                      deadline={deadline}
                      row={index}
                      firstDay={firstDay}
                      now={now}
                    />
                  ))}
                </ul>
              </div>
            );
          })}
          <ol className="deadline-timeline-axis" aria-label={words.dayAxisName}>
            <li className="deadline-timeline-axis-spacer" aria-hidden="true" />
            {days.map((day) => {
              const weekday = wibWeekdayName(day, language);
              const isWeekend = isWibWeekend(day);
              return (
                <li key={day} data-weekend={isWeekend || undefined}>
                  <span className="data-text">
                    <time dateTime={momentOfDay(day).toISOString()}>
                      {formatStripDate(momentOfDay(day), "day", language)}
                    </time>
                  </span>
                  <abbr title={weekday}>{weekday.charAt(0)}</abbr>
                </li>
              );
            })}
          </ol>
        </div>
      </div>
      <DeadlineDayRows
        deadlines={inView}
        days={days}
        todayDay={todayDay}
        now={now}
        onMove={moveWindow}
      />
    </section>
  );
}
