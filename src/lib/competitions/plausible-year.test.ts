import { describe, expect, it } from "vitest";
import { hasImplausibleTypedYear, hasImplausibleUtcYear } from "./plausible-year";

describe("the years a date may carry", () => {
  it.each(["1999-12-31", "2101-01-01", "20266-03-10T17:00", "0202-03-10", "26-03-10"])(
    "refuses the typed value %s",
    (value) => {
      expect(hasImplausibleTypedYear(value)).toBe(true);
    },
  );

  it.each(["2000-01-01", "2100-12-31", "2027-03-10T17:00", ""])(
    "allows the typed value %s",
    (value) => {
      expect(hasImplausibleTypedYear(value)).toBe(false);
    },
  );

  it.each([
    ["1999-12-31T23:59:59.000Z", true],
    ["2000-01-01T00:00:00.000Z", false],
    ["2100-12-31T23:59:59.000Z", false],
    ["2101-01-01T00:00:00.000Z", true],
  ])("judges the instant %s by its UTC year", (instant, isRefused) => {
    expect(hasImplausibleUtcYear(new Date(instant))).toBe(isRefused);
  });
});
