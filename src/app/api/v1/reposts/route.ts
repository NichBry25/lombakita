import { NextResponse } from "next/server";
import { APP_ROLES } from "@/lib/access/roles";
import { assertSessionMatchesExpectedUser } from "@/server/auth/access-core";
import { requireSessionRole } from "@/server/auth/session";
import { parseRepostFormBody } from "@/server/reposts/repost-form-body";
import { createManualRepostDraft } from "@/server/reposts/repost-manual-service";
import {
  readPostAsInstitutionId,
  readRepostRequestBody,
  toRepostRouteErrorResponse,
  toRepostSummary,
} from "@/server/reposts/repost-route";

// POST: any signed-in account with a confirmed email starts a repost draft, in the house workspace or
// as a trusted workspace it runs. The fields are all optional, because a draft may be saved empty.
// The poster acts on their own data, so the Rule 16 session match applies.
export async function POST(request: Request): Promise<Response> {
  try {
    const session = await requireSessionRole(APP_ROLES);
    assertSessionMatchesExpectedUser(request, session);
    const body = await readRepostRequestBody(request);
    // Absent means the house workspace, as null does.
    const postAsInstitutionId = readPostAsInstitutionId(body) ?? null;
    const input = parseRepostFormBody(body);
    const poster = { userId: session.user.id, role: session.user.role };
    const repost = await createManualRepostDraft(poster, input, postAsInstitutionId);
    return NextResponse.json({ repost: toRepostSummary(repost) }, { status: 201 });
  } catch (error) {
    return toRepostRouteErrorResponse(error);
  }
}
