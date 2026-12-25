import { after, NextResponse } from "next/server";
import { APP_ROLES } from "@/lib/access/roles";
import { assertSessionMatchesExpectedUser } from "@/server/auth/access-core";
import { requireSessionRole } from "@/server/auth/session";
import { publishManualRepost } from "@/server/reposts/repost-manual-service";
import {
  assertRepostIdShaped,
  toRepostRouteErrorResponse,
  toRepostSummary,
} from "@/server/reposts/repost-route";
import { requestSearchSync } from "@/server/reposts/repost-write-steps";

type RouteParams = { params: Promise<{ competitionId: string }> };

// POST: the poster publishes a complete draft. Any signed-in account may call it and the service
// refuses everyone who may not edit the repost. The Rule 16 session match applies.
export async function POST(request: Request, { params }: RouteParams): Promise<Response> {
  try {
    const session = await requireSessionRole(APP_ROLES);
    assertSessionMatchesExpectedUser(request, session);
    const { competitionId } = await params;
    assertRepostIdShaped(competitionId);
    const poster = { userId: session.user.id, role: session.user.role };
    const repost = await publishManualRepost(poster, competitionId);
    after(() => requestSearchSync(repost.id, "upsert"));
    return NextResponse.json({ repost: toRepostSummary(repost) }, { status: 200 });
  } catch (error) {
    return toRepostRouteErrorResponse(error);
  }
}
