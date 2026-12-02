import { NextResponse } from "next/server";
import { requireSessionRole } from "@/server/auth/session";
import { parseRepostInput } from "@/server/reposts/repost-fields";
import {
  readRepostRequestBody,
  toRepostRouteErrorResponse,
  toRepostSummary,
} from "@/server/reposts/repost-route";
import { deleteStaffRepostDraft, updateRepost } from "@/server/reposts/repost-staff-service";

type RouteParams = { params: Promise<{ competitionId: string }> };

// PATCH: staff save fields of a draft or a published repost. platform_ops only.
export async function PATCH(request: Request, { params }: RouteParams): Promise<Response> {
  try {
    const session = await requireSessionRole(["platform_ops"]);
    const { competitionId } = await params;
    const input = parseRepostInput(await readRepostRequestBody(request));
    const repost = await updateRepost(session.user.id, competitionId, input);
    return NextResponse.json({ repost: toRepostSummary(repost) }, { status: 200 });
  } catch (error) {
    return toRepostRouteErrorResponse(error);
  }
}

// DELETE: staff delete a draft. A published repost is taken down and never deleted.
export async function DELETE(_request: Request, { params }: RouteParams): Promise<Response> {
  try {
    const session = await requireSessionRole(["platform_ops"]);
    const { competitionId } = await params;
    await deleteStaffRepostDraft(session.user.id, competitionId);
    return NextResponse.json({ ok: true }, { status: 200 });
  } catch (error) {
    return toRepostRouteErrorResponse(error);
  }
}
