// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type {
  CompetitionSchedule,
  ScheduleMainPoint,
} from "@/components/institution/competition-editor-parts";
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

const scheduleWith = (overrides: Partial<CompetitionSchedule> = {}): CompetitionSchedule => ({
  mainPoints: [
    mainPoint("registrationStart", "Pendaftaran mulai", "2026-11-29T09:00"),
    mainPoint("eventStart", "Acara mulai", "2026-12-31T09:00"),
    mainPoint("eventEnd", "Acara berakhir", "2027-01-02T09:00"),
  ],
  registrationCloses: [{ cabangTitle: "Biologi", date: "2026-12-21", time: "09:00" }],
  resultAnnouncements: [{ cabangTitle: "Biologi", date: "2027-01-10", time: null }],
  cabangStepHref: "/edit?langkah=2",
  offersSuggestedStages: false,
  ...overrides,
});

const stage = (key: string, title: string, startsAt: string): StageRow => ({
  key,
  title,
  platformLabel: "",
  startsAt,
  endsAt: "",
  description: "",
});

const renderCard = (schedule: CompetitionSchedule, stages: StageRow[] = [], onAddStage = vi.fn()) =>
  render(
    <LinimasaEditorCard
      schedule={schedule}
      stages={stages}
      newStageKey={() => "new-stage"}
      onAddStage={onAddStage}
      onChangeStage={vi.fn()}
      onRemoveStage={vi.fn()}
      nowMoment={Date.parse("2026-12-09T00:00:00+07:00")}
      canAddStages
      stageStatus={null}
    />,
  );

// The line's items in order: a point's label, or "+" for a gap.
const lineItems = () =>
  [...document.querySelectorAll(".linimasa-edit-item")].map((item) =>
    item.getAttribute("data-kind") === "gap"
      ? "+"
      : (item.querySelector(".linimasa-edit-label")?.textContent ?? ""),
  );

afterEach(cleanup);

describe("LinimasaEditorCard", () => {
  it("puts every date on one line in order, with a gap only before and during the event", () => {
    renderCard(scheduleWith(), [
      stage("s1", "Babak final", "2027-01-01T09:00"),
      stage("s2", "Babak penyisihan", "2026-12-23T09:00"),
    ]);

    expect(lineItems()).toEqual([
      "Pendaftaran mulai",
      "Pendaftaran tutup",
      "Babak penyisihan",
      "+",
      "Acara mulai",
      "Babak final",
      "+",
      "Acara berakhir",
      "Pengumuman hasil",
    ]);
  });

  it("offers the same two suggested stages on a draft whose gaps are empty", () => {
    renderCard(scheduleWith({ offersSuggestedStages: true }));

    expect(
      screen
        .getAllByRole("button", { name: /tambahkan sebagai tahapan$/ })
        .map((button) =>
          button.textContent?.replace(", tambahkan sebagai tahapan", "").replace("+", ""),
        ),
    ).toEqual(["Babak penyisihan", "Babak final"]);
    expect(screen.queryByRole("button", { name: "Tambah tahapan" })).toBeNull();
  });

  it("adds a stage halfway between its neighbours and opens it", () => {
    const onAddStage = vi.fn();
    renderCard(scheduleWith(), [], onAddStage);

    const [beforeEvent] = screen.getAllByRole("button", { name: "Tambah tahapan" });
    fireEvent.click(beforeEvent!);

    const added = onAddStage.mock.calls[0]?.[0] as StageRow;
    const halfway = new Date(
      (Date.parse("2026-12-21T09:00:00+07:00") + new Date("2026-12-31T09:00").getTime()) / 2,
    );
    expect({ title: added.title, gap: added.anchorGap, start: new Date(added.startsAt) }).toEqual({
      title: "",
      gap: "beforeEvent",
      start: new Date(halfway.setSeconds(0, 0)),
    });
  });

  it("shows a cabang date as set on the cabang, with a link to change it there", () => {
    renderCard(scheduleWith());

    fireEvent.click(screen.getByRole("button", { name: /^Pendaftaran tutup/ }));

    expect(screen.getByRole("heading", { level: 3, name: "Pendaftaran tutup" })).toBeTruthy();
    expect(screen.getByText("Biologi")).toBeTruthy();
    expect(
      screen.getByRole("link", { name: "Ubah di Detail dan peserta" }).getAttribute("href"),
    ).toBe("/edit?langkah=2");
  });

  it("the panel of a cabang date with a three-digit year opens", () => {
    const resultAnnouncements = [{ cabangTitle: "Biologi", date: "202-12-02", time: null }];
    renderCard(scheduleWith({ resultAnnouncements }));

    fireEvent.click(screen.getByRole("button", { name: /^Pengumuman hasil/ }));

    expect(screen.getByRole("heading", { level: 3, name: "Pengumuman hasil" })).toBeTruthy();
    expect(screen.getByText("202-12-02").getAttribute("datetime")).toBe("202-12-02");
  });

  it("opens a draft on its first main date without a value and says it is not set", () => {
    const schedule = scheduleWith();
    schedule.mainPoints[1] = mainPoint("eventStart", "Acara mulai", "");
    renderCard(schedule);

    expect(screen.getByRole("heading", { level: 3, name: /^Acara mulai/ })).toBeTruthy();
    expect(screen.getAllByText("Belum diatur")).toHaveLength(1);
  });

  it("says under a stage date that its year is wrong, and leaves the other date alone", () => {
    const misdated = { ...stage("s1", "Babak final", "20266-01-01T09:00"), endsAt: "" };
    renderCard(scheduleWith(), [misdated]);

    fireEvent.click(screen.getByRole("button", { name: /^Babak final/ }));

    const start = document.getElementById("round-start-0") as HTMLInputElement;
    const end = document.getElementById("round-end-0") as HTMLInputElement;
    expect({
      invalid: start.getAttribute("aria-invalid"),
      describedBy: start.getAttribute("aria-describedby"),
      sentence: document.getElementById("round-start-0-error")?.textContent,
      value: start.value,
      endInvalid: end.getAttribute("aria-invalid"),
    }).toEqual({
      invalid: "true",
      describedBy: "round-start-0-error",
      sentence: "Periksa tahunnya. Isi tahun antara 2000 dan 2100.",
      value: "20266-01-01T09:00",
      endInvalid: null,
    });
  });
});
