// Day counting for the candidate dashboard, in Western Indonesia Time (UTC+7, no daylight saving),
// the zone every date of the app is shown in.

const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

const WEEKDAY_NAMES = ["Minggu", "Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu"] as const;

// The H-n of a date is orange from this many days on.
export const NEAR_DEADLINE_DAYS = 7;

// The number of the calendar day a moment falls on in WIB, counted from 1 January 1970.
export const wibDayNumber = (moment: Date): number =>
  Math.floor((moment.getTime() + WIB_OFFSET_MS) / DAY_MS);

// Whole calendar days from today to the date, both in WIB. Today is 0.
export const daysFromToday = (date: Date, now: Date): number =>
  wibDayNumber(date) - wibDayNumber(now);

// "H-7" for a date seven days away. A date that is today reads "Hari ini".
export const countdownLabelOf = (days: number): string => (days <= 0 ? "Hari ini" : `H-${days}`);

export const isNearDeadline = (days: number): boolean => days <= NEAR_DEADLINE_DAYS;

// 1 January 1970 was a Thursday, so the weekday of a WIB day number is (n + 4) mod 7.
export const wibWeekdayName = (dayNumber: number): string =>
  WEEKDAY_NAMES[(((dayNumber + 4) % 7) + 7) % 7] ?? "";

// The words for when a date falls, read from today: hari ini, besok, a weekday this week, or a
// weekday of next week. Later dates have no words and the caller shows the date alone.
export const relativeDayPhraseOf = (date: Date, now: Date): string | null => {
  const days = daysFromToday(date, now);
  if (days === 0) return "hari ini";
  if (days === 1) return "besok";
  const weekday = wibWeekdayName(wibDayNumber(date));
  if (days >= 2 && days <= 6) return weekday;
  if (days >= 7 && days <= 13) return `${weekday} depan`;
  return null;
};
