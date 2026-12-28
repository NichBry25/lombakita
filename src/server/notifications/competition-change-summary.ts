// Maps competition edit field names to broad, participant-facing change categories. Used by the
// competition.edited notification copy so participants learn WHAT KIND of change happened
// (schedule / fees / rules) without the notification leaking the old/new values — the competition
// listing page remains the source of truth.
//
// Pure module — no DB or server-only imports — so it is safe to import from the worker and unit
// test directly.

import { GROUP_LINKS_FIELD } from "@/lib/competitions/group-links";
import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { COMPETITION_NOTICE_WORDS } from "@/lib/language/words/competition-notice-words";

export type ChangeCategory =
  | "schedule"
  | "fee"
  | "participantFormat"
  | "location"
  | "title"
  | "link"
  | "cancellationPolicy"
  | "description"
  | "minimumParticipants"
  | "prizes"
  | "city"
  | "resultDate"
  | "groupLinks"
  | "other";

const CHANGE_CATEGORY_BY_FIELD: Record<string, ChangeCategory> = {
  eventStartAt: "schedule",
  eventEndAt: "schedule",
  registrationStartAt: "schedule",
  registrationEndAt: "schedule",
  feeAmount: "fee",
  mode: "participantFormat",
  location: "location",
  minTeamSize: "participantFormat",
  maxTeamSize: "participantFormat",
  title: "title",
  slug: "link",
  allowCancellation: "cancellationPolicy",
  cancellationCutoffDays: "cancellationPolicy",
  description: "description",
  minimumParticipantEntries: "minimumParticipants",
  prizes: "prizes",
  locationCity: "city",
  resultAnnouncementAt: "resultDate",
  [GROUP_LINKS_FIELD]: "groupLinks",
};

// Returns the names of the change categories for the given changed field names, de-duplicated and
// in first-seen order. Unknown fields fall back to the category "other".
export const summarizeChangeCategories = (
  fields: readonly string[],
  language: AppLanguage,
): string[] => {
  const categories: ChangeCategory[] = [];
  for (const field of fields) {
    const category = CHANGE_CATEGORY_BY_FIELD[field] ?? "other";
    if (!categories.includes(category)) {
      categories.push(category);
    }
  }
  const { changeNames } = wordsIn(COMPETITION_NOTICE_WORDS, language).edited;
  return categories.map((category) => changeNames[category]);
};

export const buildCabangEditNoticeBody = (input: {
  competitionTitle: string;
  cabangTitle: string | null;
  changedFields: readonly string[];
  language: AppLanguage;
}): string => {
  const words = wordsIn(COMPETITION_NOTICE_WORDS, input.language).edited;
  const names = summarizeChangeCategories(input.changedFields, input.language);
  const changeList = names.length > 0 ? words.listOfChanges(names) : words.unnamedChange;
  return words.inboxBody({
    competitionTitle: input.competitionTitle,
    cabangTitle: input.cabangTitle,
    changeList,
  });
};
