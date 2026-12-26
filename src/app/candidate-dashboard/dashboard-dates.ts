// Day counting for the candidate dashboard, in Western Indonesia Time (UTC+7, no daylight saving),
// the zone every date of the app is shown in.

import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { CANDIDATE_DASHBOARD_WORDS } from "@/lib/language/words/candidate-dashboard-words";
import { COMPETITION_TIMELINE_WORDS } from "@/lib/language/words/competition-timeline-words";

const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

const SUNDAY_INDEX = 0;
const SATURDAY_INDEX = 6;

// The count down to a date is orange from this many days on.
export const NEAR_DEADLINE_DAYS = 7;

// The number of the calendar day a moment falls on in WIB, counted from 1 January 1970.
export const wibDayNumber = (moment: Date): number =>
  Math.floor((moment.getTime() + WIB_OFFSET_MS) / DAY_MS);

// Whole calendar days from today to the date, both in WIB. Today is 0.
export const daysFromToday = (date: Date, now: Date): number =>
  wibDayNumber(date) - wibDayNumber(now);

// The days left to a date: "H-7" or "in 7 days". A date that is today reads as today.
export const countdownLabelOf = (days: number, language: AppLanguage): string => {
  if (days <= 0) return wordsIn(COMPETITION_TIMELINE_WORDS, language).today;
  return wordsIn(CANDIDATE_DASHBOARD_WORDS, language).days.daysLeft(days);
};

export const isNearDeadline = (days: number): boolean => days <= NEAR_DEADLINE_DAYS;

// 1 January 1970 was a Thursday, so the weekday of a WIB day number is (n + 4) mod 7.
const wibWeekdayIndex = (dayNumber: number): number => (((dayNumber + 4) % 7) + 7) % 7;

export const isWibWeekend = (dayNumber: number): boolean => {
  const weekdayIndex = wibWeekdayIndex(dayNumber);
  return weekdayIndex === SATURDAY_INDEX || weekdayIndex === SUNDAY_INDEX;
};

export const wibWeekdayName = (dayNumber: number, language: AppLanguage): string => {
  const { weekdayNames } = wordsIn(CANDIDATE_DASHBOARD_WORDS, language).days;
  return weekdayNames[wibWeekdayIndex(dayNumber)] ?? "";
};

// The words for when a date falls, read from today: today, tomorrow, a weekday this week, or a
// day of next week. Later dates have no words and the caller shows the date alone.
export const relativeDayPhraseOf = (
  date: Date,
  now: Date,
  language: AppLanguage,
): string | null => {
  const words = wordsIn(CANDIDATE_DASHBOARD_WORDS, language).days;
  const days = daysFromToday(date, now);
  if (days === 0) return words.todayInSentence;
  if (days === 1) return words.tomorrowInSentence;
  const weekday = wibWeekdayName(wibDayNumber(date), language);
  if (days >= 2 && days <= 6) return weekday;
  if (days >= 7 && days <= 13) return words.weekdayNextWeek(weekday, days);
  return null;
};
