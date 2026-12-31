import { describe, expect, it } from "vitest";
import { toDateTimeLocalValue } from "./date-time-local";

// A moment built from local parts reads back the same in every zone.
const localMoment = (year: number): Date => {
  const moment = new Date(2026, 2, 10, 17, 5);
  moment.setFullYear(year);
  return moment;
};

describe("a moment as the value of a datetime-local field", () => {
  it("writes the year 202 as 0202", () => {
    expect(toDateTimeLocalValue(localMoment(202))).toBe("0202-03-10T17:05");
  });

  it("reads a stored instant string the same as its moment", () => {
    expect(toDateTimeLocalValue(localMoment(2027).toISOString())).toBe("2027-03-10T17:05");
  });

  it.each([null, "", "not a date", new Date(Number.NaN)])("gives nothing for %s", (moment) => {
    expect(toDateTimeLocalValue(moment)).toBe("");
  });
});
