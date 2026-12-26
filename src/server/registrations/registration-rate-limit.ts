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

const registrationRateLimitedResponse = (retryAfterSeconds: number): NextResponse =>
  NextResponse.json(
    { error: { code: "rate_limited", message: RATE_LIMITED_MESSAGE } },
    { status: 429, headers: { "Retry-After": String(retryAfterSeconds) } },
  );

/**
 * Refuses the request when `userId` has spent the registration budget of this window. Returns the
 * refusal to send, or null when the request is allowed.
 */
export const assertRegistrationRequestAllowed = async (
  userId: string,
): Promise<NextResponse | null> => {
  const result = await checkFixedWindowLimit({
    key: `${REGISTRATION_RATE_LIMIT.keyPrefix}${userId}`,
    limit: REGISTRATION_RATE_LIMIT.limit,
    windowSeconds: REGISTRATION_RATE_LIMIT.windowSeconds,
  });
  if (result.allowed) return null;
  return registrationRateLimitedResponse(result.retryAfterSeconds);
};
