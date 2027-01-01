import { after, NextResponse } from "next/server";
import { APP_ROLES } from "@/lib/access/roles";
import { assertSessionMatchesExpectedUser } from "@/server/auth/access-core";
import { requireSessionRole } from "@/server/auth/session";
import { parseRepostFormBody } from "@/server/reposts/repost-form-body";
import {
  deleteManualRepostDraft,
  updateManualRepost,
} from "@/server/reposts/repost-manual-service";
import {
  assertRepostIdShaped,
  readPostAsInstitutionId,
  readRepostRequestBody,
  toRepostRouteErrorResponse,
  toRepostSummary,
} from "@/server/reposts/repost-route";
import { requestSearchSync } from "@/server/reposts/repost-write-steps";

type RouteParams = { params: Promise<{ competitionId: string }> };

// PATCH: the poster saves the Lomba fields of a draft or a published repost and, when the body
// carries one, the whole cabang list. Any signed-in account may call it and the service refuses
// everyone but the poster, or the owners and staff of the workspace it was posted as. The Rule 16
// session match applies.
export async function PATCH(request: Request, { params }: RouteParams): Promise<Response> {
  try {
    const session = await requireSessionRole(APP_ROLES);
    assertSessionMatchesExpectedUser(request, session);
    const { competitionId } = await params;
    assertRepostIdShaped(competitionId);
    const body = await readRepostRequestBody(request);
    const input = parseRepostFormBody(body);
    const postAsInstitutionId = readPostAsInstitutionId(body);
    const poster = { userId: session.user.id, role: session.user.role };
    const repost = await updateManualRepost(
      poster,
      competitionId,
      input,
      undefined,
      postAsInstitutionId,
    );
    if (repost.status === "published") after(() => requestSearchSync(repost.id, "upsert"));
    return NextResponse.json({ repost: toRepostSummary(repost) }, { status: 200 });
  } catch (error) {
    return toRepostRouteErrorResponse(error);
  }
}

// DELETE: the poster deletes a draft. A published repost is taken down and never deleted. Any
// signed-in account may call it and the service refuses everyone who may not edit the repost. The
// Rule 16 session match applies.
export async function DELETE(request: Request, { params }: RouteParams): Promise<Response> {
  try {
    const session = await requireSessionRole(APP_ROLES);
    assertSessionMatchesExpectedUser(request, session);
    const { competitionId } = await params;
    assertRepostIdShaped(competitionId);
    const poster = { userId: session.user.id, role: session.user.role };
    await deleteManualRepostDraft(poster, competitionId);
    return NextResponse.json({ ok: true }, { status: 200 });
  } catch (error) {
    return toRepostRouteErrorResponse(error);
  }
}
