// Wording of the registrant reminder. Pure module with no DB or server-only imports, so the worker
// and unit tests can import it directly.

import { formatWib } from "@/lib/dates/date-format";
import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { COMPETITION_NOTICE_WORDS } from "@/lib/language/words/competition-notice-words";
import type { RegistrantReminderKind } from "@/server/async/contracts";

export const registrantReminderTitle = (
  reminderKind: RegistrantReminderKind,
  language: AppLanguage,
): string => {
  return wordsIn(COMPETITION_NOTICE_WORDS, language).registrantReminder.titles[reminderKind];
};

export const registrantReminderSubject = (
  reminderKind: RegistrantReminderKind,
  competitionTitle: string,
  language: AppLanguage,
): string => {
  return `${registrantReminderTitle(reminderKind, language)} · ${competitionTitle}`;
};

export const registrantReminderBody = (input: {
  competitionTitle: string;
  cabangTitle: string | null;
  dueFor: Date;
  hasTime: boolean;
  language: AppLanguage;
}): string => {
  const subject =
    input.cabangTitle === null
      ? input.competitionTitle
      : `${input.competitionTitle} · ${input.cabangTitle}`;
  const format = input.hasTime ? "longDateTime" : "longDate";
  const when = formatWib(input.dueFor, format, input.language);
  return `${subject}: ${when}.`;
};
