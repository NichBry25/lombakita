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
  CompetitionRequiredDocumentsError,
  toCompetitionRequiredDocumentsErrorResponse,
} from "@/server/competitions/competition-required-documents-core";
import {
  getCompetitionRequiredDocumentsForEditor,
  setCompetitionRequiredDocumentsForEditor,
} from "@/server/competitions/competition-required-documents-service";
import { readPartEditedAt } from "@/server/competitions/competition-part-edits";
import { getDb } from "@/server/db/client";

export async function GET(
  _request: Request,
  context: { params: Promise<{ competitionId: string }> },
): Promise<Response> {
  try {
    const session = await requireAuthenticatedSession();
    const { competitionId } = await context.params;
    const editedAt = await readPartEditedAt(getDb(), {
      competitionId,
      part: "required_documents",
      scopeId: competitionId,
    });
    const view = await getCompetitionRequiredDocumentsForEditor(session.user.id, competitionId);
    return NextResponse.json({ ...view, editedAt });
  } catch (error) {
    if (error instanceof CompetitionError) return toCompetitionErrorResponse(error);
    if (error instanceof CompetitionRequiredDocumentsError) {
      return toCompetitionRequiredDocumentsErrorResponse(error);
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
      return toCompetitionRequiredDocumentsErrorResponse(
        new CompetitionRequiredDocumentsError(
          "competition_documents_invalid_payload",
          "Request body must be valid JSON",
          undefined,
          400,
        ),
      );
    }
    const view = await setCompetitionRequiredDocumentsForEditor(
      session.user.id,
      competitionId,
      body,
    );
    return NextResponse.json(view);
  } catch (error) {
    if (error instanceof CompetitionError) return toCompetitionErrorResponse(error);
    if (error instanceof CompetitionRequiredDocumentsError) {
      return toCompetitionRequiredDocumentsErrorResponse(error);
    }
    return toAccessDeniedResponse(error);
  }
}
