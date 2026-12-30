import { NextResponse } from "next/server";
import {
  assertSessionMatchesExpectedUser,
  toAccessDeniedResponse,
} from "@/server/auth/access-core";
import { isUuidShaped } from "@/lib/text/uuid-shape";
import { requireSessionRole } from "@/server/auth/session";
import { TeamError, toTeamErrorResponse } from "@/server/teams/team-core";
import { cancelTeamInvitation } from "@/server/teams/team-service";

// The captain cancels an invitation by its id, which the [token] segment of the address holds. The
// recipient answers in-app, matched by session id, at
// /api/v1/me/invitations/team/[invitationId]/{accept,decline}.
type RouteContext = { params: Promise<{ teamId: string; token: string }> };

export async function DELETE(request: Request, context: RouteContext): Promise<Response> {
  try {
    const session = await requireSessionRole(["candidate"]);
    assertSessionMatchesExpectedUser(request, session);
    const { teamId, token: invitationId } = await context.params;
    if (!isUuidShaped(invitationId)) {
      throw new TeamError("team_invite_not_found", "Team invitation not found");
    }
    await cancelTeamInvitation(session.user.id, teamId, invitationId);
    return NextResponse.json({ cancelled: true });
  } catch (error) {
    if (error instanceof TeamError) return toTeamErrorResponse(error);
    return toAccessDeniedResponse(error);
  }
}
