import { NextResponse } from "next/server";
import {
  assertSessionMatchesExpectedUser,
  toAccessDeniedResponse,
} from "@/server/auth/access-core";
import { requireAuthenticatedSession } from "@/server/auth/session";
import {
  CompetitionReportError,
  toCompetitionReportErrorResponse,
} from "@/server/competitions/competition-report-core";
import { createCompetitionReport } from "@/server/competitions/competition-report-service";

type RouteContext = { params: Promise<{ competitionId: string }> };

// POST: a signed-in account reports a competition once. Any role may report, so the gate is the
// session and not a role. The reporter acts on their own account, so the Rule 16 header check runs
// right after the session gate. Body: { reason, note }.
export async function POST(request: Request, context: RouteContext): Promise<Response> {
  try {
    const session = await requireAuthenticatedSession();
    assertSessionMatchesExpectedUser(request, session);
    const { competitionId } = await context.params;

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      body = {};
    }
    const { reason, note } = (body ?? {}) as { reason?: unknown; note?: unknown };

    const report = await createCompetitionReport(session.user.id, competitionId, { reason, note });
    return NextResponse.json({ report }, { status: 201 });
  } catch (error) {
    if (error instanceof CompetitionReportError) return toCompetitionReportErrorResponse(error);
    return toAccessDeniedResponse(error);
  }
}
