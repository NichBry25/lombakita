"use client";

import { Fragment } from "react";
import { useLanguage } from "@/components/language/language-context";
import { useWords } from "@/components/language/use-words";
import { ScrollArrowsTrack } from "@/components/ui";
import { DATE_LOCALES, spellShortMonth } from "@/lib/dates/date-format";
import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { COMPETITION_TIMELINE_WORDS } from "@/lib/language/words/competition-timeline-words";

export type { LinimasaNode } from "./linimasa-nodes";
import type { LinimasaNode } from "./linimasa-nodes";

type NodeState = "done" | "key" | "next" | "late" | "ahead";

const WIB = "Asia/Jakarta";
const dateWriterOf = (language: AppLanguage, options: Intl.DateTimeFormatOptions) => {
  const format = new Intl.DateTimeFormat(DATE_LOCALES[language], { ...options, timeZone: WIB });
  return (date: Date): string => spellShortMonth(format.format(date), language);
};

const dateWritersOf = (language: AppLanguage) => ({
  dayMonthYear: dateWriterOf(language, { day: "numeric", month: "short", year: "numeric" }),
  dayMonth: dateWriterOf(language, { day: "numeric", month: "short" }),
  dayOnly: dateWriterOf(language, { day: "numeric" }),
  monthYear: dateWriterOf(language, { month: "short", year: "numeric" }),
  clock: dateWriterOf(language, { hour: "2-digit", minute: "2-digit", hour12: false }),
});

const DATE_WRITERS: Record<AppLanguage, ReturnType<typeof dateWritersOf>> = {
  id: dateWritersOf("id"),
  en: dateWritersOf("en"),
};

// "22 Des 2026", "23–26 Des 2026" within one month, "31 Des – 2 Jan" across months.
const dateTextOf = (node: LinimasaNode, language: AppLanguage): string => {
  if (node.at === null) return wordsIn(COMPETITION_TIMELINE_WORDS, language).dateNotStated;
  const { dayMonthYear, dayMonth, dayOnly, monthYear } = DATE_WRITERS[language];
  const start = new Date(node.at);
  if (node.endsAt === null) return dayMonthYear(start);
  const end = new Date(node.endsAt);
  if (dayMonthYear(start) === dayMonthYear(end)) return dayMonthYear(start);
  if (monthYear(start) === monthYear(end)) {
    return `${dayOnly(start)}–${dayMonthYear(end)}`;
  }
  return `${dayMonth(start)} – ${dayMonth(end)}`;
};

// A node without a date never counts as passed.
const lastMomentOf = (node: LinimasaNode): number =>
  node.at === null ? Number.POSITIVE_INFINITY : Date.parse(node.endsAt ?? node.at);

const statesOf = (nodes: LinimasaNode[], now: number): NodeState[] => {
  const firstAhead = nodes.findIndex((node) => lastMomentOf(node) >= now);
  return nodes.map((node, index) => {
    if (node.isLate) return "late";
    if (lastMomentOf(node) < now) return "done";
    if (node.isKeyDate) return "key";
    return index === firstAhead ? "next" : "ahead";
  });
};

function TodayMarker({ now }: { now: Date }) {
  const language = useLanguage();
  const words = useWords(COMPETITION_TIMELINE_WORDS);
  return (
    <li className="detail-linimasa-today" aria-hidden="true">
      <span>
        {`${words.todayMarker} · `}
        <time dateTime={now.toISOString()}>{DATE_WRITERS[language].dayMonth(now)}</time>
      </span>
    </li>
  );
}

function NodeItem({ node, state }: { node: LinimasaNode; state: NodeState }) {
  const language = useLanguage();
  const words = useWords(COMPETITION_TIMELINE_WORDS);
  return (
    <li className="detail-linimasa-node" data-state={state}>
      <span className="detail-linimasa-dot" aria-hidden="true" />
      <span className="detail-linimasa-label">{node.label}</span>
      <strong className="detail-linimasa-date data-text">
        {node.at === null ? (
          dateTextOf(node, language)
        ) : (
          <time dateTime={node.at}>{dateTextOf(node, language)}</time>
        )}
      </strong>
      {node.hasTime && node.at !== null ? (
        <span className="detail-linimasa-meta data-text">
          {`${words.timeLead} `}
          <time dateTime={node.at}>{DATE_WRITERS[language].clock(new Date(node.at))}</time>
        </span>
      ) : null}
      {node.badge ? <span className="status-badge">{node.badge}</span> : null}
      {node.note ? <span className="detail-linimasa-meta">{node.note}</span> : null}
    </li>
  );
}

/**
 * Linimasa: every date of the competition on one line in date order, with today marked. When the
 * dates do not fit the width, arrows move the line left and right. On a phone the line stands
 * upright instead.
 */
export function DetailLinimasa({
  nodes,
  nowIso,
  labelledBy,
}: {
  nodes: LinimasaNode[];
  nowIso: string;
  // The id of a heading the page already shows; the strip then draws no heading of its own.
  labelledBy?: string;
}) {
  const words = useWords(COMPETITION_TIMELINE_WORDS);
  const now = new Date(nowIso);
  const states = statesOf(nodes, now.getTime());
  const todayIndex = nodes.findIndex(
    (node) => node.at === null || Date.parse(node.at) > now.getTime(),
  );
  const markerBefore = todayIndex === -1 ? nodes.length : todayIndex;
  return (
    <section className="stack-md" aria-labelledby={labelledBy ?? "linimasa-heading"}>
      {labelledBy ? null : (
        <h2 id="linimasa-heading" className="section-title">
          {words.heading}
        </h2>
      )}
      {/* The strip opens on the last date before today, so today is in view with its past beside it. */}
      <ScrollArrowsTrack
        className="detail-linimasa-frame"
        trackClassName="detail-linimasa-track"
        startSelector=".detail-linimasa-today"
      >
        <ol className="detail-linimasa">
          {nodes.map((node, index) => (
            <Fragment key={node.key}>
              {index === markerBefore ? <TodayMarker now={now} /> : null}
              <NodeItem node={node} state={states[index] ?? "ahead"} />
            </Fragment>
          ))}
          {markerBefore === nodes.length ? <TodayMarker now={now} /> : null}
        </ol>
      </ScrollArrowsTrack>
    </section>
  );
}
