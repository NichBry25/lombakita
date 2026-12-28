import { NextResponse } from "next/server";
import {
  assertSessionMatchesExpectedUser,
  toAccessDeniedResponse,
} from "@/server/auth/access-core";
import { requireSessionRole } from "@/server/auth/session";
import { assertCaptainOfferRequestAllowed } from "@/server/teams/captain-offer-rate-limit";
import { TeamError, toTeamErrorResponse } from "@/server/teams/team-core";
import { toCaptainOfferError } from "@/server/teams/team-captain-offer-core";
import {
  offerCaptainRole,
  type CaptainOfferTarget,
} from "@/server/teams/team-captain-offer-service";

type RouteContext = { params: Promise<{ teamId: string }> };

const isFilledText = (value: unknown): value is string =>
  typeof value === "string" && value.length > 0;

// For one release the body may name the account (toUserId) in place of the membership.
const parseOfferTarget = async (request: Request): Promise<CaptainOfferTarget> => {
  const contentType = request.headers.get("content-type") ?? "";
  if (!contentType.includes("application/json")) {
    throw new TeamError("team_invalid_payload", "Request body must be JSON");
  }

  let payload: unknown;
  try {
    payload = await request.json();
  } catch {
    throw new TeamError("team_invalid_payload", "Request body must be valid JSON");
  }

  const { membershipId, toUserId } = (payload ?? {}) as {
    membershipId?: unknown;
    toUserId?: unknown;
  };
  if (membershipId !== undefined && toUserId !== undefined) {
    throw new TeamError("team_invalid_payload", "Send membershipId or toUserId, not both");
  }
  if (isFilledText(membershipId)) return { membershipId };
  if (isFilledText(toUserId)) return { userId: toUserId };
  throw new TeamError("team_invalid_payload", "membershipId is required");
};

// The captain offers the role to an active member. Acts on the captain's own team → Rule 16.
export async function POST(request: Request, context: RouteContext): Promise<Response> {
  try {
    const session = await requireSessionRole(["candidate"]);
    assertSessionMatchesExpectedUser(request, session);
    const limited = await assertCaptainOfferRequestAllowed(session.user.id);
    if (limited) return limited;
    const { teamId } = await context.params;
    const target = await parseOfferTarget(request);

    const result = await offerCaptainRole(session.user.id, teamId, target);
    if (!result.ok) return toTeamErrorResponse(toCaptainOfferError(result.code));

    return NextResponse.json({ offerId: result.offerId }, { status: 201 });
  } catch (error) {
    if (error instanceof TeamError) return toTeamErrorResponse(error);
    return toAccessDeniedResponse(error);
  }
}
