import { NextResponse } from "next/server";
import { requireAuthenticatedSession } from "@/server/auth/session";
import { requireAdminInstitutionBySlug } from "@/server/institution-members/member-service";
import { getDb } from "@/server/db/client";
import { toAccessDeniedResponse } from "@/server/auth/access-core";
import {
  ParticipantRemovalError,
  toParticipantRemovalErrorResponse,
} from "@/server/participants/participant-removal-core";
import { undoParticipantRemoval } from "@/server/participants/participant-removal-service";

// A host takes back the newest removal that holds this registration. The body is empty: the
// registration in the path names the removal, and the undo restores its whole group.
//
// Organizer tooling acting on another user's registration — Rule #16's cross-session guard is
// deliberately not applied.
export async function POST(
  _request: Request,
  context: {
    params: Promise<{ institutionSlug: string; competitionId: string; registrationId: string }>;
  },
) {
  try {
    const session = await requireAuthenticatedSession();
    const { institutionSlug, competitionId, registrationId } = await context.params;
    const db = getDb();
    const { institutionId } = await requireAdminInstitutionBySlug(
      session.user.id,
      institutionSlug,
      db,
    );

    const restored = await undoParticipantRemoval(
      {
        actorUserId: session.user.id,
        institutionId,
        competitionId,
        registrationId,
        now: new Date(),
      },
      db,
    );

    return NextResponse.json(restored, { status: 200 });
  } catch (error) {
    if (error instanceof ParticipantRemovalError) {
      return toParticipantRemovalErrorResponse(error);
    }
    return toAccessDeniedResponse(error);
  }
}
