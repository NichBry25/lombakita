// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  WIB_TIME_ZONE,
  formatDateIn,
  formatWib,
  formatWibDateStamp,
  type DateFormatName,
} from "./date-format";

describe("date formats", () => {
  it("prints a WIB evening deadline on its own day and time", () => {
    expect(formatWib("2026-11-20T16:30:00Z", "longDateTime")).toBe("20 November 2026 pukul 23.30");
  });

  it("prints the same instant in another zone when asked", () => {
    expect(formatDateIn("2026-11-20T16:30:00Z", "longDateTime", "Asia/Makassar")).toBe(
      "21 November 2026 pukul 00.30",
    );
  });

  it("capitalises the finance separator", () => {
    expect(formatWib("2026-11-20T16:30:00Z", "financeDateTime")).toBe(
      "20 November 2026 Pukul 23.30",
    );
  });

  it("prints the WIB calendar day of an instant that is still the day before in UTC", () => {
    expect(formatWib("2026-11-20T18:30:00Z", "longDate")).toBe("21 November 2026");
  });

  it("stamps a file name with the WIB date", () => {
    expect(formatWibDateStamp(new Date("2026-11-20T18:30:00Z"))).toBe("2026-11-21");
  });

  it("writes a year below 1000 with four digits", () => {
    expect(formatWibDateStamp(new Date("0202-12-02T05:00:00Z"))).toBe("0202-12-02");
  });

  it("shows a dash for an unreadable date", () => {
    expect(formatWib("not a date", "longDate")).toBe("—");
  });

  it("names the zone it formats emails in", () => {
    expect(WIB_TIME_ZONE).toBe("Asia/Jakarta");
  });

  it("prints every format in WIB", () => {
    const value = "2026-11-20T16:30:00Z";
    expect(formatWib(value, "numericDate")).toBe("20/11/2026");
    expect(formatWib(value, "numericDateTime")).toBe("20/11/2026, 23.30.00");
    expect(formatWib(value, "shortDate")).toBe("20 Nov 2026");
    expect(formatWib(value, "shortDateTime")).toBe("20 Nov 2026, 23.30");
    expect(formatWib(value, "shortDateTimeAt")).toBe("20 Nov 2026 pukul 23.30");
    expect(formatWib(value, "clockTime")).toBe("23.30");
    expect(formatWib(value, "shortDateTimeSeconds")).toBe("20 Nov 2026, 23.30.00");
    expect(formatWib(value, "longDate")).toBe("20 November 2026");
    expect(formatWib(value, "longDateTime")).toBe("20 November 2026 pukul 23.30");
    expect(formatWib(value, "dayMonth")).toBe("20 November");
    expect(formatWib(value, "dayMonthShort")).toBe("20 Nov");
    expect(formatWib(value, "dayMonthShortNumeric")).toBe("20 Nov");
    expect(formatWib(value, "financeDateTime")).toBe("20 November 2026 Pukul 23.30");
  });

  it("formats a WIB calendar date as day and short month", () => {
    expect(formatWib("2027-02-02", "dayMonthShortNumeric")).toBe("2 Feb");
  });
});

describe("formatWib in English", () => {
  const value = "2027-01-04T03:45:00Z";

  it.each([
    ["shortDate", "4 Jan 2027"],
    ["shortDateTime", "4 Jan 2027, 10:45"],
    ["shortDateTimeAt", "4 Jan 2027 at 10:45"],
    ["shortDateTimeSeconds", "4 Jan 2027, 10:45:00"],
    ["longDate", "4 January 2027"],
    ["longDateTime", "4 January 2027 at 10:45"],
    ["dayMonth", "4 January"],
    ["timeOfDay", "at 10:45"],
    ["clockTime", "10:45"],
    ["dayMonthShort", "04 Jan"],
    ["dayMonthShortNumeric", "4 Jan"],
    ["yearOnly", "2027"],
    ["financeDateTime", "4 January 2027 at 10:45"],
  ] as const)("writes %s in English", (format, expected) => {
    expect(formatWib(value, format, "en")).toBe(expected);
  });
});

describe("formatWib without a language", () => {
  const value = "2027-01-04T03:45:00Z";
  // The type makes a format missing from this list fail the typecheck.
  const everyFormat: Record<DateFormatName, true> = {
    numericDate: true,
    numericDateTime: true,
    shortDate: true,
    shortDateTime: true,
    shortDateTimeAt: true,
    shortDateTimeSeconds: true,
    longDate: true,
    longDateTime: true,
    dayMonth: true,
    timeOfDay: true,
    clockTime: true,
    dayMonthShort: true,
    dayMonthShortNumeric: true,
    yearOnly: true,
    financeDateTime: true,
  };

  it("writes Indonesian, as with id", () => {
    for (const format of Object.keys(everyFormat) as DateFormatName[]) {
      expect(formatWib(value, format), format).toBe(formatWib(value, format, "id"));
    }
    expect(formatWib(value, "longDateTime")).toBe("4 Januari 2027 pukul 10.45");
    expect(formatWib(value, "longDateTime", "id")).toBe("4 Januari 2027 pukul 10.45");
  });

  it("gives the dash for an invalid date in English", () => {
    expect(formatWib("not a date", "shortDate", "en")).toBe(formatWib("not a date", "shortDate"));
  });
});

describe("English short months", () => {
  const september = "2027-09-04T03:45:00Z";

  it("cuts September to three letters", () => {
    expect(formatWib(september, "shortDate", "en")).toBe("4 Sep 2027");
    expect(formatWib(september, "shortDateTimeAt", "en")).toBe("4 Sep 2027 at 10:45");
    expect(formatWib(september, "dayMonthShort", "en")).toBe("04 Sep");
    expect(formatWib(september, "dayMonthShortNumeric", "en")).toBe("4 Sep");
  });

  it("keeps the long month whole", () => {
    expect(formatWib(september, "longDate", "en")).toBe("4 September 2027");
  });

  it("leaves Indonesian as it is", () => {
    expect(formatWib(september, "shortDate")).toBe("4 Sep 2027");
  });
});
