import { NextResponse } from "next/server";
import { requireAuthenticatedSession } from "@/server/auth/session";
import { requireAdminInstitutionBySlug } from "@/server/institution-members/member-service";
import { getDb } from "@/server/db/client";
import {
  assertSessionMatchesExpectedUser,
  toAccessDeniedResponse,
} from "@/server/auth/access-core";
import {
  ParticipantRemovalError,
  parseRemovalRequestBody,
  toParticipantRemovalErrorResponse,
} from "@/server/participants/participant-removal-core";
import { removeParticipant } from "@/server/participants/participant-removal-service";

// A host removes one participant, one team member or a whole team, with a reason.
//
// Organizer tooling acting on another user's registration. The removal is recorded under the
// caller's account, so a page drawn for another account removes nobody.
export async function POST(
  request: Request,
  context: {
    params: Promise<{ institutionSlug: string; competitionId: string; registrationId: string }>;
  },
) {
  try {
    const session = await requireAuthenticatedSession();
    assertSessionMatchesExpectedUser(request, session);
    const { institutionSlug, competitionId, registrationId } = await context.params;
    const db = getDb();
    const { institutionId } = await requireAdminInstitutionBySlug(
      session.user.id,
      institutionSlug,
      db,
    );

    const body = await request.json().catch(() => null);
    const input = parseRemovalRequestBody(body);

    const removed = await removeParticipant(
      {
        actorUserId: session.user.id,
        institutionId,
        competitionId,
        registrationId,
        reason: input.reason,
        confirmWholeTeam: input.confirmWholeTeam,
        newCaptainUserId: input.newCaptainUserId,
        now: new Date(),
      },
      db,
    );

    return NextResponse.json(removed, { status: 200 });
  } catch (error) {
    if (error instanceof ParticipantRemovalError) {
      return toParticipantRemovalErrorResponse(error);
    }
    return toAccessDeniedResponse(error);
  }
}
