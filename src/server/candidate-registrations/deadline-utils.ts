// Pure utility for deriving upcoming deadlines from a candidate's registrations.
// No DB access, no server-only imports. Safe to import in server components and utilities.

export type UpcomingDeadline = {
  label: "registration_closes" | "event_starts";
  date: Date;
  competitionTitle: string;
  cabangTitle: string | null;
};

type RegistrationWithDates = {
  // Tells two lomba of the same title apart. A caller without it is told apart by title.
  competitionId?: string;
  registrationStatus: string;
  registrationEndAt: Date | null;
  eventStartAt: Date | null;
  competitionTitle: string;
  cabangTitle: string | null;
};

// Collects upcoming deadline dates from non-cancelled registrations.
// - Excludes cancelled registrations entirely.
// - Excludes dates that are not strictly in the future relative to `now`.
// - Carries the cabang title of the registration, null for a competition of one cabang.
// - De-duplicates the same deadline of the same lomba and cabang (a team row and an own row), and
//   keeps two lomba that share a date.
// - Returns the nearest `limit` deadlines sorted ascending, 3 unless the caller asks for more.
export const deriveUpcomingDeadlines = (
  registrations: RegistrationWithDates[],
  now: Date = new Date(),
  limit = 3,
): UpcomingDeadline[] => {
  const candidates: UpcomingDeadline[] = [];
  const seen = new Set<string>();

  for (const reg of registrations) {
    if (reg.registrationStatus === "cancelled") continue;

    const add = (label: UpcomingDeadline["label"], date: Date | null) => {
      if (!date || date.getTime() <= now.getTime()) return;
      const lomba = reg.competitionId ?? reg.competitionTitle;
      const key = `${label}:${date.getTime()}:${lomba}:${reg.cabangTitle ?? ""}`;
      if (seen.has(key)) return;
      seen.add(key);
      candidates.push({
        label,
        date,
        competitionTitle: reg.competitionTitle,
        cabangTitle: reg.cabangTitle,
      });
    };

    add("registration_closes", reg.registrationEndAt);
    add("event_starts", reg.eventStartAt);
  }

  return candidates.sort((a, b) => a.date.getTime() - b.date.getTime()).slice(0, limit);
};
