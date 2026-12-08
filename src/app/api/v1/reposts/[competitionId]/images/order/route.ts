import { NextResponse } from "next/server";
import { APP_ROLES } from "@/lib/access/roles";
import { assertSessionMatchesExpectedUser } from "@/server/auth/access-core";
import { requireSessionRole } from "@/server/auth/session";
import { reorderCompetitionImages } from "@/server/competitions/competition-image-service";
import {
  assertRepostIdShaped,
  readRepostRequestBody,
  toRepostRouteErrorResponse,
} from "@/server/reposts/repost-route";

type RouteParams = { params: Promise<{ competitionId: string }> };

// PUT: store the full order of the images. Any signed-in account may call it and the service refuses
// everyone who may not edit the repost. Body: { imageIds } naming every image once. The Rule 16
// session match applies.
export async function PUT(request: Request, { params }: RouteParams): Promise<Response> {
  try {
    const session = await requireSessionRole(APP_ROLES);
    assertSessionMatchesExpectedUser(request, session);
    const { competitionId } = await params;
    assertRepostIdShaped(competitionId);
    const body = (await readRepostRequestBody(request)) as { imageIds?: unknown } | null;
    const editor = { userId: session.user.id, role: session.user.role };
    const images = await reorderCompetitionImages(
      { kind: "poster", editor },
      competitionId,
      body?.imageIds,
    );
    return NextResponse.json({ images }, { status: 200 });
  } catch (error) {
    return toRepostRouteErrorResponse(error);
  }
}
