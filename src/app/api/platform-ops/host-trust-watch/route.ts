import { NextResponse } from "next/server";
import { toAccessDeniedResponse } from "@/server/auth/access-core";
import { requireSessionRole } from "@/server/auth/session";
import { ROWS_KEY } from "@/lib/pagination/page-size";
import { queuePageOf, queuePageSizeOf, sliceToQueuePage } from "@/lib/pagination/queue-page";
import { listHostTrustWatch } from "@/server/host-trust/host-trust-watch-service";

// GET: the staff watch of new trusts on an organization domain whose host staff removed in the last
// 90 days. platform_ops only, with the MFA the role gate enforces. It reads only and acts on no
// account, so it carries no Rule 16 guard.
export async function GET(request: Request): Promise<Response> {
  try {
    await requireSessionRole(["platform_ops"]);
    const { searchParams } = new URL(request.url);
    const page = queuePageOf(searchParams.get("page"));
    const pageSize = queuePageSizeOf(searchParams.get(ROWS_KEY));
    const { entries: watchList, total } = sliceToQueuePage(
      await listHostTrustWatch(),
      page,
      pageSize,
    );
    return NextResponse.json({ watchList, total });
  } catch (error) {
    return toAccessDeniedResponse(error);
  }
}
