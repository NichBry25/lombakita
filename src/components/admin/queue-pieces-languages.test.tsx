// @vitest-environment jsdom

import type { ReactNode } from "react";
import { describe, expect, it } from "vitest";
import { render } from "@testing-library/react";
import { LanguageProvider } from "@/components/language/language-context";
import type { AppLanguage } from "@/lib/language/app-languages";
import { DeadlineDates } from "./deadline-bar";
import { EmptyValue } from "./empty-value";
import { deadlineLabelOf, waitingLabelOf } from "./queue-waiting";
import { ScheduleTimeline } from "./schedule-timeline";

const NOW = new Date("2026-12-07T10:00:00.000Z");

const textOf = (language: AppLanguage, piece: ReactNode): string => {
  const { container, unmount } = render(
    <LanguageProvider language={language}>{piece}</LanguageProvider>,
  );
  const text = container.textContent ?? "";
  unmount();
  return text;
};

describe("how long an entry waits, in both languages", () => {
  it.each([
    [false, 0, "Menunggu hari ini", "Waiting since today"],
    [false, 1, "Menunggu 1 hari", "Waiting 1 day"],
    [false, 8, "Menunggu 8 hari", "Waiting 8 days"],
    [true, 0, "Terlambat hari ini", "Overdue, waiting since today"],
    [true, 1, "Terlambat 1 hari", "Overdue, waiting 1 day"],
    [true, 11, "Terlambat 11 hari", "Overdue, waiting 11 days"],
  ])("overdue %s after %i days", (overdue, days, indonesian, english) => {
    expect(waitingLabelOf(overdue, days, "id")).toBe(indonesian);
    expect(waitingLabelOf(overdue, days, "en")).toBe(english);
  });
});

describe("how much time a decision has, in both languages", () => {
  it.each([
    ["2026-12-07T20:00:00.000Z", "Berakhir hari ini", "Ends today"],
    ["2026-12-08T10:00:00.000Z", "Sisa 1 hari", "1 day left"],
    ["2026-12-12T10:00:00.000Z", "Sisa 5 hari", "5 days left"],
    ["2026-12-07T05:00:00.000Z", "Lewat hari ini", "Overdue today"],
    ["2026-12-06T10:00:00.000Z", "Lewat 1 hari", "1 day overdue"],
    ["2026-12-04T10:00:00.000Z", "Lewat 3 hari", "3 days overdue"],
  ])("due %s", (dueAt, indonesian, english) => {
    expect(deadlineLabelOf(dueAt, NOW, "id")).toBe(indonesian);
    expect(deadlineLabelOf(dueAt, NOW, "en")).toBe(english);
  });
});

describe("the shared queue pieces on an English page", () => {
  it("leads the frozen date and the decision date", () => {
    const piece = (
      <DeadlineDates startedAt="2026-11-29T00:00:00.000Z" dueAt="2026-12-09T00:00:00.000Z" />
    );

    expect(textOf("en", piece)).toBe("Frozen 29 Nov 2026decision due 9 Dec 2026");
    expect(textOf("id", piece)).toBe("Dibekukan 29 Nov 2026batas keputusan 9 Des 2026");
  });

  it("says whether a step has passed and names an empty date", () => {
    const piece = (
      <ScheduleTimeline
        now={NOW}
        steps={[
          { label: "A", value: "2026-12-01T00:00:00.000Z" },
          { label: "B", value: null },
        ]}
      />
    );

    const english = textOf("en", piece);

    expect(english.startsWith("Already passed: A")).toBe(true);
    expect(english.endsWith("Not yet: B-Not filled in")).toBe(true);
    const indonesian = textOf("id", piece);
    expect(indonesian.startsWith("Sudah lewat: A")).toBe(true);
    expect(indonesian.endsWith("Belum tiba: B-Belum diisi")).toBe(true);
  });

  it("names an empty value for a screen reader", () => {
    expect(textOf("en", <EmptyValue />)).toBe("-Not filled in");
    expect(textOf("id", <EmptyValue />)).toBe("-Belum diisi");
  });
});
