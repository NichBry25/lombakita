// @vitest-environment jsdom

import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { ScheduleTimeline } from "./schedule-timeline";

const NOW = new Date("2026-12-07T10:00:00.000Z");

const LABELS = [
  "Pendaftaran dibuka",
  "Pendaftaran ditutup",
  "Pelaksanaan mulai",
  "Pelaksanaan selesai",
  "Pengumuman hasil",
];

const VALUES: (string | null)[] = [
  "2026-12-02T03:11:00.000Z",
  "2026-12-21T03:11:00.000Z",
  "2026-12-26T03:11:00.000Z",
  "2026-12-27T03:11:00.000Z",
  "2027-01-03T03:11:00.000Z",
];

const renderTimeline = (values: (string | null)[] = VALUES) =>
  render(
    <ScheduleTimeline
      now={NOW}
      steps={LABELS.map((label, index) => ({ label, value: values[index] ?? null }))}
    />,
  );

const itemsOf = (): HTMLElement[] => screen.getAllByRole("listitem");

describe("ScheduleTimeline", () => {
  it("lists the five steps in order with their labels", () => {
    renderTimeline();
    const items = itemsOf();
    expect(items).toHaveLength(5);
    LABELS.forEach((label, index) => {
      expect(items[index]?.textContent).toContain(label);
    });
  });

  it("marks only the steps whose date has passed", () => {
    renderTimeline();
    const passed = itemsOf().map((item) => item.getAttribute("data-passed"));
    expect(passed).toEqual(["true", "false", "false", "false", "false"]);
  });

  it("counts a date equal to now as passed", () => {
    renderTimeline(["2026-12-07T10:00:00.000Z", null, null, null, null]);
    expect(itemsOf()[0]?.getAttribute("data-passed")).toBe("true");
  });

  it("shows a dash for the eye and Belum diisi for a screen reader on a step with no date", () => {
    renderTimeline([VALUES[0] ?? null, null, null, null, null]);
    const item = itemsOf()[1];
    const dash = item?.querySelector('.schedule-timeline-date [aria-hidden="true"]');
    const words = item?.querySelector(".schedule-timeline-date .sr-only");
    expect(dash?.textContent).toBe("-");
    expect(words?.textContent).toBe("Belum diisi");
    expect(item?.getAttribute("data-passed")).toBe("false");
  });

  it("says in text whether each step has passed", () => {
    renderTimeline();
    const items = itemsOf();
    expect(items[0]?.textContent).toContain("Sudah lewat");
    expect(items[1]?.textContent).toContain("Belum tiba");
  });
});
