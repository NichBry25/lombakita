import { NextResponse } from "next/server";
import { requireSessionRole } from "@/server/auth/session";
import { releaseRepostLinks } from "@/server/reposts/repost-moderation-service";
import { assertRepostIdShaped, toRepostRouteErrorResponse } from "@/server/reposts/repost-route";

type RouteParams = { params: Promise<{ competitionId: string }> };

// POST: staff free the links of a taken-down repost. platform_ops only. Staff act on another
// account's data, so the Rule 16 guard does not apply. There is no body.
export async function POST(_request: Request, { params }: RouteParams): Promise<Response> {
  try {
    const session = await requireSessionRole(["platform_ops"]);
    const { competitionId } = await params;
    assertRepostIdShaped(competitionId);
    await releaseRepostLinks(session.user.id, competitionId);
    return NextResponse.json({ competitionId }, { status: 200 });
  } catch (error) {
    return toRepostRouteErrorResponse(error);
  }
}
