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
  CompetitionEligibilityInputError,
  getCompetitionEligibilityForEditor,
  setCompetitionEligibilityForEditor,
} from "@/server/competitions/competition-eligibility-service";
import { readPartEditedAt } from "@/server/competitions/competition-part-edits";
import { getDb } from "@/server/db/client";

const toErrorResponse = (error: CompetitionEligibilityInputError): Response =>
  NextResponse.json(
    { error: { code: error.code, message: error.message } },
    {
      status: error.httpStatus,
    },
  );

export async function GET(
  _request: Request,
  context: { params: Promise<{ competitionId: string }> },
): Promise<Response> {
  try {
    const session = await requireAuthenticatedSession();
    const { competitionId } = await context.params;
    const editedAt = await readPartEditedAt(getDb(), {
      competitionId,
      part: "eligibility",
      scopeId: competitionId,
    });
    const fields = await getCompetitionEligibilityForEditor(session.user.id, competitionId);
    return NextResponse.json({ ...fields, editedAt });
  } catch (error) {
    if (error instanceof CompetitionError) return toCompetitionErrorResponse(error);
    if (error instanceof CompetitionEligibilityInputError) return toErrorResponse(error);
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
      return toErrorResponse(
        new CompetitionEligibilityInputError(
          "competition_eligibility_invalid_payload",
          "Request body must be valid JSON",
        ),
      );
    }
    const fields = await setCompetitionEligibilityForEditor(session.user.id, competitionId, body);
    return NextResponse.json(fields);
  } catch (error) {
    if (error instanceof CompetitionError) return toCompetitionErrorResponse(error);
    if (error instanceof CompetitionEligibilityInputError) return toErrorResponse(error);
    return toAccessDeniedResponse(error);
  }
}
