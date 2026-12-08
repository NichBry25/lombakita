// Wording of the registrant reminder (Bahasa Indonesia). Pure module with no DB or server-only
// imports, so the worker and unit tests can import it directly.

import { formatWib } from "@/lib/dates/date-format";
import type { RegistrantReminderKind } from "@/server/async/contracts";

const TITLE_BY_REMINDER_KIND: Record<RegistrantReminderKind, string> = {
  submission_three_days: "Batas pengumpulan karya 3 hari lagi",
  submission_one_day: "Batas pengumpulan karya besok",
  event_start_one_day: "Lomba dimulai besok",
};

export const registrantReminderTitle = (reminderKind: RegistrantReminderKind): string => {
  return TITLE_BY_REMINDER_KIND[reminderKind];
};

export const registrantReminderSubject = (
  reminderKind: RegistrantReminderKind,
  competitionTitle: string,
): string => {
  return `${registrantReminderTitle(reminderKind)} · ${competitionTitle}`;
};

export const registrantReminderBody = (input: {
  competitionTitle: string;
  cabangTitle: string | null;
  dueFor: Date;
  hasTime: boolean;
}): string => {
  const subject =
    input.cabangTitle === null
      ? input.competitionTitle
      : `${input.competitionTitle} · ${input.cabangTitle}`;
  const when = formatWib(input.dueFor, input.hasTime ? "longDateTime" : "longDate");
  return `${subject}: ${when}.`;
};
