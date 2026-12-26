import { after, NextResponse } from "next/server";
import { requireSessionRole } from "@/server/auth/session";
import { decideTakedownRequest } from "@/server/reposts/repost-moderation-service";
import {
  assertRepostIdShaped,
  readRepostRequestBody,
  toRepostRouteErrorResponse,
} from "@/server/reposts/repost-route";
import { requestSearchSync } from "@/server/reposts/repost-write-steps";

type RouteParams = { params: Promise<{ requestId: string }> };

// POST: staff decide one open takedown request: take the repost down, delete the one contact, or
// dismiss. platform_ops only. Staff act on another account's data, so the Rule 16 guard does not
// apply. Body: { action, note, ... } as the service parses it.
export async function POST(request: Request, { params }: RouteParams): Promise<Response> {
  try {
    const session = await requireSessionRole(["platform_ops"]);
    const { requestId } = await params;
    assertRepostIdShaped(requestId);
    const body = await readRepostRequestBody(request);
    const decided = await decideTakedownRequest(session.user.id, requestId, body);
    const { searchSync } = decided;
    if (searchSync !== null) {
      after(() => requestSearchSync(searchSync.competitionId, searchSync.action));
    }
    return NextResponse.json({ request: decided.request }, { status: 200 });
  } catch (error) {
    return toRepostRouteErrorResponse(error);
  }
}
