import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/mcp/answer-copy");

import { createHash } from "node:crypto";
import type { z } from "zod";
import { serverEnv } from "@/config/env.server";
import { resolveSiteOrigin } from "@/config/site-url";
import { logger } from "@/lib/logger";
import { MCP_ANSWER_COPY_LIMIT } from "@/server/auth/rate-limit-constants";
import { checkOptionalBound } from "@/server/auth/rate-limit-response";
import { describeFailureWithoutAddress } from "@/server/observability/describe-failure-without-address";
import { runRedisCommand } from "@/server/redis/rate-limit";

// A short-lived copy of an answer, so a repeated search does not read the database again. One copy
// has a bound on its size and all callers together have a bound on new copies, so the store stays
// small however many different inputs arrive.
const ANSWER_COPY_KEY_PREFIX = "mcp:answer:";
const ANSWER_COPY_SECONDS = 60;
const ANSWER_COPY_MAX_BYTES = 32768;
// The one subject every stored copy is counted under.
const ANSWER_COPY_SUBJECT = "shared";

const READ_FAILED_EVENT = "mcp.answer_copy.read_failed";
const STORE_FAILED_EVENT = "mcp.answer_copy.store_failed";

const toSortedKeys = (_key: string, value: unknown): unknown => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return value;
  const entries = Object.entries(value).sort(([first], [second]) => first.localeCompare(second));
  return Object.fromEntries(entries);
};

// The site origin is hashed with the input, because an answer holds addresses of its own site.
export const answerCopyKey = (toolName: string, input: unknown): string => {
  const hashedText = JSON.stringify([resolveSiteOrigin(), input], toSortedKeys);
  const inputHash = createHash("sha256").update(hashedText).digest("hex");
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

  const bound = await checkOptionalBound(ANSWER_COPY_SUBJECT, MCP_ANSWER_COPY_LIMIT);
  if (!bound.allowed) return;

  try {
    await runRedisCommand((redis) => redis.set(key, text, "EX", ANSWER_COPY_SECONDS));
  } catch (error) {
    logger.warn(STORE_FAILED_EVENT, { detail: describeFailureWithoutAddress(error) });
  }
};
