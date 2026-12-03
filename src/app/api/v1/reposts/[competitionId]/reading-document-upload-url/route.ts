import { NextResponse } from "next/server";
import { APP_ROLES } from "@/lib/access/roles";
import { assertSessionMatchesExpectedUser } from "@/server/auth/access-core";
import { requireSessionRole } from "@/server/auth/session";
import { createReadingDocumentUploadGrant } from "@/server/reposts/repost-reading-document";
import {
  assertRepostIdShaped,
  readRepostRequestBody,
  toRepostRouteErrorResponse,
} from "@/server/reposts/repost-route";
import { assertUploadUrlAllowed } from "@/server/storage/upload-rate-limit";

type RouteParams = { params: Promise<{ competitionId: string }> };

// POST: presign a direct-to-storage PUT for the one PDF or DOCX the reader may be handed. Any
// signed-in account may call it and the service refuses everyone who may not edit the repost. Body:
// { mimeType, sizeBytes }. Writes nothing: the reading deletes the object right after it has read
// it. The Rule 16 session match applies.
export async function POST(request: Request, { params }: RouteParams): Promise<Response> {
  try {
    const session = await requireSessionRole(APP_ROLES);
    assertSessionMatchesExpectedUser(request, session);
    const { competitionId } = await params;
    assertRepostIdShaped(competitionId);
    const limited = await assertUploadUrlAllowed(session.user.id);
    if (limited) return limited;

    const body = (await readRepostRequestBody(request)) as {
      mimeType?: unknown;
      sizeBytes?: unknown;
    } | null;
    const editor = { userId: session.user.id, role: session.user.role };
    const grant = await createReadingDocumentUploadGrant(
      { kind: "poster", editor },
      competitionId,
      { contentType: body?.mimeType, sizeBytes: body?.sizeBytes },
    );
    return NextResponse.json(grant, { status: 201 });
  } catch (error) {
    return toRepostRouteErrorResponse(error);
  }
}
