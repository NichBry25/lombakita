import {
  REPOST_READING_ACCOUNT_DAY_LIMIT,
  REPOST_READING_ACCOUNT_HOUR_LIMIT,
  REPOST_READING_PLATFORM_DAY_LIMIT,
} from "@/server/auth/rate-limit-constants";
import { checkFixedWindowLimitFailClosed, type FixedWindowParams } from "@/server/redis/rate-limit";
import {
  readingRateLimitedError,
  readingUnavailableError,
} from "@/server/reposts/repost-reading-error";

const assertWithinWindow = async (window: FixedWindowParams): Promise<void> => {
  const verdict = await checkFixedWindowLimitFailClosed(window);
  if (verdict.decision === "allowed") return;
  if (verdict.decision === "throttled") throw readingRateLimitedError(verdict.retryAfterSeconds);
  throw readingUnavailableError();
};

/**
 * Counts one reading against the account's hour, the account's day and the platform's day, and
 * refuses when any of them is spent. It runs before the model request: a count made after it
 * would let every request through that is already paid for.
 */
export const assertReadingWithinBounds = async (userId: string): Promise<void> => {
  await assertWithinWindow({
    key: `${REPOST_READING_ACCOUNT_HOUR_LIMIT.keyPrefix}${userId}`,
    limit: REPOST_READING_ACCOUNT_HOUR_LIMIT.limit,
    windowSeconds: REPOST_READING_ACCOUNT_HOUR_LIMIT.windowSeconds,
  });
  await assertWithinWindow({
    key: `${REPOST_READING_ACCOUNT_DAY_LIMIT.keyPrefix}${userId}`,
    limit: REPOST_READING_ACCOUNT_DAY_LIMIT.limit,
    windowSeconds: REPOST_READING_ACCOUNT_DAY_LIMIT.windowSeconds,
  });
  await assertWithinWindow({
    key: REPOST_READING_PLATFORM_DAY_LIMIT.key,
    limit: REPOST_READING_PLATFORM_DAY_LIMIT.limit,
    windowSeconds: REPOST_READING_PLATFORM_DAY_LIMIT.windowSeconds,
  });
};
