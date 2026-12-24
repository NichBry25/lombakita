import { NextResponse } from "next/server";
import { requireSessionRole } from "@/server/auth/session";
import { ROWS_KEY } from "@/lib/pagination/page-size";
import { queuePageOf, queuePageSizeOf } from "@/lib/pagination/queue-page";
import {
  isTakedownQueueSection,
  listTakedownQueue,
  listTakedownQueueSection,
} from "@/server/reposts/repost-moderation-service";
import { toRepostRouteErrorResponse } from "@/server/reposts/repost-route";

// GET: the staff queue of open takedown requests and of the reposts that are taken down, or with
// ?section= one page of one of those lists and how many it holds.
// platform_ops only. It reads only and acts on no account, so it carries no Rule 16 guard.
export async function GET(request: Request): Promise<Response> {
  try {
    const session = await requireSessionRole(["platform_ops"]);
    const { searchParams } = new URL(request.url);
    const section = searchParams.get("section");
    if (!isTakedownQueueSection(section)) {
      return NextResponse.json({ queue: await listTakedownQueue(session.user.id) });
    }
    const page = queuePageOf(searchParams.get("page"));
    const pageSize = queuePageSizeOf(searchParams.get(ROWS_KEY));
    return NextResponse.json(
      await listTakedownQueueSection(session.user.id, section, page, undefined, pageSize),
    );
  } catch (error) {
    return toRepostRouteErrorResponse(error);
  }
}
