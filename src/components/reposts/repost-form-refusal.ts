import type { RepostFieldErrors } from "@/components/reposts/repost-field-controls";
import {
  sentStagePositionsOf,
  type RepostStageValues,
} from "@/components/reposts/repost-form-values";
import { errorMessageFor } from "@/lib/errors/error-copy";
import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { COMPETITION_FIELD_WORDS } from "@/lib/language/words/competition-field-words";
import { REPOST_FORM_WORDS } from "@/lib/language/words/repost-form-words";
import {
  REPOST_REFUSAL_WORDS,
  type DraftOnlyAction,
} from "@/lib/language/words/repost-refusal-words";
import { REPOST_VALUE_WORDS } from "@/lib/language/words/repost-value-words";
import { repostCabangFieldLabelsIn } from "@/lib/reposts/repost-field-labels";
import { separatorBefore } from "@/lib/text/indonesian-list";

type RefusalPayload = {
  code: string | null;
  message: string | null;
  fields: string[];
  listingPath: string | null;
  // Why a value was refused and the limit its sentence names. Both null when the answer has none.
  reason: string | null;
  limit: number | null;
};

export type Refusal = {
  message: string;
  fieldErrors: RepostFieldErrors;
  listingPath: string | null;
  // The code of the refused answer. A refusal the form makes itself has none.
  code?: string | null;
};

/**
 * The sentences a caller adds for the codes and reasons of its own surface. An Indonesian page holds
 * none, so it keeps the server's sentence.
 */
export type SurfaceRefusalWords = {
  codes: Partial<Record<string, string>>;
  fixedReasons?: Partial<Record<string, string>>;
  limitedReasons?: Partial<Record<string, (limit: number) => string>>;
};

const NO_SURFACE_WORDS: SurfaceRefusalWords = { codes: {} };

const INCOMPLETE_PUBLISH_CODE = "repost_publish_incomplete";
const INVALID_VALUE_CODE = "repost_invalid_value";
const REMOVED_LINK_CODE = "repost_link_removed";
const NOT_DRAFT_CODE = "repost_not_draft";

const CABANG_FIELD_KEY = /^categories\.(\d+)\.(\w+)$/;
const FEE_WAVE_FIELD_KEY = /^categories\.(\d+)\.feeWaves\.\d+\.(\w+)$/;
const GROUP_LINK_FIELD_KEY = /^categories\.(\d+)\.groupLinks\.\d+\.(\w+)$/;
const PRIZE_ROW_FIELD_KEY = /^categories\.(\d+)\.prizes\.\d+\.(\w+)$/;
const GUIDEBOOK_ROW_FIELD_KEY = /^guidebooks\.\d+\.(\w+)$/;
const STAGE_ROW_FIELD_KEY = /^stages\.\d+\.(\w+)$/;
const STAGE_ROW_KEY = /^stages\.(\d+)(\..+)?$/;

const MAX_NAMED_FIELDS = 3;

const isLabelKey = <Labels extends object>(
  labels: Labels,
  key: string,
): key is Extract<keyof Labels, string> => Object.hasOwn(labels, key);

// The guidebook list stands once for the repost, so its fields are named without a cabang.
const guidebookFieldNameOf = (key: string, language: AppLanguage): string | null => {
  const { fieldNames, guidebookNames } = wordsIn(REPOST_VALUE_WORDS, language);
  if (key === "guidebooks") return fieldNames.guidebooks;
  const field = GUIDEBOOK_ROW_FIELD_KEY.exec(key)?.[1];
  if (field === undefined || !isLabelKey(guidebookNames, field)) return null;
  return guidebookNames[field];
};

// The stage list also stands once for the repost, under its own key among the list names.
const stageFieldNameOf = (key: string, language: AppLanguage): string | null => {
  const { stageNames } = wordsIn(REPOST_VALUE_WORDS, language);
  const field = STAGE_ROW_FIELD_KEY.exec(key)?.[1];
  if (field === undefined || !isLabelKey(stageNames, field)) return null;
  return stageNames[field];
};

/** The words that name one request key in the banner, or null for a key the form has no label for. */
const fieldNameOf = (key: string, cabangCount: number, language: AppLanguage): string | null => {
  const fieldLabels = wordsIn(COMPETITION_FIELD_WORDS, language);
  if (isLabelKey(fieldLabels.repost, key)) return fieldLabels.repost[key];
  const listRowName = guidebookFieldNameOf(key, language) ?? stageFieldNameOf(key, language);
  if (listRowName !== null) return listRowName;
  const match = CABANG_FIELD_KEY.exec(key);
  const field = match?.[2];
  if (match === null || field === undefined) return null;
  const cabangLabels = repostCabangFieldLabelsIn(language);
  if (!isLabelKey(cabangLabels, field)) return null;
  const label = cabangLabels[field];
  // The row of the only cabang's name is labelled by the lomba, not by the cabang.
  const onlyLabel =
    field === "title" ? wordsIn(REPOST_FORM_WORDS, language).branches.onlyName : label;
  if (cabangCount < 2) return onlyLabel;
  return wordsIn(REPOST_REFUSAL_WORDS, language).fieldOfBranch(Number(match[1]) + 1, label);
};

// A field of one row inside a cabang: a fee wave, a group link or a prize row.
const rowFieldNameOf = (key: string, cabangCount: number, language: AppLanguage): string | null => {
  const { feeWave } = wordsIn(COMPETITION_FIELD_WORDS, language);
  const { groupLinkNames, prizeRowNames } = wordsIn(REPOST_VALUE_WORDS, language);
  const rowKinds: [RegExp, Partial<Record<string, string>>][] = [
    [FEE_WAVE_FIELD_KEY, feeWave],
    [GROUP_LINK_FIELD_KEY, groupLinkNames],
    [PRIZE_ROW_FIELD_KEY, prizeRowNames],
  ];
  for (const [pattern, labels] of rowKinds) {
    const match = pattern.exec(key);
    const field = match?.[2];
    if (match === null || field === undefined) continue;
    if (!isLabelKey(labels, field)) return null;
    const label = labels[field];
    if (label === undefined) return null;
    if (cabangCount < 2) return label;
    return wordsIn(REPOST_REFUSAL_WORDS, language).fieldOfBranch(Number(match[1]) + 1, label);
  }
  return null;
};

/** The name of the refused field in a sentence about its value, or null for a key with no name. */
const valueFieldNameOf = (
  key: string,
  cabangCount: number,
  language: AppLanguage,
): string | null => {
  const formName = fieldNameOf(key, cabangCount, language);
  if (formName !== null) return formName;
  const rowFieldName = rowFieldNameOf(key, cabangCount, language);
  if (rowFieldName !== null) return rowFieldName;
  const { fieldNames } = wordsIn(REPOST_VALUE_WORDS, language);
  return isLabelKey(fieldNames, key) ? fieldNames[key] : null;
};

/** The sentence of a reason, or null for a reason this page does not know or cannot complete. */
const reasonSentenceOf = (
  { reason, limit }: RefusalPayload,
  fieldName: string | null,
  language: AppLanguage,
): string | null => {
  const words = wordsIn(REPOST_VALUE_WORDS, language);
  if (reason === null) return null;
  if (isLabelKey(words.fixed, reason)) return words.fixed[reason];
  if (fieldName === null) return null;
  if (isLabelKey(words.named, reason)) return words.named[reason](fieldName);
  if (isLabelKey(words.limited, reason) && limit !== null) {
    return words.limited[reason](fieldName, limit);
  }
  return null;
};

/** The sentence a caller has for a reason of its own, or null. */
const surfaceReasonSentenceOf = (
  { reason, limit }: RefusalPayload,
  { fixedReasons = {}, limitedReasons = {} }: SurfaceRefusalWords,
): string | null => {
  if (reason === null) return null;
  if (isLabelKey(fixedReasons, reason)) return fixedReasons[reason] ?? null;
  if (!isLabelKey(limitedReasons, reason) || limit === null) return null;
  return limitedReasons[reason]?.(limit) ?? null;
};

/**
 * The sentence of repost_link_removed, or null for any other code. For an answer that names no known
 * reason, an Indonesian page shows the server's sentence and an English page shows the fallback.
 * When the refused field is one of a cabang, the sentence says which cabang.
 */
export const removedLinkMessageOf = (
  answer: {
    code?: string | null;
    reason?: unknown;
    message?: string | null;
    fields?: readonly string[];
  },
  fallback: string,
  language: AppLanguage,
): string | null => {
  if (answer.code !== REMOVED_LINK_CODE) return null;
  const { removedLinkReasons, removedLinkOfBranch } = wordsIn(REPOST_REFUSAL_WORDS, language);
  const { reason, fields = [] } = answer;
  const serverSentence = answer.message ?? fallback;
  if (typeof reason === "string" && isLabelKey(removedLinkReasons, reason)) {
    const sentence = removedLinkReasons[reason];
    const cabangField = CABANG_FIELD_KEY.exec(fields[0] ?? "");
    if (cabangField === null) return sentence;
    const branchNumber = Number(cabangField[1]) + 1;
    return removedLinkOfBranch(branchNumber, sentence, serverSentence);
  }
  if (language === "en") return fallback;
  return serverSentence;
};

/**
 * The English sentence of a refused value. Null on an Indonesian page, which shows the server's own
 * sentence, and for a refusal that is no refused value.
 */
const refusedValueMessageOf = (
  payload: RefusalPayload,
  cabangCount: number,
  surfaceWords: SurfaceRefusalWords,
  language: AppLanguage,
): string | null => {
  if (language === "id") return null;
  const surfaceSentence = surfaceReasonSentenceOf(payload, surfaceWords);
  if (surfaceSentence !== null) return surfaceSentence;
  const [field] = payload.fields;
  const fieldName = field === undefined ? null : valueFieldNameOf(field, cabangCount, language);
  const reasonSentence = reasonSentenceOf(payload, fieldName, language);
  if (reasonSentence !== null) return reasonSentence;
  if (payload.code !== INVALID_VALUE_CODE) return null;
  const words = wordsIn(REPOST_VALUE_WORDS, language);
  return fieldName === null ? words.notValidUnnamed : words.notValid(fieldName);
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

/** An Indonesian page words an unlisted code by the server's message, an English page never does. */
const sentenceOfCode = (
  payload: RefusalPayload,
  fallback: string,
  surfaceWords: SurfaceRefusalWords,
  language: AppLanguage,
): string => {
  const words = wordsIn(REPOST_REFUSAL_WORDS, language);
  const surfaceCopy = { ...words.refusals, ...words.serverWorded, ...surfaceWords.codes };
  const unlistedSentence = language === "id" ? (payload.message ?? fallback) : fallback;
  return errorMessageFor(payload.code, surfaceCopy, unlistedSentence, language);
};

const readRefusalPayload = async (response: Response): Promise<RefusalPayload> => {
  try {
    const body = (await response.json()) as {
      error?: {
        code?: unknown;
        message?: unknown;
        details?: {
          fields?: unknown;
          listingPath?: unknown;
          reason?: unknown;
          limit?: unknown;
        };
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
      reason: typeof error?.details?.reason === "string" ? error.details.reason : null,
      limit: typeof error?.details?.limit === "number" ? error.details.limit : null,
    };
  } catch {
    return {
      code: null,
      message: null,
      fields: [],
      listingPath: null,
      reason: null,
      limit: null,
    };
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
  language: AppLanguage,
  // cabangCount is how many cabang the form holds, so a refused publish numbers the cabang it names.
  {
    cabangCount = 1,
    surfaceWords = NO_SURFACE_WORDS,
  }: { cabangCount?: number; surfaceWords?: SurfaceRefusalWords } = {},
): Promise<Refusal> => {
  const words = wordsIn(REPOST_REFUSAL_WORDS, language);
  const payload = await readRefusalPayload(response);
  const { code, listingPath } = payload;
  const message =
    removedLinkMessageOf(payload, fallback, language) ??
    waitMessageOf(payload.code, response, language) ??
    refusedValueMessageOf(payload, cabangCount, surfaceWords, language) ??
    sentenceOfCode(payload, fallback, surfaceWords, language);
  const fieldErrors = toFieldErrors(payload, message, language);
  if (payload.code !== INCOMPLETE_PUBLISH_CODE) {
    return { message, fieldErrors, listingPath, code };
  }
  const sentence = words.incompleteSentence(message);
  const banner = incompleteBannerOf(sentence, payload.fields, cabangCount, language);
  return { message: banner, fieldErrors, listingPath, code };
};

/** A refusal counts the stage rows as they were sent, and a blank row is not sent. */
export const withStageErrorsAtFormRows = (
  refusal: Refusal,
  stages: readonly RepostStageValues[],
): Refusal => {
  const sentPositions = sentStagePositionsOf(stages);
  const fieldErrors: RepostFieldErrors = {};
  for (const [key, message] of Object.entries(refusal.fieldErrors)) {
    const match = STAGE_ROW_KEY.exec(key);
    const formPosition = match === null ? undefined : sentPositions[Number(match[1])];
    const rowKey = formPosition === undefined ? key : `stages.${formPosition}${match?.[2] ?? ""}`;
    fieldErrors[rowKey] = message;
  }
  return { ...refusal, fieldErrors };
};

/** Gives repost_not_draft the sentence of the action that met it, where the page has one. */
export const withDraftOnlySentence = (
  refusal: Refusal,
  action: DraftOnlyAction,
  language: AppLanguage,
): Refusal => {
  const { draftOnly } = wordsIn(REPOST_REFUSAL_WORDS, language);
  const sentence = draftOnly[action];
  if (refusal.code !== NOT_DRAFT_CODE || sentence === undefined) return refusal;
  return { ...refusal, message: sentence };
};

export const jsonRequest = (method: string, body?: unknown): RequestInit => ({
  method,
  headers: { "content-type": "application/json" },
  body: body === undefined ? undefined : JSON.stringify(body),
});
