import { NextResponse } from "next/server";
import { OperatorActorError } from "@/server/platform-ops/operator-actor";
import { toAccessDeniedResponse } from "@/server/auth/access-core";
import { requireSessionRole } from "@/server/auth/session";
import {
  CompetitionReportError,
  toCompetitionReportErrorResponse,
} from "@/server/competitions/competition-report-core";
import { closeCompetitionReports } from "@/server/competitions/competition-report-service";

type RouteParams = { params: Promise<{ competitionId: string }> };

// POST: staff close the open reports of one competition that they saw. platform_ops only, with the
// MFA the role gate enforces. Staff act on another account's data, so the Rule 16 guard does not
// apply. Body: { reportIds, note }.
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
    const { reportIds, note } = (body ?? {}) as { reportIds?: unknown; note?: unknown };

    const result = await closeCompetitionReports(session.user.id, competitionId, {
      reportIds,
      note,
    });
    return NextResponse.json(result, { status: 200 });
  } catch (error) {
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
