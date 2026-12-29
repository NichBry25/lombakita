import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/instagram-worker/instagram-cabang-description");

import { MAX_REPOST_CABANG_DESCRIPTION_LENGTH } from "@/lib/reposts/repost-limits";
import { isBody } from "@/server/reposts/repost-body-readers";

const SENTENCE_END_PATTERN = /[.!?](?=\s|$)/g;
const LAST_WHITESPACE_PATTERN = /\s\S*$/;

// The length of the text up to its last sentence end inside the limit, or null with none.
const lastSentenceEndWithinLimit = (text: string, limit: number): number | null => {
  const ends = Array.from(text.matchAll(SENTENCE_END_PATTERN), (match) => match.index + 1);
  const endsWithinLimit = ends.filter((end) => end <= limit);
  return endsWithinLimit.at(-1) ?? null;
};

/** The text cut to the limit: at a sentence end, else at whitespace, else at the limit. */
export const cutAtSentenceEnd = (text: string, limit: number): string => {
  if (text.length <= limit) return text;
  const sentenceEnd = lastSentenceEndWithinLimit(text, limit);
  if (sentenceEnd !== null) return text.slice(0, sentenceEnd);
  const head = text.slice(0, limit);
  const lastWhitespace = head.search(LAST_WHITESPACE_PATTERN);
  if (lastWhitespace === -1) return head;
  return head.slice(0, lastWhitespace).trimEnd();
};

export const cutDescription = (text: string): string =>
  cutAtSentenceEnd(text, MAX_REPOST_CABANG_DESCRIPTION_LENGTH);

const withDescriptionCut = (cabang: unknown): unknown => {
  if (!isBody(cabang) || typeof cabang.description !== "string") return cabang;
  const description = cabang.description.trim();
  if (description.length <= MAX_REPOST_CABANG_DESCRIPTION_LENGTH) return cabang;
  const kept = cutDescription(description);
  const rest = description.slice(kept.length).trim();
  return { ...cabang, description: kept, description_rest: rest };
};

/**
 * A copy of the model's answer whose cabang descriptions fit the limit, because the reading drops
 * a longer description whole. The part cut off stands in the same cabang as description_rest. The
 * given answer is not changed.
 */
export const withCabangDescriptionsCut = (answer: unknown): unknown => {
  if (!isBody(answer) || !Array.isArray(answer.cabang)) return answer;
  return { ...answer, cabang: answer.cabang.map(withDescriptionCut) };
};
