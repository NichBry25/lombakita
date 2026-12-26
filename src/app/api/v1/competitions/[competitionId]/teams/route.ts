import { NextResponse } from "next/server";
import {
  assertSessionMatchesExpectedUser,
  toAccessDeniedResponse,
} from "@/server/auth/access-core";
import { requireSessionRole } from "@/server/auth/session";
import { TeamError, toTeamErrorResponse } from "@/server/teams/team-core";
import { getDb } from "@/server/db/client";
import {
  createTeam,
  getTeamForCompetitionAndCandidate,
  resolveTeamCategoryId,
} from "@/server/teams/team-service";
import { toViewerTeam } from "@/server/teams/team-view";

type RouteContext = { params: Promise<{ competitionId: string }> };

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
    const { competitionId } = await context.params;
    const payload = await parseJsonBody(request);
    const team = await createTeam(session.user.id, competitionId, payload);
    return NextResponse.json({ team }, { status: 201 });
  } catch (error) {
    if (error instanceof TeamError) return toTeamErrorResponse(error);
    return toAccessDeniedResponse(error);
  }
}

// The calling candidate's current team in the cabang that categoryId names, or in the only cabang
// (null when there is none). A competition that holds no cabang is refused as a cabang not found.
export async function GET(request: Request, context: RouteContext): Promise<Response> {
  try {
    const session = await requireSessionRole(["candidate"]);
    const { competitionId } = await context.params;
    const url = new URL(request.url);
    const requested = url.searchParams.has("categoryId")
      ? url.searchParams.get("categoryId")
      : undefined;
    const categoryId = await resolveTeamCategoryId(getDb(), competitionId, requested);
    const result = await getTeamForCompetitionAndCandidate(
      session.user.id,
      competitionId,
      getDb(),
      categoryId,
    );
    const team = result === null ? null : toViewerTeam(result, session.user.id);
    return NextResponse.json({ team });
  } catch (error) {
    if (error instanceof TeamError) return toTeamErrorResponse(error);
    return toAccessDeniedResponse(error);
  }
}
