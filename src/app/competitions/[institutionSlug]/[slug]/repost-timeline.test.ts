import { cleanup, render } from "@testing-library/react";
import { createElement } from "react";
import { describe, expect, it } from "vitest";
import type { CompetitionPhase } from "@/lib/competitions/competition-phase";
import type { AppLanguage } from "@/lib/language/app-languages";
import { DetailLinimasa } from "./detail-linimasa";
import { repostTimelineNodesOf, type TimelineCabang } from "./repost-timeline";

const NOW = new Date("2099-06-01T00:00:00.000Z");

const NO_DATES: TimelineCabang = {
  registrationStartAt: null,
  registrationEndAt: null,
  registrationEndHasTime: null,
  eventStartAt: null,
  eventEndAt: null,
  submissionDeadlineAt: null,
  submissionDeadlineHasTime: null,
  resultAnnouncementAt: null,
};

// 00.00 and 23.59 WIB of a day, the hours a repost stores a date-only start and end at.
const startOf = (day: string): Date => new Date(`${day}T00:00:00+07:00`);
const endOf = (day: string): Date => new Date(`${day}T23:59:00+07:00`);

const nodesOf = (
  cabang: TimelineCabang[],
  phase: CompetitionPhase = "registration_open",
  language: AppLanguage = "id",
  now: Date = NOW,
) => repostTimelineNodesOf(cabang, { now, phase }, language);

const nodeOf = (cabang: TimelineCabang[], key: string, phase?: CompetitionPhase) =>
  nodesOf(cabang, phase).find((node) => node.key === key);

// The state each point is drawn in, as the Linimasa on the page shows it.
const drawnStatesOf = (cabang: TimelineCabang[], now: Date): (string | null)[] => {
  const nodes = nodesOf(cabang, "registration_open", "id", now);
  const { container } = render(createElement(DetailLinimasa, { nodes, nowIso: now.toISOString() }));
  const drawn = Array.from(container.querySelectorAll(".detail-linimasa-node"));
  const states = drawn.map((node) => node.getAttribute("data-state"));
  cleanup();
  return states;
};

describe("the timeline of a repost", () => {
  it("a date that differs between cabang is no point", () => {
    const close = endOf("2099-12-20");
    const cabang = [
      { ...NO_DATES, registrationStartAt: startOf("2099-12-01"), registrationEndAt: close },
      { ...NO_DATES, registrationStartAt: startOf("2099-12-05"), registrationEndAt: close },
    ];

    expect(nodeOf(cabang, "registration-start")).toBeUndefined();
    expect(nodeOf(cabang, "registration-close")).toMatchObject({
      at: close.toISOString(),
      endsAt: null,
    });
  });

  it("a date every cabang shares is a point", () => {
    const event = {
      ...NO_DATES,
      eventStartAt: startOf("2099-12-10"),
      eventEndAt: endOf("2099-12-14"),
    };
    const cabang = [event, event];

    expect(nodesOf(cabang)).toHaveLength(1);
    expect(nodeOf(cabang, "event")).toMatchObject({
      label: "Pelaksanaan",
      at: startOf("2099-12-10").toISOString(),
      endsAt: endOf("2099-12-14").toISOString(),
    });
    const oneDay = { ...event, eventEndAt: endOf("2099-12-10") };
    const startOnly = { ...event, eventEndAt: null };
    expect(nodeOf([oneDay, startOnly], "event")?.endsAt).toBeNull();
  });

  it("an event with the same first day and another last day is no point", () => {
    const cabang = [
      { ...NO_DATES, eventStartAt: startOf("2099-12-10"), eventEndAt: endOf("2099-12-11") },
      { ...NO_DATES, eventStartAt: startOf("2099-12-10"), eventEndAt: endOf("2099-12-12") },
    ];

    expect(nodesOf(cabang)).toEqual([]);
  });

  it("a date only some cabang state is no point", () => {
    const stated = { ...NO_DATES, registrationEndAt: endOf("2099-12-20") };

    expect(nodesOf([stated, NO_DATES])).toEqual([]);
    expect(nodesOf([NO_DATES, stated])).toEqual([]);
    expect(nodesOf([NO_DATES])).toEqual([]);
  });

  it("one cabang keeps every point", () => {
    const only = {
      ...NO_DATES,
      registrationStartAt: startOf("2099-12-01"),
      registrationEndAt: endOf("2099-12-10"),
      submissionDeadlineAt: endOf("2099-12-15"),
      eventStartAt: startOf("2099-12-20"),
      eventEndAt: endOf("2099-12-22"),
      resultAnnouncementAt: startOf("2099-12-30"),
    };

    expect(nodesOf([only]).map((node) => node.key)).toEqual([
      "registration-start",
      "registration-close",
      "submission",
      "event",
      "results",
    ]);
    expect(nodeOf([only], "event")).toMatchObject({
      at: startOf("2099-12-20").toISOString(),
      endsAt: endOf("2099-12-22").toISOString(),
    });
  });

  it("keeps a clock time only when every stated date is the same instant with a time", () => {
    const atFour = new Date("2099-12-20T16:00:00+07:00");
    const timed = { ...NO_DATES, registrationEndAt: atFour, registrationEndHasTime: true };
    const later = { ...timed, registrationEndAt: endOf("2099-12-20") };

    expect(nodeOf([timed], "registration-close")?.hasTime).toBe(true);
    expect(nodeOf([timed, later], "registration-close")).toMatchObject({
      hasTime: false,
      endsAt: null,
    });
  });

  it("marks the close while the latest one is ahead and never the result as late", () => {
    // NOW is 07.00 WIB on 1 June.
    const passed = { ...NO_DATES, registrationEndAt: new Date("2099-06-01T06:00:00+07:00") };
    const ahead = { ...NO_DATES, registrationEndAt: endOf("2099-06-01") };

    expect(nodeOf([passed, ahead], "registration-close")?.isKeyDate).toBe(true);
    expect(nodeOf([passed, passed], "registration-close")?.isKeyDate).toBe(false);
    expect(nodeOf([passed, ahead], "registration-close", "cancelled")?.isKeyDate).toBe(false);

    const announced = [{ ...NO_DATES, resultAnnouncementAt: startOf("2099-05-01") }];
    expect(nodeOf(announced, "results", "results_overdue")?.isLate).toBe(false);
    expect(nodeOf(announced, "results", "awaiting_results")?.isLate).toBe(false);
  });

  it.each([
    [
      "two cabang that close on one day at different hours",
      [
        { ...NO_DATES, registrationEndAt: new Date("2099-12-20T12:00:00+07:00") },
        { ...NO_DATES, registrationEndAt: endOf("2099-12-20") },
      ],
      "key",
    ],
    [
      "an event of one day",
      [{ ...NO_DATES, eventStartAt: startOf("2099-12-20"), eventEndAt: endOf("2099-12-20") }],
      "next",
    ],
    [
      "an event that states a first day and no last one",
      [{ ...NO_DATES, eventStartAt: startOf("2099-12-20") }],
      "next",
    ],
  ])("draws %s as ahead during that day and as done after it", (_case, cabang, stateAhead) => {
    const thatAfternoon = new Date("2099-12-20T15:00:00+07:00");
    const theNextDay = new Date("2099-12-21T00:30:00+07:00");

    expect(drawnStatesOf(cabang, thatAfternoon)).toEqual([stateAhead]);
    expect(drawnStatesOf(cabang, theNextDay)).toEqual(["done"]);
  });

  it("sorts the points by their earliest date and names them in both languages", () => {
    const cabang = [
      {
        ...NO_DATES,
        resultAnnouncementAt: startOf("2099-12-30"),
        eventStartAt: startOf("2099-12-25"),
        submissionDeadlineAt: endOf("2099-12-15"),
        registrationEndAt: endOf("2099-12-10"),
        registrationStartAt: startOf("2099-12-01"),
      },
    ];

    expect(nodesOf(cabang).map((node) => node.label)).toEqual([
      "Pendaftaran dibuka",
      "Pendaftaran ditutup",
      "Batas pengumpulan karya",
      "Pelaksanaan",
      "Pengumuman hasil",
    ]);
    expect(nodesOf(cabang, "registration_open", "en").map((node) => node.label)).toEqual([
      "Registration opens",
      "Registration closes",
      "Submission deadline",
      "Competition dates",
      "Results announcement",
    ]);
  });
});
