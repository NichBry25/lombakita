import { NextResponse } from "next/server";
import { OperatorActorError } from "@/server/platform-ops/operator-actor";
import { toAccessDeniedResponse } from "@/server/auth/access-core";
import { requireSessionRole } from "@/server/auth/session";
import { listReportQueue } from "@/server/competitions/competition-report-service";

// GET: the staff report queue, open reports grouped by competition and the frozen competitions.
// platform_ops only, with the MFA the role gate enforces. It reads only and acts on no account, so it
// carries no Rule 16 guard.
export async function GET(): Promise<Response> {
  try {
    const session = await requireSessionRole(["platform_ops"]);
    const reportQueue = await listReportQueue(session.user.id);
    return NextResponse.json({ reportQueue });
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
