// The Linimasa's node shape, the names of its fixed dates and the nodes of a competition with no
// public page yet. A plain module, so a server page and the client strip read the same values.

export type LinimasaNode = {
  key: string;
  label: string;
  // ISO strings, so the server hands them to this client part unchanged. A round without a date
  // has none and stands last.
  at: string | null;
  endsAt: string | null;
  hasTime: boolean;
  badge: string | null;
  note: string | null;
  // The registration close while it is ahead: the date a visitor has to act on.
  isKeyDate: boolean;
  // A result announcement whose date passed with no result.
  isLate: boolean;
};

// The names of the fixed dates, shared by the public page and the organizer's manage page.
export const LINIMASA_LABELS = {
  registrationStart: "Pendaftaran dibuka",
  registrationClose: "Batas pendaftaran",
  eventStart: "Mulai lomba",
  eventEnd: "Akhir lomba",
  results: "Pengumuman hasil",
  awarding: "Penganugerahan",
} as const;

type FixedDates = {
  registrationStartAt: string | null;
  registrationEndAt: string | null;
  eventStartAt: string | null;
  eventEndAt: string | null;
  resultAnnouncementAt: string | null;
};

const fixedNode = (
  key: string,
  label: string,
  at: string | null,
  hasTime: boolean,
): LinimasaNode => ({
  key,
  label,
  at,
  endsAt: null,
  hasTime,
  badge: null,
  note: null,
  isKeyDate: false,
  isLate: false,
});

/**
 * The Linimasa of a competition that has no public page yet: its five fixed dates in date order,
 * the dates not set left out.
 */
export const fixedDateLinimasaNodes = (dates: FixedDates, nowIso: string): LinimasaNode[] => {
  const closeIsAhead =
    dates.registrationEndAt !== null && Date.parse(dates.registrationEndAt) > Date.parse(nowIso);
  const nodes = [
    fixedNode(
      "registration-start",
      LINIMASA_LABELS.registrationStart,
      dates.registrationStartAt,
      true,
    ),
    {
      ...fixedNode(
        "registration-close",
        LINIMASA_LABELS.registrationClose,
        dates.registrationEndAt,
        true,
      ),
      isKeyDate: closeIsAhead,
    },
    fixedNode("event-start", LINIMASA_LABELS.eventStart, dates.eventStartAt, false),
    fixedNode("event-end", LINIMASA_LABELS.eventEnd, dates.eventEndAt, false),
    fixedNode("results", LINIMASA_LABELS.results, dates.resultAnnouncementAt, false),
  ];
  return nodes
    .filter((entry) => entry.at !== null)
    .sort((first, second) => Date.parse(first.at!) - Date.parse(second.at!));
};
