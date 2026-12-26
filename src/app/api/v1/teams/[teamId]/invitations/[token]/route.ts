import { NextResponse } from "next/server";
import {
  assertSessionMatchesExpectedUser,
  toAccessDeniedResponse,
} from "@/server/auth/access-core";
import { isUuidShaped } from "@/lib/text/uuid-shape";
import { requireSessionRole } from "@/server/auth/session";
import { TeamError, toTeamErrorResponse } from "@/server/teams/team-core";
import { cancelTeamInvitation, cancelTeamInvitationByToken } from "@/server/teams/team-service";

// The captain cancels an invitation by its id. For one release the address takes the token hash too.
// The recipient answers in-app, matched by session id, at
// /api/v1/me/invitations/team/[invitationId]/{accept,decline}.
const TOKEN_HASH_PATTERN = /^[0-9a-f]{64}$/i;

const cancelReferencedInvitation = async (
  userId: string,
  teamId: string,
  reference: string,
): Promise<void> => {
  if (TOKEN_HASH_PATTERN.test(reference)) {
    return cancelTeamInvitationByToken(userId, teamId, reference);
  }
  if (isUuidShaped(reference)) return cancelTeamInvitation(userId, teamId, reference);
  throw new TeamError("team_invite_not_found", "Team invitation not found");
};

type RouteContext = { params: Promise<{ teamId: string; token: string }> };

export async function DELETE(request: Request, context: RouteContext): Promise<Response> {
  try {
    const session = await requireSessionRole(["candidate"]);
    assertSessionMatchesExpectedUser(request, session);
    const { teamId, token } = await context.params;
    await cancelReferencedInvitation(session.user.id, teamId, token);
    return NextResponse.json({ cancelled: true });
  } catch (error) {
    if (error instanceof TeamError) return toTeamErrorResponse(error);
    return toAccessDeniedResponse(error);
  }
}
