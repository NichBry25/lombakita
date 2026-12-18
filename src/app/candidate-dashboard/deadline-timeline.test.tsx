// @vitest-environment jsdom

import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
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
    expect(screen.getByText("Dekat")).toBeTruthy();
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

    expect(screen.getByText("Akhir tahun")).toBeTruthy();
    expect(screen.getByText("Awal tahun")).toBeTruthy();
  });
});
