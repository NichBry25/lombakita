import { NextResponse } from "next/server";
import {
  assertSessionMatchesExpectedUser,
  toAccessDeniedResponse,
} from "@/server/auth/access-core";
import { requireAuthenticatedSession } from "@/server/auth/session";
import {
  CompetitionError,
  toCompetitionErrorResponse,
} from "@/server/competitions/competition-core";
import { assertCompetitionInInstitution } from "@/server/competitions/competition-service";
import { showCompetitionAgain } from "@/server/competitions/competition-freeze-service";

export async function POST(
  request: Request,
  context: { params: Promise<{ institutionSlug: string; competitionId: string }> },
): Promise<Response> {
  try {
    const session = await requireAuthenticatedSession();
    // Rule 16: pressing Tampilkan lagi acts on the caller's own workspace's competition, so a press
    // rendered for one account must not land on another after a cookie flip in the same browser.
    assertSessionMatchesExpectedUser(request, session);
    const { institutionSlug, competitionId } = await context.params;
    await assertCompetitionInInstitution(institutionSlug.trim().toLowerCase(), competitionId);
    const result = await showCompetitionAgain(session.user.id, competitionId);
    return NextResponse.json(result);
  } catch (error) {
    if (error instanceof CompetitionError) return toCompetitionErrorResponse(error);
    return toAccessDeniedResponse(error);
  }
}
