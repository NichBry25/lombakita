import { after, NextResponse } from "next/server";
import { requireSessionRole } from "@/server/auth/session";
import { isBody } from "@/server/reposts/repost-body-readers";
import { takedownRepostForReports } from "@/server/reposts/repost-moderation-service";
import {
  assertRepostIdShaped,
  readRepostRequestBody,
  toRepostRouteErrorResponse,
} from "@/server/reposts/repost-route";
import { requestSearchSync } from "@/server/reposts/repost-write-steps";

type RouteParams = { params: Promise<{ competitionId: string }> };

// POST: staff take a repost down because of the reports on it, and every open report of it is
// actioned. platform_ops only. Staff act on another account's data, so the Rule 16 guard does not
// apply. Body: { note }.
export async function POST(request: Request, { params }: RouteParams): Promise<Response> {
  try {
    const session = await requireSessionRole(["platform_ops"]);
    const { competitionId } = await params;
    assertRepostIdShaped(competitionId);
    const body = await readRepostRequestBody(request);
    const note = isBody(body) ? body.note : undefined;
    const searchSync = await takedownRepostForReports(session.user.id, competitionId, note);
    after(() => requestSearchSync(searchSync.competitionId, searchSync.action));
    return NextResponse.json({ competitionId }, { status: 200 });
  } catch (error) {
    return toRepostRouteErrorResponse(error);
  }
}
