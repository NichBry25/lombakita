import type { RepostFieldErrors } from "@/components/reposts/repost-field-controls";
import { errorMessageFor } from "@/lib/errors/error-copy";
import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { COMPETITION_FIELD_WORDS } from "@/lib/language/words/competition-field-words";
import { REPOST_REFUSAL_WORDS } from "@/lib/language/words/repost-refusal-words";
import { separatorBefore } from "@/lib/text/indonesian-list";

type RefusalPayload = {
  code: string | null;
  message: string | null;
  fields: string[];
  listingPath: string | null;
};

export type Refusal = {
  message: string;
  fieldErrors: RepostFieldErrors;
  listingPath: string | null;
};

const INCOMPLETE_PUBLISH_CODE = "repost_publish_incomplete";

const CABANG_FIELD_KEY = /^categories\.(\d+)\.(\w+)$/;

const MAX_NAMED_FIELDS = 3;

const isLabelKey = <Labels extends object>(
  labels: Labels,
  key: string,
): key is Extract<keyof Labels, string> => Object.hasOwn(labels, key);

/** The words that name one request key in the banner, or null for a key the form has no label for. */
const fieldNameOf = (key: string, cabangCount: number, language: AppLanguage): string | null => {
  const fieldLabels = wordsIn(COMPETITION_FIELD_WORDS, language);
  if (isLabelKey(fieldLabels.repost, key)) return fieldLabels.repost[key];
  const match = CABANG_FIELD_KEY.exec(key);
  const field = match?.[2];
  if (match === null || field === undefined) return null;
  if (!isLabelKey(fieldLabels.branch, field)) return null;
  const label = fieldLabels.branch[field];
  if (cabangCount < 2) return label;
  return wordsIn(REPOST_REFUSAL_WORDS, language).fieldOfBranch(Number(match[1]) + 1, label);
};

/** The sentence of an incomplete repost, then up to three of the fields it names, in its order. */
const incompleteBannerOf = (
  sentence: string,
  fields: readonly string[],
  cabangCount: number,
  language: AppLanguage,
): string => {
  const names = fields
    .map((key) => fieldNameOf(key, cabangCount, language))
    .filter((name): name is string => name !== null);
  if (names.length === 0) return sentence;
  const lead = sentence.replace(/\.$/, "");
  const shown = names.slice(0, MAX_NAMED_FIELDS);
  const restCount = names.length - shown.length;
  const { otherFields } = wordsIn(REPOST_REFUSAL_WORDS, language);
  const listed = restCount > 0 ? [...shown, otherFields(restCount)] : shown;
  const list = listed
    .map((name, index) => `${separatorBefore(index, listed.length, language)}${name}`)
    .join("");
  return `${lead}: ${list}.`;
};

const SECONDS_PER_MINUTE = 60;
const MINUTES_PER_HOUR = 60;

// Minutes below an hour, otherwise hours. Both round up, so the wait is never understated.
const retryAfterPhraseOf = (response: Response, language: AppLanguage): string | null => {
  const words = wordsIn(REPOST_REFUSAL_WORDS, language);
  const seconds = Number(response.headers.get("Retry-After"));
  if (!Number.isFinite(seconds) || seconds <= 0) return null;
  const minutes = Math.ceil(seconds / SECONDS_PER_MINUTE);
  if (minutes < MINUTES_PER_HOUR) return words.waitMinutes(minutes);
  return words.waitHours(Math.ceil(minutes / MINUTES_PER_HOUR));
};

const waitMessageOf = (
  code: string | null,
  response: Response,
  language: AppLanguage,
): string | null => {
  const words = wordsIn(REPOST_REFUSAL_WORDS, language);
  const openings: Partial<Record<string, string>> = words.waitOpenings;
  const opening = code === null ? undefined : openings[code];
  const phrase = retryAfterPhraseOf(response, language);
  if (opening === undefined || phrase === null) return null;
  return words.waitMessage(opening, phrase);
};

const readRefusalPayload = async (response: Response): Promise<RefusalPayload> => {
  try {
    const body = (await response.json()) as {
      error?: {
        code?: unknown;
        message?: unknown;
        details?: { fields?: unknown; listingPath?: unknown };
      };
    };
    const error = body.error;
    const fields = Array.isArray(error?.details?.fields)
      ? error.details.fields.filter((field): field is string => typeof field === "string")
      : [];
    return {
      code: typeof error?.code === "string" ? error.code : null,
      message: typeof error?.message === "string" ? error.message : null,
      fields,
      listingPath:
        typeof error?.details?.listingPath === "string" ? error.details.listingPath : null,
    };
  } catch {
    return { code: null, message: null, fields: [], listingPath: null };
  }
};

const CABANG_SIGN_UP_KEY = /^categories\.\d+\.registrationUrl$/;

// A field the publish needs together with another one says which two can fill the need.
const missingFieldMessageOf = (field: string, language: AppLanguage): string => {
  const words = wordsIn(REPOST_REFUSAL_WORDS, language);
  if (CABANG_SIGN_UP_KEY.test(field)) return words.branchSourceNeeded;
  if (field === "organizerDisplayName") return words.organizerNeeded;
  return words.requiredField;
};

const toFieldErrors = (
  payload: RefusalPayload,
  message: string,
  language: AppLanguage,
): RepostFieldErrors => {
  const isIncomplete = payload.code === INCOMPLETE_PUBLISH_CODE;
  const errors: RepostFieldErrors = {};
  for (const field of payload.fields) {
    errors[field] = isIncomplete ? missingFieldMessageOf(field, language) : message;
  }
  return errors;
};

/** Reads a refused response into the sentence to show and the fields it names. */
export const toRefusal = async (
  response: Response,
  fallback: string,
  // How many cabang the form holds, so a refused publish numbers the cabang it names.
  cabangCount = 1,
  language: AppLanguage,
): Promise<Refusal> => {
  const words = wordsIn(REPOST_REFUSAL_WORDS, language);
  const payload = await readRefusalPayload(response);
  const serverMessage = payload.message ?? fallback;
  const message =
    waitMessageOf(payload.code, response, language) ??
    errorMessageFor(payload.code, words.refusals, serverMessage);
  const fieldErrors = toFieldErrors(payload, message, language);
  if (payload.code !== INCOMPLETE_PUBLISH_CODE) {
    return { message, fieldErrors, listingPath: payload.listingPath };
  }
  const sentence = words.incompleteSentence(message);
  const banner = incompleteBannerOf(sentence, payload.fields, cabangCount, language);
  return { message: banner, fieldErrors, listingPath: payload.listingPath };
};

export const jsonRequest = (method: string, body?: unknown): RequestInit => ({
  method,
  headers: { "content-type": "application/json" },
  body: body === undefined ? undefined : JSON.stringify(body),
});
