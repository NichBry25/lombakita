"use client";

import { Fragment } from "react";
import { ScrollArrowsTrack } from "@/components/ui";

export type { LinimasaNode } from "./linimasa-nodes";
import type { LinimasaNode } from "./linimasa-nodes";

type NodeState = "done" | "key" | "next" | "late" | "ahead";

const WIB = "Asia/Jakarta";
const dayMonthYear = new Intl.DateTimeFormat("id-ID", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: WIB,
});
const dayMonth = new Intl.DateTimeFormat("id-ID", {
  day: "numeric",
  month: "short",
  timeZone: WIB,
});
const dayOnly = new Intl.DateTimeFormat("id-ID", { day: "numeric", timeZone: WIB });
const monthYear = new Intl.DateTimeFormat("id-ID", {
  month: "short",
  year: "numeric",
  timeZone: WIB,
});
const clock = new Intl.DateTimeFormat("id-ID", {
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
  timeZone: WIB,
});

const sameDay = (first: Date, second: Date): boolean =>
  dayMonthYear.format(first) === dayMonthYear.format(second);

// "22 Des 2026", "23–26 Des 2026" within one month, "31 Des – 2 Jan" across months.
const dateTextOf = (node: LinimasaNode): string => {
  if (node.at === null) return "Tidak disebut";
  const start = new Date(node.at);
  if (node.endsAt === null) return dayMonthYear.format(start);
  const end = new Date(node.endsAt);
  if (sameDay(start, end)) return dayMonthYear.format(start);
  if (monthYear.format(start) === monthYear.format(end)) {
    return `${dayOnly.format(start)}–${dayMonthYear.format(end)}`;
  }
  return `${dayMonth.format(start)} – ${dayMonth.format(end)}`;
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
  return (
    <li className="detail-linimasa-today" aria-hidden="true">
      <span>
        Hari ini · <time dateTime={now.toISOString()}>{dayMonth.format(now)}</time>
      </span>
    </li>
  );
}

function NodeItem({ node, state }: { node: LinimasaNode; state: NodeState }) {
  return (
    <li className="detail-linimasa-node" data-state={state}>
      <span className="detail-linimasa-dot" aria-hidden="true" />
      <span className="detail-linimasa-label">{node.label}</span>
      <strong className="detail-linimasa-date data-text">
        {node.at === null ? dateTextOf(node) : <time dateTime={node.at}>{dateTextOf(node)}</time>}
      </strong>
      {node.hasTime && node.at !== null ? (
        <span className="detail-linimasa-meta data-text">
          pukul <time dateTime={node.at}>{clock.format(new Date(node.at))}</time>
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
          Linimasa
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
