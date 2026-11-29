import { NextResponse } from "next/server";
import { OperatorActorError } from "@/server/platform-ops/operator-actor";
import { toAccessDeniedResponse } from "@/server/auth/access-core";
import { requireSessionRole } from "@/server/auth/session";
import {
  CompetitionFreezeError,
  toCompetitionFreezeErrorResponse,
} from "@/server/competitions/competition-freeze-core";
import { cancelCompetitionForFraud } from "@/server/competitions/competition-freeze-service";
import {
  CompetitionReportError,
  toCompetitionReportErrorResponse,
} from "@/server/competitions/competition-report-core";

type RouteParams = { params: Promise<{ competitionId: string }> };

// POST: staff cancel a frozen competition for confirmed fraud. platform_ops only, with the MFA the
// role gate enforces. Staff act on another account's data, so the Rule 16 guard does not apply.
// Body: { reportIds, guidelineItem, note }.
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
    const { reportIds, guidelineItem, note } = (body ?? {}) as {
      reportIds?: unknown;
      guidelineItem?: unknown;
      note?: unknown;
    };

    const result = await cancelCompetitionForFraud(session.user.id, competitionId, {
      reportIds,
      guidelineItem,
      note,
    });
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
