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
import {
  CompetitionTopicsInputError,
  toCompetitionTopicsErrorResponse,
} from "@/server/competitions/competition-topics-core";
import {
  getCompetitionTopicsForEditor,
  setCompetitionTopicsForEditor,
} from "@/server/competitions/competition-topics-service";

export async function GET(
  _request: Request,
  context: { params: Promise<{ competitionId: string }> },
): Promise<Response> {
  try {
    const session = await requireAuthenticatedSession();
    const { competitionId } = await context.params;
    const topics = await getCompetitionTopicsForEditor(session.user.id, competitionId);
    return NextResponse.json({ topics });
  } catch (error) {
    if (error instanceof CompetitionError) return toCompetitionErrorResponse(error);
    if (error instanceof CompetitionTopicsInputError) {
      return toCompetitionTopicsErrorResponse(error);
    }
    return toAccessDeniedResponse(error);
  }
}

export async function PUT(
  request: Request,
  context: { params: Promise<{ competitionId: string }> },
): Promise<Response> {
  try {
    const session = await requireAuthenticatedSession();
    assertSessionMatchesExpectedUser(request, session);
    const { competitionId } = await context.params;
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return toCompetitionTopicsErrorResponse(
        new CompetitionTopicsInputError(
          "competition_topics_invalid",
          "Request body must be valid JSON",
        ),
      );
    }
    const topics = await setCompetitionTopicsForEditor(session.user.id, competitionId, body);
    return NextResponse.json({ topics });
  } catch (error) {
    if (error instanceof CompetitionError) return toCompetitionErrorResponse(error);
    if (error instanceof CompetitionTopicsInputError) {
      return toCompetitionTopicsErrorResponse(error);
    }
    return toAccessDeniedResponse(error);
  }
}
