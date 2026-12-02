import { NextResponse } from "next/server";
import { requireSessionRole } from "@/server/auth/session";
import { listClaimQueue } from "@/server/reposts/repost-claim-staff-service";
import { toRepostRouteErrorResponse } from "@/server/reposts/repost-route";

// GET: the claims that wait on staff and the disputed ones. platform_ops only. It reads only and
// acts on no account, so it carries no Rule 16 guard.
export async function GET(): Promise<Response> {
  try {
    const session = await requireSessionRole(["platform_ops"]);
    const claims = await listClaimQueue(session.user.id);
    return NextResponse.json({ claims });
  } catch (error) {
    return toRepostRouteErrorResponse(error);
  }
}
