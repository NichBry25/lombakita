import { NextResponse } from "next/server";
import { OperatorActorError } from "@/server/platform-ops/operator-actor";
import { toAccessDeniedResponse } from "@/server/auth/access-core";
import { requireSessionRole } from "@/server/auth/session";
import { ROWS_KEY } from "@/lib/pagination/page-size";
import { queuePageOf, queuePageSizeOf } from "@/lib/pagination/queue-page";
import {
  isReportQueueSection,
  listReportQueue,
  listReportQueueSection,
} from "@/server/competitions/competition-report-service";

// GET: the staff report queue, or with ?section= one page of one of its lists and its count. Open
// reports grouped by competition and the frozen competitions. With ?section=frozen and
// ?institution=<slug> the frozen list holds the competitions of that institution only.
// platform_ops only, with the MFA the role gate enforces. It reads only and acts on no account, so it
// carries no Rule 16 guard.
export async function GET(request: Request): Promise<Response> {
  try {
    const session = await requireSessionRole(["platform_ops"]);
    const { searchParams } = new URL(request.url);
    const section = searchParams.get("section");
    if (!isReportQueueSection(section)) {
      return NextResponse.json({ reportQueue: await listReportQueue(session.user.id) });
    }
    const page = queuePageOf(searchParams.get("page"));
    const pageSize = queuePageSizeOf(searchParams.get(ROWS_KEY));
    const institutionSlug = searchParams.get("institution") || undefined;
    return NextResponse.json(
      await listReportQueueSection(
        session.user.id,
        section,
        page,
        undefined,
        undefined,
        pageSize,
        institutionSlug,
      ),
    );
  } catch (error) {
    if (error instanceof OperatorActorError) {
      return NextResponse.json(
        { error: { code: error.code, message: error.message } },
        { status: error.status },
      );
    }
    return toAccessDeniedResponse(error);
  }
}
