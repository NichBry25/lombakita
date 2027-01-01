import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { ORGANIZER_DOCUMENT_WORDS } from "@/lib/language/words/organizer-document-words";
import { resolveSessionMismatchMessage } from "@/lib/session/session-fetch";
import type { RegistrationDocumentErrorCode } from "@/server/registration-documents/registration-document-core";

export function resolveDocumentRequestErrorMessage(
  code: string | undefined,
  fallback: string,
  language: AppLanguage,
): string {
  if (!code) return fallback;
  const refusals: Partial<Record<RegistrationDocumentErrorCode, string>> = wordsIn(
    ORGANIZER_DOCUMENT_WORDS,
    language,
  ).refusals;
  const sentence = refusals[code as RegistrationDocumentErrorCode] ?? fallback;
  return resolveSessionMismatchMessage(code, sentence, language);
}
