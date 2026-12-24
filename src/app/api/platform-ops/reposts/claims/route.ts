import { NextResponse } from "next/server";
import { ROWS_KEY } from "@/lib/pagination/page-size";
import { queuePageOf, queuePageSizeOf } from "@/lib/pagination/queue-page";
import { requireSessionRole } from "@/server/auth/session";
import {
  isClaimQueueSection,
  listClaimQueue,
  listClaimQueueSection,
} from "@/server/reposts/repost-claim-staff-service";
import { toRepostRouteErrorResponse } from "@/server/reposts/repost-route";

// GET: the claims that wait on staff and the disputed ones, or with ?section= one page of the claims
// of one status and how many there are. platform_ops only. It reads only and acts on no account, so
// it carries no Rule 16 guard.
export async function GET(request: Request): Promise<Response> {
  try {
    const session = await requireSessionRole(["platform_ops"]);
    const { searchParams } = new URL(request.url);
    const section = searchParams.get("section");
    if (!isClaimQueueSection(section)) {
      return NextResponse.json({ claims: await listClaimQueue(session.user.id) });
    }
    const page = queuePageOf(searchParams.get("page"));
    const pageSize = queuePageSizeOf(searchParams.get(ROWS_KEY));
    return NextResponse.json(
      await listClaimQueueSection(session.user.id, section, page, undefined, pageSize),
    );
  } catch (error) {
    return toRepostRouteErrorResponse(error);
  }
}
