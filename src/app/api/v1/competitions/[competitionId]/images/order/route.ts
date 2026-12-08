import { NextResponse } from "next/server";
import { APP_ROLES } from "@/lib/access/roles";
import { assertSessionMatchesExpectedUser } from "@/server/auth/access-core";
import { requireSessionRole } from "@/server/auth/session";
import {
  CompetitionError,
  toCompetitionErrorResponse,
} from "@/server/competitions/competition-core";
import { reorderCompetitionImages } from "@/server/competitions/competition-image-service";
import { readRepostRequestBody, toRepostRouteErrorResponse } from "@/server/reposts/repost-route";

type RouteParams = { params: Promise<{ competitionId: string }> };

// PUT: store the full order of the posters of a hosted competition. Any signed-in account may call
// it and the service refuses everyone who may not edit the competition. Body: { imageIds } naming
// every poster once. The Rule 16 session match applies.
export async function PUT(request: Request, { params }: RouteParams): Promise<Response> {
  try {
    const session = await requireSessionRole(APP_ROLES);
    assertSessionMatchesExpectedUser(request, session);
    const { competitionId } = await params;
    const body = (await readRepostRequestBody(request)) as { imageIds?: unknown } | null;
    const images = await reorderCompetitionImages(
      { kind: "host", userId: session.user.id },
      competitionId,
      body?.imageIds,
    );
    return NextResponse.json({ images }, { status: 200 });
  } catch (error) {
    if (error instanceof CompetitionError) return toCompetitionErrorResponse(error);
    return toRepostRouteErrorResponse(error);
  }
}
