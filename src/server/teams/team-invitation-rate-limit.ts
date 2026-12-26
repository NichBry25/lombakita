import type { NextResponse } from "next/server";
import { assertAccountBudgetAllows } from "@/server/registrations/registration-rate-limit";
import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/teams/team-invitation-rate-limit");

// One budget per captain's account for the invitations it sends. It opens when Redis is unset or
// down, so it bounds a sweep and enforces no quota.
export const TEAM_INVITATION_RATE_LIMIT = {
  limit: 30,
  windowSeconds: 10 * 60,
  keyPrefix: "rl:team-invitation:",
} as const;

export const assertTeamInvitationRequestAllowed = (userId: string): Promise<NextResponse | null> =>
  assertAccountBudgetAllows(TEAM_INVITATION_RATE_LIMIT, userId);
