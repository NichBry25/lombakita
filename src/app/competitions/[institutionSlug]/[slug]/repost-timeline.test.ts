import { describe, expect, it } from "vitest";
import type { CompetitionPhase } from "@/lib/competitions/competition-phase";
import type { AppLanguage } from "@/lib/language/app-languages";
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

describe("the timeline of a repost", () => {
  it("shows one date where the cabang agree and the earliest and the latest where they differ", () => {
    const close = endOf("2099-12-20");
    const cabang = [
      { ...NO_DATES, registrationStartAt: startOf("2099-12-01"), registrationEndAt: close },
      { ...NO_DATES, registrationStartAt: startOf("2099-12-05"), registrationEndAt: close },
    ];

    expect(nodeOf(cabang, "registration-start")).toMatchObject({
      at: startOf("2099-12-01").toISOString(),
      endsAt: startOf("2099-12-05").toISOString(),
    });
    expect(nodeOf(cabang, "registration-close")).toMatchObject({
      at: close.toISOString(),
      endsAt: null,
    });
  });

  it("joins the event dates of all cabang in one point", () => {
    const cabang = [
      { ...NO_DATES, eventStartAt: startOf("2099-12-10"), eventEndAt: endOf("2099-12-11") },
      { ...NO_DATES, eventStartAt: startOf("2099-12-12"), eventEndAt: endOf("2099-12-14") },
    ];

    expect(nodesOf(cabang)).toHaveLength(1);
    expect(nodeOf(cabang, "event")).toMatchObject({
      label: "Pelaksanaan",
      at: startOf("2099-12-10").toISOString(),
      endsAt: endOf("2099-12-14").toISOString(),
    });
    const oneDay = [
      { ...NO_DATES, eventStartAt: startOf("2099-12-10"), eventEndAt: endOf("2099-12-10") },
    ];
    expect(nodeOf(oneDay, "event")?.endsAt).toBeNull();
  });

  it("leaves out a point no cabang states", () => {
    const cabang = [{ ...NO_DATES, registrationEndAt: endOf("2099-12-20") }, NO_DATES];

    expect(nodesOf(cabang).map((node) => node.key)).toEqual(["registration-close"]);
    expect(nodesOf([NO_DATES])).toEqual([]);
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

  it("marks the close while the latest one is ahead and the result as late", () => {
    const passed = { ...NO_DATES, registrationEndAt: endOf("2099-05-01") };
    const ahead = { ...NO_DATES, registrationEndAt: endOf("2099-12-20") };
    const alsoPassed = { ...NO_DATES, registrationEndAt: endOf("2099-05-15") };

    expect(nodeOf([passed, ahead], "registration-close")?.isKeyDate).toBe(true);
    expect(nodeOf([passed, alsoPassed], "registration-close")?.isKeyDate).toBe(false);
    expect(nodeOf([passed, ahead], "registration-close", "cancelled")?.isKeyDate).toBe(false);

    const announced = [{ ...NO_DATES, resultAnnouncementAt: startOf("2099-05-01") }];
    expect(nodeOf(announced, "results", "results_overdue")?.isLate).toBe(true);
    expect(nodeOf(announced, "results", "awaiting_results")?.isLate).toBe(false);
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
