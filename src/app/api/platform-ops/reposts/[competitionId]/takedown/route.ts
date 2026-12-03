import { NextResponse } from "next/server";
import { requireSessionRole } from "@/server/auth/session";
import {
  assertRepostIdShaped,
  readRepostRequestBody,
  toRepostRouteErrorResponse,
  toRepostSummary,
} from "@/server/reposts/repost-route";
import { takedownRepostAsStaff } from "@/server/reposts/repost-staff-service";

type RouteParams = { params: Promise<{ competitionId: string }> };

// POST: staff take a published repost down. platform_ops only. Body: { reason }.
export async function POST(request: Request, { params }: RouteParams): Promise<Response> {
  try {
    const session = await requireSessionRole(["platform_ops"]);
    const { competitionId } = await params;
    assertRepostIdShaped(competitionId);
    const body = (await readRepostRequestBody(request)) as { reason?: unknown } | null;
    const repost = await takedownRepostAsStaff(session.user.id, competitionId, body?.reason);
    return NextResponse.json({ repost: toRepostSummary(repost) }, { status: 200 });
  } catch (error) {
    return toRepostRouteErrorResponse(error);
  }
}
