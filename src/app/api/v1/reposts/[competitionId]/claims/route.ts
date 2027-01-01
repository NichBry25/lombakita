import { NextResponse } from "next/server";
import { APP_ROLES } from "@/lib/access/roles";
import { assertSessionMatchesExpectedUser } from "@/server/auth/access-core";
import { requireSessionRole } from "@/server/auth/session";
import { fileRepostClaim } from "@/server/reposts/repost-claim-service";
import {
  assertRepostIdShaped,
  readRepostRequestBody,
  toRepostRouteErrorResponse,
} from "@/server/reposts/repost-route";

type RouteParams = { params: Promise<{ competitionId: string }> };

// POST: file a claim of a repost as its organiser. Any signed-in account may call it and the service
// refuses an account that may not claim. Body: { method, claimAction, targetInstitutionId }, and the
// target is read for a move only. Answers the claim id and what became of it: pending or disputed.
// Staff check every claim. The Rule 16 session match applies.
export async function POST(request: Request, { params }: RouteParams): Promise<Response> {
  try {
    const session = await requireSessionRole(APP_ROLES);
    assertSessionMatchesExpectedUser(request, session);
    const { competitionId } = await params;
    assertRepostIdShaped(competitionId);
    const body = (await readRepostRequestBody(request)) as {
      method?: unknown;
      claimAction?: unknown;
      targetInstitutionId?: unknown;
    } | null;
    const filed = await fileRepostClaim({ userId: session.user.id }, competitionId, {
      method: body?.method,
      claimAction: body?.claimAction,
      targetInstitutionId: body?.targetInstitutionId,
    });
    return NextResponse.json(filed, { status: 201 });
  } catch (error) {
    return toRepostRouteErrorResponse(error);
  }
}
