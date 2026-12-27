// What an owner or staff member who holds an entry in a competition is told in place of the other
// entrants' work. Services refuse with the code and the Indonesian sentence, pages show the sentence
// of their language, and forms match on the code.

import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { HOST_IS_ENTRANT_WORDS } from "@/lib/language/words/host-is-entrant-words";

export const HOST_IS_ENTRANT_CODE = "host_is_entrant";

export const HOST_IS_ENTRANT_MESSAGE = HOST_IS_ENTRANT_WORDS.id.notice;

// What a button shows for a request the server answered with a failure: the notice above in the
// page's language when that is the refusal, else the button's own.
export const failureMessageFrom = async (
  response: Response,
  fallback: string,
  language: AppLanguage,
): Promise<string> => {
  const body = (await response.json().catch(() => null)) as { error?: { code?: string } } | null;
  if (body?.error?.code === HOST_IS_ENTRANT_CODE) {
    return wordsIn(HOST_IS_ENTRANT_WORDS, language).notice;
  }
  return fallback;
};
