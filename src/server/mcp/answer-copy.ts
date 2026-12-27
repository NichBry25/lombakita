import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/mcp/answer-copy");

import { createHash } from "node:crypto";
import type { z } from "zod";
import { serverEnv } from "@/config/env.server";
import { logger } from "@/lib/logger";
import { describeFailureWithoutAddress } from "@/server/observability/describe-failure-without-address";
import { runRedisCommand } from "@/server/redis/rate-limit";

// A short-lived copy of an answer, so a repeated search does not read the database again. The size
// bound keeps the whole store small however many different inputs arrive.
const ANSWER_COPY_KEY_PREFIX = "mcp:answer:";
const ANSWER_COPY_SECONDS = 60;
const ANSWER_COPY_MAX_BYTES = 32768;

const READ_FAILED_EVENT = "mcp.answer_copy.read_failed";
const STORE_FAILED_EVENT = "mcp.answer_copy.store_failed";

const toSortedKeys = (_key: string, value: unknown): unknown => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return value;
  const entries = Object.entries(value).sort(([first], [second]) => first.localeCompare(second));
  return Object.fromEntries(entries);
};

export const answerCopyKey = (toolName: string, input: unknown): string => {
  const inputText = JSON.stringify(input, toSortedKeys);
  const inputHash = createHash("sha256").update(inputText).digest("hex");
  return `${ANSWER_COPY_KEY_PREFIX}${toolName}:${inputHash}`;
};

/** Null when no copy is there, when it no longer fits the output shape or when Redis fails. */
export const readAnswerCopy = async (
  key: string,
  outputSchema: z.ZodType,
): Promise<Record<string, unknown> | null> => {
  if (!serverEnv.redisUrl) {
    logger.warn(READ_FAILED_EVENT, { detail: "REDIS_URL not configured" });
    return null;
  }

  try {
    const text = await runRedisCommand((redis) => redis.get(key));
    if (text === null) return null;
    const answer: unknown = JSON.parse(text);
    const checked = outputSchema.safeParse(answer);
    return checked.success ? (answer as Record<string, unknown>) : null;
  } catch (error) {
    logger.warn(READ_FAILED_EVENT, { detail: describeFailureWithoutAddress(error) });
    return null;
  }
};

export const storeAnswerCopy = async (key: string, text: string): Promise<void> => {
  if (Buffer.byteLength(text, "utf8") > ANSWER_COPY_MAX_BYTES) return;

  if (!serverEnv.redisUrl) {
    logger.warn(STORE_FAILED_EVENT, { detail: "REDIS_URL not configured" });
    return;
  }

  try {
    await runRedisCommand((redis) => redis.set(key, text, "EX", ANSWER_COPY_SECONDS));
  } catch (error) {
    logger.warn(STORE_FAILED_EVENT, { detail: describeFailureWithoutAddress(error) });
  }
};
