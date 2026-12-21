import { logger } from "@/lib/logger";
import { RepostError } from "@/server/reposts/repost-error";
import { ReadingServiceFailure } from "@/server/reposts/repost-reading-error";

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

/** The outside service's HTTP status and error type, when it answered with an error that carries them. */
export const serviceFailureOf = (error: unknown): ServiceFailure => {
  if (!(error instanceof ReadingServiceFailure)) return {};
  return {
    ...(error.serviceStatus === undefined ? {} : { serviceStatus: error.serviceStatus }),
    ...(error.serviceErrorType === null ? {} : { serviceErrorType: error.serviceErrorType }),
  };
};

export type ServiceFailure = { serviceStatus?: number; serviceErrorType?: string };

// What a reading has done so far that its log line reports, set as the reading goes.
export type ReadingProgress = { websiteRead: boolean };

export type ReadingLogEntry = ServiceFailure & {
  competitionId: string;
  userId: string;
  usage: ReadingUsage;
  websiteRead: boolean;
  startedAt: number;
  outcome: string;
};

/**
 * The one line a reading leaves. It names the repost, the account, the tokens, the cost, the time,
 * whether a website page was read and the outcome, plus the outside service's status and error type
 * when it failed. It carries nothing the post, the document or the page said, no address, nothing
 * the model answered and no message of the service.
 */
export const logReading = (entry: ReadingLogEntry): void => {
  logger.info("repost.reading", {
    ...(entry.serviceStatus === undefined ? {} : { serviceStatus: entry.serviceStatus }),
    ...(entry.serviceErrorType === undefined ? {} : { serviceErrorType: entry.serviceErrorType }),
    competitionId: entry.competitionId,
    userId: entry.userId,
    inputTokens: entry.usage.inputTokens,
    outputTokens: entry.usage.outputTokens,
    costDollars: costOfReading(entry.usage),
    websiteRead: entry.websiteRead,
    durationMs: Date.now() - entry.startedAt,
    outcome: entry.outcome,
  });
};

export type WorkerReadingLogEntry = ServiceFailure & {
  postId: string;
  account: string;
  usage: ReadingUsage;
  posterSent: boolean;
  startedAt: number;
  outcome: string;
};

/**
 * The one line a worker reading leaves, keyed by the Instagram post id. Like logReading it carries
 * nothing the post said, no address, nothing the model answered and no message of the service.
 */
export const logWorkerReading = (entry: WorkerReadingLogEntry): void => {
  logger.info("instagram.worker.reading", {
    ...(entry.serviceStatus === undefined ? {} : { serviceStatus: entry.serviceStatus }),
    ...(entry.serviceErrorType === undefined ? {} : { serviceErrorType: entry.serviceErrorType }),
    postId: entry.postId,
    account: entry.account,
    inputTokens: entry.usage.inputTokens,
    outputTokens: entry.usage.outputTokens,
    costDollars: costOfReading(entry.usage),
    posterSent: entry.posterSent,
    durationMs: Date.now() - entry.startedAt,
    outcome: entry.outcome,
  });
};
