// @vitest-environment jsdom

import { describe, expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { DeadlineTimeline } from "./deadline-timeline";

const NOW = "2026-12-08T03:00:00.000Z";

describe("the deadline strip", () => {
  it("opens on today when a deadline falls in the first view", () => {
    render(
      <DeadlineTimeline
        nowIso={NOW}
        deadlines={[
          { kind: "registration_closes", date: "2026-12-15T03:00:00.000Z", title: "Dekat" },
        ]}
      />,
    );

    expect(screen.getByText("6–23 Des 2026")).toBeTruthy();
    expect(screen.getAllByText("Dekat").length).toBeGreaterThan(0);
  });

  it("opens on the first deadline when none falls in the view around today", () => {
    render(
      <DeadlineTimeline
        nowIso={NOW}
        deadlines={[
          { kind: "registration_closes", date: "2026-12-29T03:00:00.000Z", title: "Akhir tahun" },
          { kind: "event_starts", date: "2027-01-04T03:00:00.000Z", title: "Awal tahun" },
        ]}
      />,
    );

    expect(screen.getAllByText("Akhir tahun").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Awal tahun").length).toBeGreaterThan(0);
  });
});

describe("the deadline list for a phone", () => {
  const dayItems = (): HTMLElement[] =>
    Array.from(document.querySelectorAll<HTMLElement>(".deadline-timeline-days > li"));

  it("lists the window's deadlines by day for a phone", () => {
    render(
      <DeadlineTimeline
        nowIso={NOW}
        deadlines={[
          {
            kind: "registration_closes",
            date: "2026-12-08T05:00:00.000Z",
            title: "Tutup hari ini",
          },
          { kind: "event_starts", date: "2026-12-08T06:00:00.000Z", title: "Mulai hari ini" },
          { kind: "registration_closes", date: "2026-12-10T03:00:00.000Z", title: "Tutup lusa" },
        ]}
      />,
    );

    const items = dayItems();
    expect(items).toHaveLength(2);
    const [firstDay, secondDay] = items as [HTMLElement, HTMLElement];
    expect(firstDay.querySelector("h3")?.textContent).toContain("Hari ini");
    expect(firstDay.textContent).toContain("Tutup hari ini");
    expect(firstDay.textContent).toContain("Mulai hari ini");
    expect(firstDay.textContent).not.toContain("Tutup lusa");
    expect(secondDay.textContent).toContain("Tutup lusa");
    expect(secondDay.textContent).not.toContain("Tutup hari ini");
    expect(secondDay.textContent).not.toContain("Mulai hari ini");
  });

  it("shows the day of a deadline inside a time element", () => {
    render(
      <DeadlineTimeline
        nowIso={NOW}
        deadlines={[
          { kind: "registration_closes", date: "2026-12-10T03:00:00.000Z", title: "Tutup lusa" },
        ]}
      />,
    );

    const [day] = dayItems() as [HTMLElement];
    const dayDate = day.querySelector("h3 time");
    expect(dayDate?.getAttribute("datetime")).not.toBeNull();
    expect(dayDate?.textContent).not.toBe("");
  });

  it("lists nothing for a window without deadlines", () => {
    render(
      <DeadlineTimeline
        nowIso={NOW}
        deadlines={[
          { kind: "event_starts", date: "2026-12-10T03:00:00.000Z", title: "Mulai lusa" },
        ]}
      />,
    );
    expect(dayItems()).toHaveLength(1);

    fireEvent.click(screen.getByRole("button", { name: "Tanggal berikutnya" }));

    expect(dayItems()).toHaveLength(0);
  });
});
