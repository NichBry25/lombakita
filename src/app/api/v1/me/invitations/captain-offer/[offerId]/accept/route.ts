import { NextResponse } from "next/server";
import { SELF_SERVICE_ROLES } from "@/lib/access/roles";
import { requireSessionRole } from "@/server/auth/session";
import {
  assertSessionMatchesExpectedUser,
  toAccessDeniedResponse,
} from "@/server/auth/access-core";
import { TeamError, toTeamErrorResponse } from "@/server/teams/team-core";
import { toCaptainOfferError } from "@/server/teams/team-captain-offer-core";
import { acceptCaptainOffer } from "@/server/teams/team-captain-offer-service";

// The offered member takes the captain role from their inbox. Addressed by offer id and accepted
// only by the member the offer names. Acts on the caller's OWN data → Rule 16.
export async function POST(
  request: Request,
  context: { params: Promise<{ offerId: string }> },
): Promise<Response> {
  try {
    const session = await requireSessionRole(SELF_SERVICE_ROLES);
    assertSessionMatchesExpectedUser(request, session);

    const { offerId } = await context.params;
    const result = await acceptCaptainOffer(offerId, session.user.id);
    if (!result.ok) return toTeamErrorResponse(toCaptainOfferError(result.code));

    return NextResponse.json({ status: result.status, teamId: result.teamId });
  } catch (error) {
    if (error instanceof TeamError) return toTeamErrorResponse(error);
    return toAccessDeniedResponse(error);
  }
}
