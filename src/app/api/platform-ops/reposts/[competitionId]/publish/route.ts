import { NextResponse } from "next/server";
import { requireSessionRole } from "@/server/auth/session";
import {
  assertRepostIdShaped,
  toRepostRouteErrorResponse,
  toRepostSummary,
} from "@/server/reposts/repost-route";
import { publishStaffRepost } from "@/server/reposts/repost-staff-service";

type RouteParams = { params: Promise<{ competitionId: string }> };

// POST: staff publish a complete draft. platform_ops only.
export async function POST(_request: Request, { params }: RouteParams): Promise<Response> {
  try {
    const session = await requireSessionRole(["platform_ops"]);
    const { competitionId } = await params;
    assertRepostIdShaped(competitionId);
    const repost = await publishStaffRepost(session.user.id, competitionId);
    return NextResponse.json({ repost: toRepostSummary(repost) }, { status: 200 });
  } catch (error) {
    return toRepostRouteErrorResponse(error);
  }
}
