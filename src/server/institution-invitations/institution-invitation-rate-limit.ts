import type { NextResponse } from "next/server";
import { assertAccountBudgetAllows } from "@/server/redis/account-rate-limit";
import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/institution-invitations/institution-invitation-rate-limit");

// One budget per account for the institution invitations it sends. It opens when Redis is unset or
// down, so it bounds a sweep and enforces no quota.
export const INSTITUTION_INVITATION_RATE_LIMIT = {
  limit: 30,
  windowSeconds: 10 * 60,
  keyPrefix: "rl:institution-invitation:",
} as const;

export const assertInstitutionInvitationRequestAllowed = (
  userId: string,
): Promise<NextResponse | null> =>
  assertAccountBudgetAllows(INSTITUTION_INVITATION_RATE_LIMIT, userId);
