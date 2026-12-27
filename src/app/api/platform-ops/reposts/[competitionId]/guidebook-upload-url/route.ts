import { NextResponse } from "next/server";
import { requireSessionRole } from "@/server/auth/session";
import { createGuidebookUploadGrant } from "@/server/reposts/repost-guidebook-upload";
import {
  assertRepostIdShaped,
  readRepostRequestBody,
  toRepostRouteErrorResponse,
} from "@/server/reposts/repost-route";
import { assertUploadUrlAllowed } from "@/server/storage/upload-rate-limit";

type RouteParams = { params: Promise<{ competitionId: string }> };

// POST: presign a direct-to-storage PUT for one guidebook file, a PDF or DOCX. platform_ops only.
// Body: { mimeType, sizeBytes }. Writes nothing: the file reaches the repost only when it is
// attached.
export async function POST(request: Request, { params }: RouteParams): Promise<Response> {
  try {
    const session = await requireSessionRole(["platform_ops"]);
    const { competitionId } = await params;
    assertRepostIdShaped(competitionId);
    const limited = await assertUploadUrlAllowed(session.user.id);
    if (limited) return limited;

    const body = (await readRepostRequestBody(request)) as {
      mimeType?: unknown;
      sizeBytes?: unknown;
    } | null;
    const grant = await createGuidebookUploadGrant(
      { kind: "staff", userId: session.user.id },
      competitionId,
      { contentType: body?.mimeType, sizeBytes: body?.sizeBytes },
    );
    return NextResponse.json(grant, { status: 201 });
  } catch (error) {
    return toRepostRouteErrorResponse(error);
  }
}
