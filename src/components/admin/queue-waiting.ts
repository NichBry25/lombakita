import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { STAFF_FRAME_WORDS } from "@/lib/language/words/staff-frame-words";

const MILLISECONDS_PER_DAY = 24 * 60 * 60 * 1000;

export const waitingDaysOf = (sentAt: Date | string, now: Date): number => {
  const sentMoment = new Date(sentAt);
  const elapsedDays = Math.floor((now.getTime() - sentMoment.getTime()) / MILLISECONDS_PER_DAY);
  return Math.max(0, elapsedDays);
};

export const waitingLabelOf = (overdue: boolean, days: number, language: AppLanguage): string => {
  const words = wordsIn(STAFF_FRAME_WORDS, language).waiting;
  if (days === 0) return overdue ? words.overdueToday : words.waitingToday;
  return overdue ? words.overdueDays(days) : words.waitingDays(days);
};

export const deadlineLabelOf = (dueAt: Date | string, now: Date, language: AppLanguage): string => {
  const words = wordsIn(STAFF_FRAME_WORDS, language).deadline;
  const remainingMilliseconds = new Date(dueAt).getTime() - now.getTime();
  const wholeDays = Math.floor(Math.abs(remainingMilliseconds) / MILLISECONDS_PER_DAY);
  if (remainingMilliseconds > 0) {
    return wholeDays === 0 ? words.endsToday : words.daysLeft(wholeDays);
  }
  return wholeDays === 0 ? words.passedToday : words.daysPast(wholeDays);
};
