import { NextResponse } from "next/server";
import { APP_ROLES } from "@/lib/access/roles";
import { assertSessionMatchesExpectedUser } from "@/server/auth/access-core";
import { requireSessionRole } from "@/server/auth/session";
import { attachCompetitionImage } from "@/server/competitions/competition-image-service";
import {
  assertRepostIdShaped,
  readRepostRequestBody,
  toRepostRouteErrorResponse,
} from "@/server/reposts/repost-route";

type RouteParams = { params: Promise<{ competitionId: string }> };

// POST: attach an uploaded object as the last image. Any signed-in account may call it and the
// service refuses everyone who may not edit the repost. Body: { fileKey }. The Rule 16 session
// match applies.
export async function POST(request: Request, { params }: RouteParams): Promise<Response> {
  try {
    const session = await requireSessionRole(APP_ROLES);
    assertSessionMatchesExpectedUser(request, session);
    const { competitionId } = await params;
    assertRepostIdShaped(competitionId);
    const body = (await readRepostRequestBody(request)) as { fileKey?: unknown } | null;
    const editor = { userId: session.user.id, role: session.user.role };
    const image = await attachCompetitionImage(
      { kind: "poster", editor },
      competitionId,
      body?.fileKey,
    );
    return NextResponse.json({ image }, { status: 201 });
  } catch (error) {
    return toRepostRouteErrorResponse(error);
  }
}
