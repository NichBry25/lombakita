import { NextResponse } from "next/server";
import { requireSessionRole } from "@/server/auth/session";
import { listTakedownQueue } from "@/server/reposts/repost-moderation-service";
import { toRepostRouteErrorResponse } from "@/server/reposts/repost-route";

// GET: the staff queue of open takedown requests and of the reposts that are taken down.
// platform_ops only. It reads only and acts on no account, so it carries no Rule 16 guard.
export async function GET(): Promise<Response> {
  try {
    const session = await requireSessionRole(["platform_ops"]);
    const queue = await listTakedownQueue(session.user.id);
    return NextResponse.json({ queue });
  } catch (error) {
    return toRepostRouteErrorResponse(error);
  }
}
