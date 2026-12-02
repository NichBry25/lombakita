import { NextResponse } from "next/server";
import { requireSessionRole } from "@/server/auth/session";
import { createRepostPosterUploadGrant } from "@/server/reposts/repost-poster-service";
import { readRepostRequestBody, toRepostRouteErrorResponse } from "@/server/reposts/repost-route";
import { assertUploadUrlAllowed } from "@/server/storage/upload-rate-limit";

type RouteParams = { params: Promise<{ competitionId: string }> };

// POST: presign a direct-to-storage PUT for the poster. platform_ops only. Body: { mimeType,
// sizeBytes }. Writes nothing: the key is saved with the repost once the upload has landed.
export async function POST(request: Request, { params }: RouteParams): Promise<Response> {
  try {
    const session = await requireSessionRole(["platform_ops"]);
    const limited = await assertUploadUrlAllowed(session.user.id);
    if (limited) return limited;

    const { competitionId } = await params;
    const body = (await readRepostRequestBody(request)) as {
      mimeType?: unknown;
      sizeBytes?: unknown;
    } | null;
    const grant = await createRepostPosterUploadGrant(
      { userId: session.user.id, role: session.user.role },
      competitionId,
      { contentType: body?.mimeType, sizeBytes: body?.sizeBytes },
    );
    return NextResponse.json(grant, { status: 201 });
  } catch (error) {
    return toRepostRouteErrorResponse(error);
  }
}
