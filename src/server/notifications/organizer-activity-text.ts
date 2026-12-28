// Wording of the organizer's activity notice. Pure module (no DB or server-only imports), so the
// worker and unit tests can import it directly.

import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { INSTITUTION_NOTICE_WORDS } from "@/lib/language/words/institution-notice-words";
import type { OrganizerActivityKind } from "@/server/async/contracts";

export const organizerActivityTitle = (
  label: string,
  activityKind: OrganizerActivityKind,
  count: number,
  language: AppLanguage,
): string => {
  const words = wordsIn(INSTITUTION_NOTICE_WORDS, language).organizerActivity;
  const countedItems = words.newItems[activityKind](count);
  return `${label}: ${countedItems}`;
};

export const organizerActivityBody = (competitionTitle: string, language: AppLanguage): string => {
  return wordsIn(INSTITUTION_NOTICE_WORDS, language).organizerActivity.body(competitionTitle);
};
