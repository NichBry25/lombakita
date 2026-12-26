import { NextResponse } from "next/server";
import { RATE_LIMITED_MESSAGE } from "@/lib/errors/error-copy";
import { checkFixedWindowLimit } from "@/server/redis/rate-limit";
import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/registrations/registration-rate-limit");

// One budget per account for the registration of a person and of a team. It opens when Redis is
// unset or down, so it bounds a sweep and enforces no quota.
export const REGISTRATION_RATE_LIMIT = {
  limit: 30,
  windowSeconds: 10 * 60,
  keyPrefix: "rl:registration:",
} as const;

const rateLimitedResponse = (retryAfterSeconds: number): NextResponse =>
  NextResponse.json(
    { error: { code: "rate_limited", message: RATE_LIMITED_MESSAGE } },
    { status: 429, headers: { "Retry-After": String(retryAfterSeconds) } },
  );

/**
 * Refuses the request when `userId` has spent `budget` in this window. Returns the refusal to send,
 * or null when the request is allowed.
 */
export const assertAccountBudgetAllows = async (
  budget: { limit: number; windowSeconds: number; keyPrefix: string },
  userId: string,
): Promise<NextResponse | null> => {
  const result = await checkFixedWindowLimit({
    key: `${budget.keyPrefix}${userId}`,
    limit: budget.limit,
    windowSeconds: budget.windowSeconds,
  });
  if (result.allowed) return null;
  return rateLimitedResponse(result.retryAfterSeconds);
};

export const assertRegistrationRequestAllowed = (userId: string): Promise<NextResponse | null> =>
  assertAccountBudgetAllows(REGISTRATION_RATE_LIMIT, userId);
