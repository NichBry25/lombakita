import { describe, expect, it } from "vitest";
import {
  countdownLabelOf,
  isWibWeekend,
  relativeDayPhraseOf,
  wibDayNumber,
  wibWeekdayName,
} from "./dashboard-dates";

const DAY_MS = 24 * 60 * 60 * 1000;
// A Tuesday, at 10.00 in Western Indonesia Time.
const TUESDAY = new Date("2026-12-08T03:00:00.000Z");
const SUNDAY_NUMBER = wibDayNumber(new Date("2026-12-06T03:00:00.000Z"));

const daysAfterTuesday = (days: number): Date => new Date(TUESDAY.getTime() + days * DAY_MS);
const weekFromSunday = Array.from({ length: 7 }, (_, index) => SUNDAY_NUMBER + index);

describe("the count down to a date", () => {
  it.each([
    [0, "Hari ini", "Today"],
    [1, "H-1", "1 day left"],
    [7, "H-7", "7 days left"],
  ])("reads %i days", (days, indonesian, english) => {
    expect(countdownLabelOf(days, "id")).toBe(indonesian);
    expect(countdownLabelOf(days, "en")).toBe(english);
  });
});

describe("the words for when a date falls", () => {
  it.each([
    [0, "hari ini", "today"],
    [1, "besok", "tomorrow"],
    [3, "Jumat", "Friday"],
    [9, "Kamis depan", "next Thursday"],
  ])("reads a date %i days ahead", (days, indonesian, english) => {
    const date = daysAfterTuesday(days);

    expect(relativeDayPhraseOf(date, TUESDAY, "id")).toBe(indonesian);
    expect(relativeDayPhraseOf(date, TUESDAY, "en")).toBe(english);
  });
});

describe("the days of a week", () => {
  it("has each weekday name in Indonesian", () => {
    const names = weekFromSunday.map((day) => wibWeekdayName(day, "id"));

    expect(names).toEqual(["Minggu", "Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu"]);
  });

  it("has each weekday name in English", () => {
    const names = weekFromSunday.map((day) => wibWeekdayName(day, "en"));

    expect(names).toEqual([
      "Sunday",
      "Monday",
      "Tuesday",
      "Wednesday",
      "Thursday",
      "Friday",
      "Saturday",
    ]);
  });

  it("marks Sunday and Saturday as the weekend", () => {
    expect(weekFromSunday.map(isWibWeekend)).toEqual([
      true,
      false,
      false,
      false,
      false,
      false,
      true,
    ]);
  });
});
