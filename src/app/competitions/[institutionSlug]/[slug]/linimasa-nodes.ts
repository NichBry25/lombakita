// The Linimasa's node shape, the names of its fixed dates and the nodes of a competition with no
// public page yet. A plain module, so a server page and the client strip read the same values.

import { DEFAULT_APP_LANGUAGE, type AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { COMPETITION_TIMELINE_WORDS } from "@/lib/language/words/competition-timeline-words";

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
export const LINIMASA_LABELS = COMPETITION_TIMELINE_WORDS.id.nodes;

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
export const fixedDateLinimasaNodes = (
  dates: FixedDates,
  nowIso: string,
  language: AppLanguage = DEFAULT_APP_LANGUAGE,
): LinimasaNode[] => {
  const labels = wordsIn(COMPETITION_TIMELINE_WORDS, language).nodes;
  const closeIsAhead =
    dates.registrationEndAt !== null && Date.parse(dates.registrationEndAt) > Date.parse(nowIso);
  const nodes = [
    fixedNode("registration-start", labels.registrationStart, dates.registrationStartAt, true),
    {
      ...fixedNode("registration-close", labels.registrationClose, dates.registrationEndAt, true),
      isKeyDate: closeIsAhead,
    },
    fixedNode("event-start", labels.eventStart, dates.eventStartAt, false),
    fixedNode("event-end", labels.eventEnd, dates.eventEndAt, false),
    fixedNode("results", labels.results, dates.resultAnnouncementAt, false),
  ];
  return nodes
    .filter((entry) => entry.at !== null)
    .sort((first, second) => Date.parse(first.at!) - Date.parse(second.at!));
};
