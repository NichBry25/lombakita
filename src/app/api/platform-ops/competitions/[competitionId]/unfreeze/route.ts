import { NextResponse } from "next/server";
import { OperatorActorError } from "@/server/platform-ops/operator-actor";
import { toAccessDeniedResponse } from "@/server/auth/access-core";
import { requireSessionRole } from "@/server/auth/session";
import {
  CompetitionFreezeError,
  toCompetitionFreezeErrorResponse,
} from "@/server/competitions/competition-freeze-core";
import { liftCompetitionFreeze } from "@/server/competitions/competition-freeze-service";
import {
  CompetitionReportError,
  toCompetitionReportErrorResponse,
} from "@/server/competitions/competition-report-core";

type RouteParams = { params: Promise<{ competitionId: string }> };

// POST: staff lift the freeze of a competition. platform_ops only, with the MFA the role gate
// enforces. Staff act on another account's data, so the Rule 16 guard does not apply.
// Body: { note }.
export async function POST(request: Request, { params }: RouteParams): Promise<Response> {
  try {
    const session = await requireSessionRole(["platform_ops"]);
    const { competitionId } = await params;

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      body = {};
    }
    const { note } = (body ?? {}) as { note?: unknown };

    const result = await liftCompetitionFreeze(session.user.id, competitionId, { note });
    return NextResponse.json(result, { status: 200 });
  } catch (error) {
    if (error instanceof CompetitionFreezeError) return toCompetitionFreezeErrorResponse(error);
    if (error instanceof CompetitionReportError) return toCompetitionReportErrorResponse(error);
    if (error instanceof OperatorActorError) {
      return NextResponse.json(
        { error: { code: error.code, message: error.message } },
        { status: error.status },
      );
    }
    return toAccessDeniedResponse(error);
  }
}
