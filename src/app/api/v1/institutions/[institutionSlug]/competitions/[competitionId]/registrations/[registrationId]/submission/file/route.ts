import { NextResponse } from "next/server";
import { requireAuthenticatedSession } from "@/server/auth/session";
import { requireAdminInstitutionBySlug } from "@/server/institution-members/member-service";
import { getDb } from "@/server/db/client";
import {
  assertSessionMatchesExpectedUser,
  toAccessDeniedResponse,
} from "@/server/auth/access-core";
import {
  SubmissionFileError,
  resolveSubmissionFileUrlForInstitution,
  toSubmissionFileErrorResponse,
} from "@/server/participants/submission-file-service";

// Mints a short-lived presigned GET for the file a participant submitted, for an organizer who
// owns the competition.
//
// `inline` is a preference, not a command: the service honours it only for a content type this
// app will render in a tab, and forces an opaque attachment download otherwise. Submission
// uploads carry no magic-byte validation, so the served content type is never taken from the
// candidate's declaration without that gate.
//
// This access is audited in the service — the row is written before the URL is minted.
//
// The file is the participant's and institution membership authorizes the caller. The audit row
// names the caller's account, so a request from a page drawn for another account is refused.
export async function GET(
  request: Request,
  context: {
    params: Promise<{
      institutionSlug: string;
      competitionId: string;
      registrationId: string;
    }>;
  },
) {
  try {
    const session = await requireAuthenticatedSession();
    assertSessionMatchesExpectedUser(request, session);
    const { institutionSlug, competitionId, registrationId } = await context.params;
    const db = getDb();
    const { institutionId } = await requireAdminInstitutionBySlug(
      session.user.id,
      institutionSlug.trim().toLowerCase(),
      db,
    );

    const requested = new URL(request.url).searchParams.get("disposition");
    const disposition = requested === "attachment" ? "attachment" : "inline";

    const result = await resolveSubmissionFileUrlForInstitution(
      institutionId,
      session.user.id,
      competitionId,
      registrationId,
      disposition,
      db,
    );

    return NextResponse.json(result);
  } catch (error) {
    if (error instanceof SubmissionFileError) {
      return toSubmissionFileErrorResponse(error);
    }
    return toAccessDeniedResponse(error);
  }
}
