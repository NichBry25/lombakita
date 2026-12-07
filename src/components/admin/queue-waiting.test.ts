import { describe, expect, it } from "vitest";
import { waitingDaysOf, waitingLabelOf } from "./queue-waiting";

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
    expect(waitingLabelOf(false, 8)).toBe("Menunggu 8 hari");
    expect(waitingLabelOf(true, 11)).toBe("Terlambat 11 hari");
    expect(waitingLabelOf(false, 1)).toBe("Menunggu 1 hari");
    expect(waitingLabelOf(false, 0)).toBe("Menunggu hari ini");
    expect(waitingLabelOf(true, 0)).toBe("Terlambat hari ini");
  });
});
