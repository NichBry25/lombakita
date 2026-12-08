"use client";

import { Fragment, useEffect, useRef, useState } from "react";
import { IconButton } from "@/components/ui";

export type LinimasaNode = {
  key: string;
  label: string;
  // ISO strings, so the server hands them to this client part unchanged. A round without a date
  // has none and stands last.
  at: string | null;
  endsAt: string | null;
  hasTime: boolean;
  badge: string | null;
  note: string | null;
  // The registration close while it is ahead: the date a visitor has to act on.
  isKeyDate: boolean;
  // A result announcement whose date passed with no result.
  isLate: boolean;
};

type NodeState = "done" | "key" | "next" | "late" | "ahead";

const WIB = "Asia/Jakarta";
const dayMonthYear = new Intl.DateTimeFormat("id-ID", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: WIB,
});
const dayMonth = new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short", timeZone: WIB });
const dayOnly = new Intl.DateTimeFormat("id-ID", { day: "numeric", timeZone: WIB });
const monthYear = new Intl.DateTimeFormat("id-ID", { month: "short", year: "numeric", timeZone: WIB });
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

function useScrollArrows() {
  const trackRef = useRef<HTMLDivElement>(null);
  const [canGoBack, setCanGoBack] = useState(false);
  const [canGoOn, setCanGoOn] = useState(false);

  useEffect(() => {
    const track = trackRef.current;
    if (!track) return;
    const readEdges = () => {
      setCanGoBack(track.scrollLeft > 1);
      setCanGoOn(track.scrollLeft + track.clientWidth < track.scrollWidth - 1);
    };
    // The strip opens on the last date before today, so today is in view with its past beside it.
    const today = track.querySelector<HTMLElement>(".detail-linimasa-today");
    const lastPassed = today?.previousElementSibling;
    if (lastPassed instanceof HTMLElement) track.scrollLeft = lastPassed.offsetLeft;
    readEdges();
    track.addEventListener("scroll", readEdges, { passive: true });
    const observer = new ResizeObserver(readEdges);
    observer.observe(track);
    return () => {
      track.removeEventListener("scroll", readEdges);
      observer.disconnect();
    };
  }, []);

  const shift = (direction: 1 | -1) => {
    const track = trackRef.current;
    if (!track) return;
    track.scrollBy({ left: direction * track.clientWidth * 0.75, behavior: "smooth" });
  };

  return { trackRef, canGoBack, canGoOn, shift };
}

function TodayMarker({ now }: { now: Date }) {
  return (
    <li className="detail-linimasa-today" aria-hidden="true">
      <span>{`Hari ini · ${dayMonth.format(now)}`}</span>
    </li>
  );
}

function NodeItem({ node, state }: { node: LinimasaNode; state: NodeState }) {
  return (
    <li className="detail-linimasa-node" data-state={state}>
      <span className="detail-linimasa-dot" aria-hidden="true" />
      <span className="detail-linimasa-label">{node.label}</span>
      <strong className="detail-linimasa-date data-text">{dateTextOf(node)}</strong>
      {node.hasTime && node.at !== null ? (
        <span className="detail-linimasa-meta data-text">{`pukul ${clock.format(new Date(node.at))}`}</span>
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
export function DetailLinimasa({ nodes, nowIso }: { nodes: LinimasaNode[]; nowIso: string }) {
  const now = new Date(nowIso);
  const states = statesOf(nodes, now.getTime());
  const todayIndex = nodes.findIndex(
    (node) => node.at === null || Date.parse(node.at) > now.getTime(),
  );
  const markerBefore = todayIndex === -1 ? nodes.length : todayIndex;
  const { trackRef, canGoBack, canGoOn, shift } = useScrollArrows();
  const showsArrows = canGoBack || canGoOn;

  return (
    <section className="stack-md" aria-labelledby="linimasa-heading">
      <div className="section-heading">
        <h2 id="linimasa-heading" className="section-title">
          Linimasa
        </h2>
        {showsArrows ? (
          <div className="detail-linimasa-arrows">
            <IconButton
              icon="arrow-left"
              variant="outline"
              label="Tanggal sebelumnya"
              disabled={!canGoBack}
              onClick={() => shift(-1)}
            />
            <IconButton
              icon="arrow-right"
              variant="outline"
              label="Tanggal berikutnya"
              disabled={!canGoOn}
              onClick={() => shift(1)}
            />
          </div>
        ) : null}
      </div>
      <div className="detail-linimasa-track" ref={trackRef}>
        <ol className="detail-linimasa">
          {nodes.map((node, index) => (
            <Fragment key={node.key}>
              {index === markerBefore ? <TodayMarker now={now} /> : null}
              <NodeItem node={node} state={states[index] ?? "ahead"} />
            </Fragment>
          ))}
          {markerBefore === nodes.length ? <TodayMarker now={now} /> : null}
        </ol>
      </div>
    </section>
  );
}
