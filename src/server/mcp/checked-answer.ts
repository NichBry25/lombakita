import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/mcp/checked-answer");

import type { z } from "zod";

export type SentAnswer = { answer: Record<string, unknown>; text: string };

/** The answer as the caller gets it, where a date is already text. */
export const toSentAnswer = (answer: unknown): SentAnswer => {
  const text = JSON.stringify(answer);
  return { answer: JSON.parse(text) as Record<string, unknown>, text };
};

/** Throws a ZodError when what the caller would get does not fit outputSchema. */
export const toCheckedAnswer = (outputSchema: z.ZodType, answer: unknown): SentAnswer => {
  const sent = toSentAnswer(answer);
  outputSchema.parse(sent.answer);
  return sent;
};
