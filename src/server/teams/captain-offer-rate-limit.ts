import type { NextResponse } from "next/server";
import { assertAccountBudgetAllows } from "@/server/redis/account-rate-limit";
import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/teams/captain-offer-rate-limit");

// One budget per captain's account for the captain offers it makes. It opens when Redis is unset or
// down, so it bounds a sweep and enforces no quota.
export const CAPTAIN_OFFER_RATE_LIMIT = {
  limit: 30,
  windowSeconds: 10 * 60,
  keyPrefix: "rl:captain-offer:",
} as const;

export const assertCaptainOfferRequestAllowed = (userId: string): Promise<NextResponse | null> =>
  assertAccountBudgetAllows(CAPTAIN_OFFER_RATE_LIMIT, userId);
