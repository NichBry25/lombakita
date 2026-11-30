import { NextResponse } from "next/server";
import {
  assertSessionMatchesExpectedUser,
  toAccessDeniedResponse,
} from "@/server/auth/access-core";
import { requireSessionRole } from "@/server/auth/session";
import { TeamError, toTeamErrorResponse } from "@/server/teams/team-core";
import { toCaptainOfferError } from "@/server/teams/team-captain-offer-core";
import { offerCaptainRole } from "@/server/teams/team-captain-offer-service";

type RouteContext = { params: Promise<{ teamId: string }> };

const parseToUserId = async (request: Request): Promise<string> => {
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

  const toUserId =
    typeof payload === "object" && payload !== null
      ? (payload as { toUserId?: unknown }).toUserId
      : undefined;
  if (typeof toUserId !== "string" || toUserId.length === 0) {
    throw new TeamError("team_invalid_payload", "toUserId is required");
  }
  return toUserId;
};

// The captain offers the role to an active member. Acts on the captain's own team → Rule 16.
export async function POST(request: Request, context: RouteContext): Promise<Response> {
  try {
    const session = await requireSessionRole(["candidate"]);
    assertSessionMatchesExpectedUser(request, session);
    const { teamId } = await context.params;
    const toUserId = await parseToUserId(request);

    const result = await offerCaptainRole(session.user.id, teamId, toUserId);
    if (!result.ok) return toTeamErrorResponse(toCaptainOfferError(result.code));

    return NextResponse.json({ offerId: result.offerId }, { status: 201 });
  } catch (error) {
    if (error instanceof TeamError) return toTeamErrorResponse(error);
    return toAccessDeniedResponse(error);
  }
}
