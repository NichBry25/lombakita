import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { REPOST_LIST_WORDS } from "@/lib/language/words/repost-list-words";
import {
  DEIDENTIFIED_REPOST_TAKEDOWN_REASON,
  ORGANIZER_TAKEDOWN_REASON,
  POSTER_TAKEDOWN_REASON,
} from "@/lib/reposts/repost-takedown-reasons";

// A reason the server wrote is shown in the language of the reader. A typed one is shown as stored.
export const shownTakedownReasonOf = (storedReason: string, language: AppLanguage): string => {
  const words = wordsIn(REPOST_LIST_WORDS, language).takedownReasons;
  if (storedReason === ORGANIZER_TAKEDOWN_REASON) return words.organizerRequest;
  if (storedReason === POSTER_TAKEDOWN_REASON) return words.byPoster;
  if (storedReason === DEIDENTIFIED_REPOST_TAKEDOWN_REASON) return words.ownerAccountDeleted;
  return storedReason;
};
