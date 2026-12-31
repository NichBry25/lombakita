import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/reposts/repost-reading-model");

import Anthropic from "@anthropic-ai/sdk";
import { serverEnv } from "@/config/env.server";
import { RepostError } from "@/server/reposts/repost-error";
import {
  ReadingServiceFailure,
  readingCutShortError,
  readingFailedError,
  readingRefusedError,
  readingTimeoutError,
  readingUnavailableError,
} from "@/server/reposts/repost-reading-error";

export const READING_REQUEST_TIMEOUT_MS = 60_000;
// No page waits for the worker, whose longest answers come close to a form's time.
export const WORKER_READING_REQUEST_TIMEOUT_MS = 120_000;

export const isRepostReadingConfigured = (): boolean => serverEnv.anthropicApiKey !== undefined;

// A request that outlives its timeout fails and is not retried: a retry would send the caption and
// the images a second time and bill them again.
export const buildAnthropicClient = (
  apiKey: string,
  timeoutMs: number = READING_REQUEST_TIMEOUT_MS,
): Anthropic => new Anthropic({ apiKey, timeout: timeoutMs, maxRetries: 0 });

/** The only call that sends a post to the outside service. */
export const sendReadingRequest = (
  params: Anthropic.MessageCreateParamsNonStreaming,
  timeoutMs: number = READING_REQUEST_TIMEOUT_MS,
): Promise<Anthropic.Message> => {
  const apiKey = serverEnv.anthropicApiKey;
  if (apiKey === undefined) throw readingUnavailableError();
  return buildAnthropicClient(apiKey, timeoutMs).messages.create(params);
};

/** The refusal a failed request answers with. The SDK's own message is not passed on, only its status and error type. */
export const toReadingFailure = (error: unknown): RepostError => {
  if (error instanceof RepostError) return error;
  if (error instanceof Anthropic.APIConnectionTimeoutError) return readingTimeoutError();
  if (error instanceof Anthropic.APIError)
    return new ReadingServiceFailure(error.status, error.type);
  return readingFailedError();
};

/**
 * The JSON the model answered with. The stop reason is read before the content, so a refusal or an
 * answer cut off at the token limit never reaches the proposal.
 */
export const readAnswerJson = (message: Anthropic.Message): unknown => {
  if (message.stop_reason === "refusal") throw readingRefusedError();
  if (message.stop_reason === "max_tokens") throw readingCutShortError();
  if (message.stop_reason !== "end_turn") throw readingFailedError();

  const textBlock = message.content.find((block) => block.type === "text");
  if (textBlock === undefined || textBlock.type !== "text") throw readingFailedError();
  try {
    return JSON.parse(textBlock.text);
  } catch {
    throw readingFailedError();
  }
};
