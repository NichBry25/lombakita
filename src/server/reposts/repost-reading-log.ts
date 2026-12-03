import { logger } from "@/lib/logger";
import { RepostError } from "@/server/reposts/repost-error";

const INPUT_DOLLARS_PER_MILLION_TOKENS = 0.1;
const OUTPUT_DOLLARS_PER_MILLION_TOKENS = 0.5;
const TOKENS_PER_MILLION = 1_000_000;

export type ReadingUsage = { inputTokens: number | null; outputTokens: number | null };

export const costOfReading = ({ inputTokens, outputTokens }: ReadingUsage): number | null => {
  if (inputTokens === null || outputTokens === null) return null;
  const inputCost = (inputTokens * INPUT_DOLLARS_PER_MILLION_TOKENS) / TOKENS_PER_MILLION;
  const outputCost = (outputTokens * OUTPUT_DOLLARS_PER_MILLION_TOKENS) / TOKENS_PER_MILLION;
  return inputCost + outputCost;
};

/** "ok" for a reading that answered, the refusal's code for one that did not. */
export const outcomeOfReading = (error: unknown): string =>
  error instanceof RepostError ? error.code : "error";

export type ReadingLogEntry = {
  competitionId: string;
  userId: string;
  usage: ReadingUsage;
  startedAt: number;
  outcome: string;
};

/**
 * The one line a reading leaves. It names the repost, the account, the tokens, the cost, the time
 * and the outcome, and nothing the post or the document said and nothing the model answered.
 */
export const logReading = (entry: ReadingLogEntry): void => {
  logger.info("repost.reading", {
    competitionId: entry.competitionId,
    userId: entry.userId,
    inputTokens: entry.usage.inputTokens,
    outputTokens: entry.usage.outputTokens,
    costDollars: costOfReading(entry.usage),
    durationMs: Date.now() - entry.startedAt,
    outcome: entry.outcome,
  });
};
