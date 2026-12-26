import { NextResponse } from "next/server";
import {
  assertSessionMatchesExpectedUser,
  toAccessDeniedResponse,
} from "@/server/auth/access-core";
import { requireSessionRole } from "@/server/auth/session";
import {
  parseTeamInviteCreateInput,
  TeamError,
  toTeamErrorResponse,
} from "@/server/teams/team-core";
import { assertTeamInvitationRequestAllowed } from "@/server/teams/team-invitation-rate-limit";
import { inviteTeamMember } from "@/server/teams/team-service";

type RouteContext = { params: Promise<{ teamId: string }> };

const parseJsonBody = async (request: Request): Promise<unknown> => {
  const contentType = request.headers.get("content-type") ?? "";
  if (!contentType.includes("application/json")) {
    throw new TeamError("team_invalid_payload", "Request body must be JSON");
  }
  try {
    return await request.json();
  } catch {
    throw new TeamError("team_invalid_payload", "Request body must be valid JSON");
  }
};

export async function POST(request: Request, context: RouteContext): Promise<Response> {
  try {
    const session = await requireSessionRole(["candidate"]);
    assertSessionMatchesExpectedUser(request, session);
    const limited = await assertTeamInvitationRequestAllowed(session.user.id);
    if (limited) return limited;
    const { teamId } = await context.params;
    const payload = await parseJsonBody(request);
    const sent = await inviteTeamMember(session.user.id, teamId, payload);
    // The answer repeats what the captain typed, so that a username gives away no address.
    const { invitedIdentifier } = parseTeamInviteCreateInput(payload);
    const invitation = { id: sent.id, invitee: invitedIdentifier, expiresAt: sent.expiresAt };
    return NextResponse.json({ invitation }, { status: 201 });
  } catch (error) {
    if (error instanceof TeamError) return toTeamErrorResponse(error);
    return toAccessDeniedResponse(error);
  }
}
