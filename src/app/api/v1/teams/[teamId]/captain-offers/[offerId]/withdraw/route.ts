import { NextResponse } from "next/server";
import {
  assertSessionMatchesExpectedUser,
  toAccessDeniedResponse,
} from "@/server/auth/access-core";
import { requireSessionRole } from "@/server/auth/session";
import { TeamError, toTeamErrorResponse } from "@/server/teams/team-core";
import { toCaptainOfferError } from "@/server/teams/team-captain-offer-core";
import { withdrawCaptainOffer } from "@/server/teams/team-captain-offer-service";

type RouteContext = { params: Promise<{ teamId: string; offerId: string }> };

// The captain takes an open offer back. Acts on the captain's own team → Rule 16.
export async function POST(request: Request, context: RouteContext): Promise<Response> {
  try {
    const session = await requireSessionRole(["candidate"]);
    assertSessionMatchesExpectedUser(request, session);
    const { teamId, offerId } = await context.params;

    const result = await withdrawCaptainOffer(session.user.id, teamId, offerId);
    if (!result.ok) return toTeamErrorResponse(toCaptainOfferError(result.code));

    return NextResponse.json({ status: result.status });
  } catch (error) {
    if (error instanceof TeamError) return toTeamErrorResponse(error);
    return toAccessDeniedResponse(error);
  }
}
