import { NextResponse } from "next/server";
import { requireSessionRole } from "@/server/auth/session";
import { isBody } from "@/server/reposts/repost-body-readers";
import { takedownRepostForReports } from "@/server/reposts/repost-moderation-service";
import {
  assertRepostIdShaped,
  readRepostRequestBody,
  toRepostRouteErrorResponse,
} from "@/server/reposts/repost-route";

type RouteParams = { params: Promise<{ competitionId: string }> };

// POST: staff take a repost down because of the reports on it, and every open report of it is
// actioned. platform_ops only. Staff act on another account's data, so the Rule 16 guard does not
// apply. Body: { note, releaseLinks }.
export async function POST(request: Request, { params }: RouteParams): Promise<Response> {
  try {
    const session = await requireSessionRole(["platform_ops"]);
    const { competitionId } = await params;
    assertRepostIdShaped(competitionId);
    const body = await readRepostRequestBody(request);
    const { note, releaseLinks } = isBody(body) ? body : { note: undefined, releaseLinks: false };
    await takedownRepostForReports(session.user.id, competitionId, note, releaseLinks === true);
    return NextResponse.json({ competitionId }, { status: 200 });
  } catch (error) {
    return toRepostRouteErrorResponse(error);
  }
}
