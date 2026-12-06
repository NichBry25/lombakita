import { NextResponse } from "next/server";
import { APP_ROLES } from "@/lib/access/roles";
import { assertSessionMatchesExpectedUser } from "@/server/auth/access-core";
import { requireSessionRole } from "@/server/auth/session";
import {
  CompetitionError,
  toCompetitionErrorResponse,
} from "@/server/competitions/competition-core";
import { createCompetitionImageUploadGrant } from "@/server/competitions/competition-image-service";
import { readRepostRequestBody, toRepostRouteErrorResponse } from "@/server/reposts/repost-route";
import { assertUploadUrlAllowed } from "@/server/storage/upload-rate-limit";

type RouteParams = { params: Promise<{ competitionId: string }> };

// POST: presign a direct-to-storage PUT for one poster of a hosted competition. Any signed-in
// account may call it and the service refuses everyone who may not edit the competition. Body:
// { mimeType, sizeBytes }. Writes nothing: the poster reaches the competition when it is attached.
// The Rule 16 session match applies.
export async function POST(request: Request, { params }: RouteParams): Promise<Response> {
  try {
    const session = await requireSessionRole(APP_ROLES);
    assertSessionMatchesExpectedUser(request, session);
    const { competitionId } = await params;
    const limited = await assertUploadUrlAllowed(session.user.id);
    if (limited) return limited;

    const body = (await readRepostRequestBody(request)) as {
      mimeType?: unknown;
      sizeBytes?: unknown;
    } | null;
    const grant = await createCompetitionImageUploadGrant(
      { kind: "host", userId: session.user.id },
      competitionId,
      { contentType: body?.mimeType, sizeBytes: body?.sizeBytes },
    );
    return NextResponse.json(grant, { status: 201 });
  } catch (error) {
    if (error instanceof CompetitionError) return toCompetitionErrorResponse(error);
    return toRepostRouteErrorResponse(error);
  }
}
