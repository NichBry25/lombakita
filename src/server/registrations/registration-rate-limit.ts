import type { NextResponse } from "next/server";
import { assertAccountBudgetAllows } from "@/server/redis/account-rate-limit";
import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/registrations/registration-rate-limit");

// One budget per account for the registration of a person and of a team. It opens when Redis is
// unset or down, so it bounds a sweep and enforces no quota.
export const REGISTRATION_RATE_LIMIT = {
  limit: 30,
  windowSeconds: 10 * 60,
  keyPrefix: "rl:registration:",
} as const;

export const assertRegistrationRequestAllowed = (userId: string): Promise<NextResponse | null> =>
  assertAccountBudgetAllows(REGISTRATION_RATE_LIMIT, userId);
