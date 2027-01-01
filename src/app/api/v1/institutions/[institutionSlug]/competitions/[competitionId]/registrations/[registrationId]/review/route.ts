import { NextResponse } from "next/server";
import { requireAuthenticatedSession } from "@/server/auth/session";
import { requireAdminInstitutionBySlug } from "@/server/institution-members/member-service";
import { getDb } from "@/server/db/client";
import {
  assertSessionMatchesExpectedUser,
  toAccessDeniedResponse,
} from "@/server/auth/access-core";
import {
  ReviewError,
  toReviewErrorResponse,
  parseReviewUpdatePayload,
  updateRegistrationReview,
} from "@/server/participants/review-service";

// Institution-internal review update. Admin tooling acting on another user's registration. The
// institution_member exclusion is enforced by requireAdminInstitutionBySlug. The change is recorded
// under the caller's account, so a page drawn for another account changes nothing.
export async function PATCH(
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
    const { institutionId, actorMembershipId } = await requireAdminInstitutionBySlug(
      session.user.id,
      institutionSlug,
      db,
    );

    const body = await request.json().catch(() => null);
    const patch = parseReviewUpdatePayload(body);

    const result = await updateRegistrationReview(
      institutionId,
      competitionId,
      registrationId,
      patch,
      session.user.id,
      actorMembershipId,
      db,
    );

    return NextResponse.json(result);
  } catch (error) {
    if (error instanceof ReviewError) {
      return toReviewErrorResponse(error);
    }
    return toAccessDeniedResponse(error);
  }
}
