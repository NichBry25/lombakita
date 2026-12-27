import { describe, expect, it } from "vitest";
import { deadlineLabelOf, waitingDaysOf, waitingLabelOf } from "./queue-waiting";

const NOW = new Date("2026-12-07T10:00:00.000Z");

describe("waitingDaysOf", () => {
  it("counts whole days between the sent moment and now", () => {
    expect(waitingDaysOf("2026-11-29T03:11:00.000Z", NOW)).toBe(8);
  });

  it("counts zero under one day", () => {
    expect(waitingDaysOf("2026-12-07T03:00:00.000Z", NOW)).toBe(0);
  });

  it("never returns a negative count", () => {
    expect(waitingDaysOf("2026-12-08T00:00:00.000Z", NOW)).toBe(0);
  });

  it("accepts a Date as the sent moment", () => {
    expect(waitingDaysOf(new Date("2026-11-29T03:11:00.000Z"), NOW)).toBe(8);
  });
});

describe("waitingLabelOf", () => {
  it("writes the waiting label", () => {
    expect(waitingLabelOf(false, 8, "id")).toBe("Menunggu 8 hari");
    expect(waitingLabelOf(true, 11, "id")).toBe("Terlambat 11 hari");
    expect(waitingLabelOf(false, 1, "id")).toBe("Menunggu 1 hari");
    expect(waitingLabelOf(false, 0, "id")).toBe("Menunggu hari ini");
    expect(waitingLabelOf(true, 0, "id")).toBe("Terlambat hari ini");
  });
});

describe("deadlineLabelOf", () => {
  it("writes the days left", () => {
    expect(deadlineLabelOf("2026-12-12T10:00:00.000Z", NOW, "id")).toBe("Sisa 5 hari");
  });

  it("writes the days past", () => {
    expect(deadlineLabelOf("2026-12-06T10:00:00.000Z", NOW, "id")).toBe("Lewat 1 hari");
  });

  it("writes today for under one day left", () => {
    expect(deadlineLabelOf("2026-12-07T20:00:00.000Z", NOW, "id")).toBe("Berakhir hari ini");
  });

  it("writes today for under one day past", () => {
    expect(deadlineLabelOf("2026-12-07T05:00:00.000Z", NOW, "id")).toBe("Lewat hari ini");
  });
});
