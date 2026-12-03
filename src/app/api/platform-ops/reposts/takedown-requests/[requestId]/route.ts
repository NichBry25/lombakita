import { NextResponse } from "next/server";
import { requireSessionRole } from "@/server/auth/session";
import { decideTakedownRequest } from "@/server/reposts/repost-moderation-service";
import {
  assertRepostIdShaped,
  readRepostRequestBody,
  toRepostRouteErrorResponse,
} from "@/server/reposts/repost-route";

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
    return NextResponse.json({ request: decided }, { status: 200 });
  } catch (error) {
    return toRepostRouteErrorResponse(error);
  }
}
