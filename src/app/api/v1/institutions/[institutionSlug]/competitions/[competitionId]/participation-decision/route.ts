import { NextResponse } from "next/server";
import {
  assertSessionMatchesExpectedUser,
  toAccessDeniedResponse,
} from "@/server/auth/access-core";
import { requireAuthenticatedSession } from "@/server/auth/session";
import { assertCompetitionAccess } from "@/server/competitions/competition-access";
import {
  CompetitionError,
  toCompetitionErrorResponse,
} from "@/server/competitions/competition-core";
import {
  cancelCabangForInsufficientParticipation,
  cancelCompetitionForInsufficientParticipation,
  confirmCabangWillProceed,
  confirmCompetitionWillProceed,
  resolveParticipationTarget,
} from "@/server/competitions/competition-participation-service";
import { assertCompetitionInInstitution } from "@/server/competitions/competition-service";

type ParticipationDecision = "cancel" | "proceed";

const parseDecisionBody = async (
  request: Request,
): Promise<{ decision: ParticipationDecision; requestedCategoryId: unknown }> => {
  let payload: unknown;
  try {
    payload = await request.json();
  } catch {
    throw new CompetitionError(
      "competition_invalid_payload",
      400,
      "Request body must be valid JSON",
    );
  }

  if (
    typeof payload !== "object" ||
    payload === null ||
    Array.isArray(payload) ||
    !("decision" in payload) ||
    ((payload as { decision?: unknown }).decision !== "cancel" &&
      (payload as { decision?: unknown }).decision !== "proceed")
  ) {
    throw new CompetitionError(
      "competition_invalid_payload",
      400,
      "decision must be either 'cancel' or 'proceed'",
    );
  }

  const body = payload as { decision: ParticipationDecision; categoryId?: unknown };
  return { decision: body.decision, requestedCategoryId: body.categoryId };
};

export async function POST(
  request: Request,
  context: { params: Promise<{ institutionSlug: string; competitionId: string }> },
): Promise<Response> {
  try {
    const session = await requireAuthenticatedSession();
    // Rule 16 — the decision acts on the calling user's own competition (mirrors
    // api/v1/institutions/[institutionSlug]/competitions/[competitionId]/publish/route.ts:25). A
    // decision rendered for Account A must not cancel Account B's competition.
    assertSessionMatchesExpectedUser(request, session);
    const { institutionSlug, competitionId } = await context.params;
    await assertCompetitionInInstitution(institutionSlug.trim().toLowerCase(), competitionId);
    const { decision, requestedCategoryId } = await parseDecisionBody(request);
    // The owner is checked before the cabang is read, so a refusal tells a caller who is not the
    // owner nothing about the competition's cabang.
    await assertCompetitionAccess(session.user.id, competitionId, "admin");
    const target = await resolveParticipationTarget(competitionId, requestedCategoryId);
    if (target.kind === "cabang") {
      const cabangResult =
        decision === "cancel"
          ? await cancelCabangForInsufficientParticipation(
              session.user.id,
              competitionId,
              target.categoryId,
            )
          : await confirmCabangWillProceed(session.user.id, competitionId, target.categoryId);
      return NextResponse.json(cabangResult);
    }
    const result =
      decision === "cancel"
        ? await cancelCompetitionForInsufficientParticipation(session.user.id, competitionId)
        : await confirmCompetitionWillProceed(session.user.id, competitionId);
    return NextResponse.json(result);
  } catch (error) {
    if (error instanceof CompetitionError) return toCompetitionErrorResponse(error);
    return toAccessDeniedResponse(error);
  }
}
