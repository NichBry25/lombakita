import { NextResponse } from "next/server";
import { requireSessionRole } from "@/server/auth/session";
import { parseRepostFormBody } from "@/server/reposts/repost-form-body";
import {
  readRepostRequestBody,
  toRepostRouteErrorResponse,
  toRepostSummary,
} from "@/server/reposts/repost-route";
import { createStaffRepostDraft } from "@/server/reposts/repost-staff-service";

// POST: staff start a repost draft in the house workspace. platform_ops only. The fields are all
// optional, because a draft may be saved empty. Staff act on the house workspace and not on their own
// data, so the Rule 16 guard does not apply.
export async function POST(request: Request): Promise<Response> {
  try {
    const session = await requireSessionRole(["platform_ops"]);
    const input = parseRepostFormBody(await readRepostRequestBody(request));
    const repost = await createStaffRepostDraft(session.user.id, input);
    return NextResponse.json({ repost: toRepostSummary(repost) }, { status: 201 });
  } catch (error) {
    return toRepostRouteErrorResponse(error);
  }
}
