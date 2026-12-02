import { NextResponse } from "next/server";
import { APP_ROLES } from "@/lib/access/roles";
import { assertSessionMatchesExpectedUser } from "@/server/auth/access-core";
import { requireSessionRole } from "@/server/auth/session";
import {
  assertClaimIdShaped,
  createClaimDocumentUploadGrant,
} from "@/server/reposts/repost-claim-service";
import {
  assertRepostIdShaped,
  readRepostRequestBody,
  toRepostRouteErrorResponse,
} from "@/server/reposts/repost-route";
import { assertUploadUrlAllowed } from "@/server/storage/upload-rate-limit";

type RouteParams = { params: Promise<{ competitionId: string; claimId: string }> };

// POST: presign a direct-to-storage PUT for one document of the caller's own open claim. Body:
// { mimeType, sizeBytes }. Writes nothing: the document reaches the claim when it is attached. The
// Rule 16 session match applies.
export async function POST(request: Request, { params }: RouteParams): Promise<Response> {
  try {
    const session = await requireSessionRole(APP_ROLES);
    assertSessionMatchesExpectedUser(request, session);
    const { competitionId, claimId } = await params;
    assertRepostIdShaped(competitionId);
    assertClaimIdShaped(claimId);
    const limited = await assertUploadUrlAllowed(session.user.id);
    if (limited) return limited;

    const body = (await readRepostRequestBody(request)) as {
      mimeType?: unknown;
      sizeBytes?: unknown;
    } | null;
    const grant = await createClaimDocumentUploadGrant(
      { userId: session.user.id },
      competitionId,
      claimId,
      { contentType: body?.mimeType, sizeBytes: body?.sizeBytes },
    );
    return NextResponse.json(grant, { status: 201 });
  } catch (error) {
    return toRepostRouteErrorResponse(error);
  }
}
