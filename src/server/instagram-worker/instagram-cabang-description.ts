import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/instagram-worker/instagram-cabang-description");

import { MAX_REPOST_CABANG_DESCRIPTION_LENGTH } from "@/lib/reposts/repost-limits";
import { isBody } from "@/server/reposts/repost-body-readers";

const SENTENCE_END_PATTERN = /[.!?](?=\s|$)/g;
const LAST_WHITESPACE_PATTERN = /\s\S*$/;

// The length of the text up to its last sentence end inside the limit, or null with none.
const lastSentenceEndWithinLimit = (text: string): number | null => {
  const ends = Array.from(text.matchAll(SENTENCE_END_PATTERN), (match) => match.index + 1);
  const endsWithinLimit = ends.filter((end) => end <= MAX_REPOST_CABANG_DESCRIPTION_LENGTH);
  return endsWithinLimit.at(-1) ?? null;
};

/** The text cut to the description limit: at a sentence end, else at whitespace, else at the limit. */
export const cutDescription = (text: string): string => {
  if (text.length <= MAX_REPOST_CABANG_DESCRIPTION_LENGTH) return text;
  const sentenceEnd = lastSentenceEndWithinLimit(text);
  if (sentenceEnd !== null) return text.slice(0, sentenceEnd);
  const head = text.slice(0, MAX_REPOST_CABANG_DESCRIPTION_LENGTH);
  const lastWhitespace = head.search(LAST_WHITESPACE_PATTERN);
  if (lastWhitespace === -1) return head;
  return head.slice(0, lastWhitespace).trimEnd();
};

const withDescriptionCut = (cabang: unknown): unknown => {
  if (!isBody(cabang) || typeof cabang.description !== "string") return cabang;
  const description = cabang.description.trim();
  if (description.length <= MAX_REPOST_CABANG_DESCRIPTION_LENGTH) return cabang;
  return { ...cabang, description: cutDescription(description) };
};

/**
 * A copy of the model's answer whose cabang descriptions fit the limit, because the reading drops
 * a longer description whole. The given answer is not changed.
 */
export const withCabangDescriptionsCut = (answer: unknown): unknown => {
  if (!isBody(answer) || !Array.isArray(answer.cabang)) return answer;
  return { ...answer, cabang: answer.cabang.map(withDescriptionCut) };
};
