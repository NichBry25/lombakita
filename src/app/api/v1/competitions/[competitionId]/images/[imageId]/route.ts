import { NextResponse } from "next/server";
import { APP_ROLES } from "@/lib/access/roles";
import { assertSessionMatchesExpectedUser } from "@/server/auth/access-core";
import { requireSessionRole } from "@/server/auth/session";
import {
  CompetitionError,
  toCompetitionErrorResponse,
} from "@/server/competitions/competition-core";
import { removeCompetitionImage } from "@/server/competitions/competition-image-service";
import { toRepostRouteErrorResponse } from "@/server/reposts/repost-route";

type RouteParams = { params: Promise<{ competitionId: string; imageId: string }> };

// DELETE: remove one poster of a hosted competition and close the gap in the order. Any signed-in
// account may call it and the service refuses everyone who may not edit the competition. The Rule 16
// session match applies.
export async function DELETE(request: Request, { params }: RouteParams): Promise<Response> {
  try {
    const session = await requireSessionRole(APP_ROLES);
    assertSessionMatchesExpectedUser(request, session);
    const { competitionId, imageId } = await params;
    await removeCompetitionImage({ kind: "host", userId: session.user.id }, competitionId, imageId);
    return NextResponse.json({ ok: true }, { status: 200 });
  } catch (error) {
    if (error instanceof CompetitionError) return toCompetitionErrorResponse(error);
    return toRepostRouteErrorResponse(error);
  }
}
