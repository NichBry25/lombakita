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

describe("the deadline strip for a phone", () => {
  const dayRows = (): HTMLElement[] =>
    Array.from(document.querySelectorAll<HTMLElement>(".deadline-timeline-rows > li"));
  const titlesOf = (row: HTMLElement): string[] =>
    Array.from(row.querySelectorAll(".deadline-timeline-title")).map(
      (title) => title.textContent ?? "",
    );

  const threeDeadlines = [
    {
      kind: "registration_closes" as const,
      date: "2026-12-08T05:00:00.000Z",
      title: "Tutup hari ini",
    },
    { kind: "event_starts" as const, date: "2026-12-08T06:00:00.000Z", title: "Mulai hari ini" },
    { kind: "registration_closes" as const, date: "2026-12-10T03:00:00.000Z", title: "Tutup lusa" },
  ];

  it("places each deadline in the row of its day", () => {
    render(<DeadlineTimeline nowIso={NOW} deadlines={threeDeadlines} />);

    const rows = dayRows();
    expect(rows).toHaveLength(18);
    const [todayRow, lusaRow] = [rows[2], rows[4]] as [HTMLElement, HTMLElement];
    expect(titlesOf(todayRow)).toEqual(["Tutup hari ini", "Mulai hari ini"]);
    expect(titlesOf(lusaRow)).toEqual(["Tutup lusa"]);
    const otherRows = rows.filter((row) => row !== todayRow && row !== lusaRow);
    expect(otherRows.flatMap(titlesOf)).toEqual([]);
  });

  it("marks today's row and gives it the Hari ini mark", () => {
    render(<DeadlineTimeline nowIso={NOW} deadlines={threeDeadlines} />);

    const todayRows = dayRows().filter((row) => row.hasAttribute("data-today"));
    expect(todayRows).toHaveLength(1);
    const [todayRow] = todayRows as [HTMLElement];
    expect(todayRow.querySelector(".deadline-timeline-row-today")?.textContent).toContain(
      "Hari ini",
    );
  });

  it("shows the day of a row inside a time element", () => {
    render(<DeadlineTimeline nowIso={NOW} deadlines={threeDeadlines} />);

    const [firstRow] = dayRows() as [HTMLElement];
    const dayDate = firstRow.querySelector(".deadline-timeline-row-day time");
    expect(dayDate?.getAttribute("datetime")).not.toBeNull();
    expect(dayDate?.textContent).toBe("6");
  });

  it("keeps earlier and later as the button names", () => {
    render(<DeadlineTimeline nowIso={NOW} deadlines={threeDeadlines} />);

    expect(screen.getAllByRole("button", { name: "Tanggal sebelumnya" })).toHaveLength(2);
    expect(screen.getAllByRole("button", { name: "Tanggal berikutnya" })).toHaveLength(2);
    expect(screen.queryByRole("button", { name: /kiri|kanan|atas|bawah/i })).toBeNull();
  });

  it("moves the window by 18 days with the phone buttons", () => {
    render(<DeadlineTimeline nowIso={NOW} deadlines={threeDeadlines} />);

    const phoneLater = screen.getAllByRole("button", {
      name: "Tanggal berikutnya",
    })[1] as HTMLElement;
    fireEvent.click(phoneLater);

    expect(dayRows().flatMap(titlesOf)).toEqual([]);
    expect(screen.getByText(/^24 Des – 10 Jan 2027$/)).toBeTruthy();

    const phoneEarlier = screen.getAllByRole("button", {
      name: "Tanggal sebelumnya",
    })[1] as HTMLElement;
    fireEvent.click(phoneEarlier);

    expect(dayRows().flatMap(titlesOf)).toHaveLength(3);
  });

  it("draws the phone arrows inside the band", () => {
    render(<DeadlineTimeline nowIso={NOW} deadlines={threeDeadlines} />);

    const arrows = [
      ...screen.getAllByRole("button", { name: "Tanggal sebelumnya" }),
      ...screen.getAllByRole("button", { name: "Tanggal berikutnya" }),
    ];
    const phoneArrows = arrows.filter((arrow) =>
      arrow.classList.contains("deadline-timeline-nav-phone"),
    );
    const wideArrows = arrows.filter((arrow) =>
      arrow.classList.contains("deadline-timeline-nav-wide"),
    );

    expect(phoneArrows).toHaveLength(2);
    expect(wideArrows).toHaveLength(2);
    phoneArrows.forEach((arrow) => {
      const band = arrow.closest(".brand-band");
      expect(band?.classList.contains("deadline-timeline-rows-frame")).toBe(true);
      expect(arrow.getAttribute("data-variant")).toBe("plain");
    });
    wideArrows.forEach((arrow) => {
      expect(arrow.getAttribute("data-variant")).toBe("outline");
    });
  });
});
