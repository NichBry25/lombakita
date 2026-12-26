import { after, NextResponse } from "next/server";
import { requireSessionRole } from "@/server/auth/session";
import { restoreRepost } from "@/server/reposts/repost-moderation-service";
import { assertRepostIdShaped, toRepostRouteErrorResponse } from "@/server/reposts/repost-route";
import { requestSearchSync } from "@/server/reposts/repost-write-steps";

type RouteParams = { params: Promise<{ competitionId: string }> };

// POST: staff put a repost that staff took down back on air. platform_ops only. Staff act on
// another account's data, so the Rule 16 guard does not apply. There is no body.
export async function POST(_request: Request, { params }: RouteParams): Promise<Response> {
  try {
    const session = await requireSessionRole(["platform_ops"]);
    const { competitionId } = await params;
    assertRepostIdShaped(competitionId);
    const searchSync = await restoreRepost(session.user.id, competitionId);
    after(() => requestSearchSync(searchSync.competitionId, searchSync.action));
    return NextResponse.json({ competitionId }, { status: 200 });
  } catch (error) {
    return toRepostRouteErrorResponse(error);
  }
}
