import { NextResponse } from "next/server";
import { APP_ROLES } from "@/lib/access/roles";
import { assertSessionMatchesExpectedUser } from "@/server/auth/access-core";
import { requireSessionRole } from "@/server/auth/session";
import { assertClaimIdShaped, attachClaimDocument } from "@/server/reposts/repost-claim-service";
import {
  assertRepostIdShaped,
  readRepostRequestBody,
  toRepostRouteErrorResponse,
} from "@/server/reposts/repost-route";

type RouteParams = { params: Promise<{ competitionId: string; claimId: string }> };

// POST: attach an uploaded object to the caller's own open claim. Body: { fileKey }. The Rule 16
// session match applies.
export async function POST(request: Request, { params }: RouteParams): Promise<Response> {
  try {
    const session = await requireSessionRole(APP_ROLES);
    assertSessionMatchesExpectedUser(request, session);
    const { competitionId, claimId } = await params;
    assertRepostIdShaped(competitionId);
    assertClaimIdShaped(claimId);
    const body = (await readRepostRequestBody(request)) as { fileKey?: unknown } | null;
    const attached = await attachClaimDocument(
      { userId: session.user.id },
      competitionId,
      claimId,
      body?.fileKey,
    );
    return NextResponse.json(attached, { status: 201 });
  } catch (error) {
    return toRepostRouteErrorResponse(error);
  }
}
