import { NextResponse } from "next/server";
import { APP_ROLES } from "@/lib/access/roles";
import { assertSessionMatchesExpectedUser } from "@/server/auth/access-core";
import { requireSessionRole } from "@/server/auth/session";
import {
  CompetitionError,
  toCompetitionErrorResponse,
} from "@/server/competitions/competition-core";
import { attachCompetitionImage } from "@/server/competitions/competition-image-service";
import { readRepostRequestBody, toRepostRouteErrorResponse } from "@/server/reposts/repost-route";

type RouteParams = { params: Promise<{ competitionId: string }> };

// POST: attach an uploaded object as the last poster of a hosted competition. Any signed-in account
// may call it and the service refuses everyone who may not edit the competition. Body: { fileKey }.
// The Rule 16 session match applies.
export async function POST(request: Request, { params }: RouteParams): Promise<Response> {
  try {
    const session = await requireSessionRole(APP_ROLES);
    assertSessionMatchesExpectedUser(request, session);
    const { competitionId } = await params;
    const body = (await readRepostRequestBody(request)) as { fileKey?: unknown } | null;
    const image = await attachCompetitionImage(
      { kind: "host", userId: session.user.id },
      competitionId,
      body?.fileKey,
    );
    return NextResponse.json({ image }, { status: 201 });
  } catch (error) {
    if (error instanceof CompetitionError) return toCompetitionErrorResponse(error);
    return toRepostRouteErrorResponse(error);
  }
}
