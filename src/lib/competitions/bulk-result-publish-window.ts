import { formatWib } from "@/lib/dates/date-format";
import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { PUBLISH_WORDS } from "@/lib/language/words/publish-words";

// The bulk publish of results opens once the event has ended. The page line and the server refusal
// read the same comparison and the same sentence from here.

// The boundary of deriveCompetitionPhase: at the very instant of the end the event has not ended.
export const hasEventEnded = (eventEndAt: Date | string | null, now: Date): boolean => {
  if (eventEndAt === null) return false;
  return now.getTime() > new Date(eventEndAt).getTime();
};

export const bulkPublishWaitMessageOf = (
  eventEndAt: Date | string | null,
  language: AppLanguage,
): string => {
  const words = wordsIn(PUBLISH_WORDS, language);
  if (eventEndAt === null) return words.resultsWait;
  return words.resultsWaitUntil(formatWib(eventEndAt, "longDateTime", language));
};
