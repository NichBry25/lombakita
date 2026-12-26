// @vitest-environment jsdom
//
// The timeline of the competition editor reads the language of the page, its dates included.

import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { LanguageProvider } from "@/components/language/language-context";
import type {
  CompetitionSchedule,
  ScheduleMainPoint,
} from "@/components/institution/competition-editor-parts";
import type { AppLanguage } from "@/lib/language/app-languages";
import { LinimasaEditorCard, type StageRow } from "./competition-linimasa-editor";

vi.mock("next/link", () => ({
  default: ({ href, children }: { href: string; children: React.ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));

const mainPoint = (
  key: ScheduleMainPoint["key"],
  label: string,
  value: string,
): ScheduleMainPoint => ({
  key,
  label,
  value,
  onChange: vi.fn(),
  required: true,
  error: null,
  isInvalid: false,
  lockHint: null,
  lockError: null,
  lockId: null,
});

const SCHEDULE: CompetitionSchedule = {
  mainPoints: [
    mainPoint("registrationStart", "Start A", "2026-09-05T12:00"),
    mainPoint("eventStart", "Start B", "2027-05-03T12:00"),
    mainPoint("eventEnd", "End B", ""),
  ],
  registrationCloses: [{ cabangTitle: "Biologi", date: "2026-12-21", time: "09:00" }],
  resultAnnouncements: [],
  cabangStepHref: "/edit?langkah=2",
  offersSuggestedStages: false,
};

const stage = (key: string, startsAt: string, endsAt: string): StageRow => ({
  key,
  title: key,
  platformLabel: "",
  startsAt,
  endsAt,
  description: "",
});

const STAGES = [
  stage("Within", "2026-12-23T12:00", "2026-12-26T12:00"),
  stage("Across", "2026-12-31T12:00", "2027-01-02T12:00"),
  stage("Undated", "", ""),
];

const mountCard = (
  language: AppLanguage,
  {
    schedule = SCHEDULE,
    stages = STAGES,
    onAddStage = vi.fn(),
    onRemoveStage = vi.fn(),
  }: {
    schedule?: CompetitionSchedule;
    stages?: StageRow[];
    onAddStage?: (stage: StageRow) => void;
    onRemoveStage?: (key: string) => void;
  } = {},
) =>
  render(
    <LanguageProvider language={language}>
      <LinimasaEditorCard
        schedule={schedule}
        stages={stages}
        newStageKey={() => "new-stage"}
        onAddStage={onAddStage}
        onChangeStage={vi.fn()}
        onRemoveStage={onRemoveStage}
        nowMoment={Date.parse("2026-12-09T12:00:00+07:00")}
        canAddStages
        stageStatus={null}
      />
    </LanguageProvider>,
  );

const pointNamed = (name: string): HTMLElement =>
  screen.getByRole("button", { name: new RegExp(`^${name}`) });

const dateOfPoint = (name: string): string | null | undefined =>
  pointNamed(name).querySelector("time")?.textContent;

describe("the dates of the timeline", () => {
  it.each([
    [
      "en" as const,
      {
        september: "5 Sep 2026",
        month: "3 May 2027",
        withinMonth: "23–26 Dec",
        acrossMonths: "31 Dec – 2 Jan",
        closes: "Registration closes",
        branchDate: "21 Dec 2026, 09:00",
        today: "Today · 9 Dec",
      },
    ],
    [
      "id" as const,
      {
        september: "5 Sep 2026",
        month: "3 Mei 2027",
        withinMonth: "23–26 Des",
        acrossMonths: "31 Des – 2 Jan",
        closes: "Pendaftaran tutup",
        branchDate: "21 Des 2026, 09.00",
        today: "Hari ini · 9 Des",
      },
    ],
  ])("writes every shape of date in %s", (language, dates) => {
    mountCard(language);

    expect(dateOfPoint("Start A")).toBe(dates.september);
    expect(dateOfPoint("Start B")).toBe(dates.month);
    expect(dateOfPoint("Within")).toBe(dates.withinMonth);
    expect(dateOfPoint("Across")).toBe(dates.acrossMonths);
    expect(document.querySelector(".linimasa-edit-today")?.textContent).toBe(dates.today);

    fireEvent.click(pointNamed(dates.closes));
    expect(document.querySelector(".linimasa-edit-cabang-dates time")?.textContent).toBe(
      dates.branchDate,
    );
  });
});

describe("the timeline in English", () => {
  it("shows its heading, its hint and what is not set", () => {
    mountCard("en");

    expect(screen.getByRole("heading", { level: 2, name: "Timeline" })).toBeTruthy();
    expect(
      screen.getByText("Click a point to change its details. Stages are ordered by start date."),
    ).toBeTruthy();
    expect(screen.getAllByText("Not set")).toHaveLength(2);
    expect(screen.getByText("No date")).toBeTruthy();

    fireEvent.click(pointNamed("Results announcement"));
    expect(screen.getByText("Not set yet.")).toBeTruthy();
    expect(document.body.textContent).toContain("This date is set on each branch.");
    expect(
      screen.getByRole("link", { name: "Change it in Details and participants" }),
    ).toBeTruthy();
  });

  it("names the field of a main date", () => {
    mountCard("en");

    fireEvent.click(pointNamed("Start A"));

    expect(screen.getByLabelText(/^Start A.*Date and time$/)).toBeTruthy();
    expect(screen.getByText("(required)")).toBeTruthy();
  });

  it("opens a stage with its fields and deletes it", () => {
    const onRemoveStage = vi.fn();
    mountCard("en", { onRemoveStage });

    fireEvent.click(pointNamed("Within"));

    expect(screen.getByLabelText(/^Stage name/)).toBeTruthy();
    expect(screen.getByLabelText("Format").getAttribute("placeholder")).toBe("Online or offline");
    expect(screen.getByLabelText("Start")).toBeTruthy();
    expect(screen.getByLabelText("End")).toBeTruthy();
    expect(screen.getByLabelText("Description")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /^Delete stage \d$/ }));
    expect(onRemoveStage).toHaveBeenCalledWith("Within");
  });

  it("calls a stage without a title a new stage", () => {
    mountCard("en", { stages: [{ ...stage("s1", "", ""), title: "" }] });

    expect(pointNamed("New stage")).toBeTruthy();
  });

  it("adds a suggested stage under its English name", () => {
    const onAddStage = vi.fn();
    mountCard("en", {
      schedule: { ...SCHEDULE, offersSuggestedStages: true },
      stages: [],
      onAddStage,
    });

    fireEvent.click(screen.getByRole("button", { name: /^Preliminary round ?, add as a stage$/ }));
    fireEvent.click(screen.getByRole("button", { name: /^Final round ?, add as a stage$/ }));

    expect(onAddStage.mock.calls.map(([added]) => (added as StageRow).title)).toEqual([
      "Preliminary round",
      "Final round",
    ]);
  });

  it("names the button of a gap without a suggestion", () => {
    mountCard("en", { stages: [] });

    expect(screen.getAllByRole("button", { name: "Add stage" })).toHaveLength(2);
  });
});
