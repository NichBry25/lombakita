import { after, NextResponse } from "next/server";
import { requireSessionRole } from "@/server/auth/session";
import { finishedContactRemovalsOf, parseRepostFormBody } from "@/server/reposts/repost-form-body";
import {
  assertRepostIdShaped,
  readRepostRequestBody,
  toRepostRouteErrorResponse,
  toRepostSummary,
} from "@/server/reposts/repost-route";
import { deleteStaffRepostDraft, updateRepost } from "@/server/reposts/repost-staff-service";
import { requestSearchSync } from "@/server/reposts/repost-write-steps";

type RouteParams = { params: Promise<{ competitionId: string }> };

// PATCH: staff save the Lomba fields of a draft or a published repost and, when the body carries
// one, the whole cabang list. platform_ops only.
export async function PATCH(request: Request, { params }: RouteParams): Promise<Response> {
  try {
    const session = await requireSessionRole(["platform_ops"]);
    const { competitionId } = await params;
    assertRepostIdShaped(competitionId);
    const body = await readRepostRequestBody(request);
    const input = parseRepostFormBody(body);
    const removalsOfPage = finishedContactRemovalsOf(body);
    const repost = await updateRepost(
      session.user.id,
      competitionId,
      input,
      undefined,
      removalsOfPage,
    );
    if (repost.status === "published") after(() => requestSearchSync(repost.id, "upsert"));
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
    assertRepostIdShaped(competitionId);
    await deleteStaffRepostDraft(session.user.id, competitionId);
    return NextResponse.json({ ok: true }, { status: 200 });
  } catch (error) {
    return toRepostRouteErrorResponse(error);
  }
}
