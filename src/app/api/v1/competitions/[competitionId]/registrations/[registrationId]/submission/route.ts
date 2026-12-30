import { NextResponse } from "next/server";
import {
  assertSessionMatchesExpectedUser,
  toAccessDeniedResponse,
} from "@/server/auth/access-core";
import { requireSessionRole } from "@/server/auth/session";
import {
  parseSubmissionDescriptionEdit,
  parseSubmissionFileMetadata,
  SubmissionError,
  toCandidateSubmission,
  toSubmissionErrorResponse,
} from "@/server/submissions/submission-core";
import {
  createOrReplaceSubmission,
  getSubmission,
  updateSubmissionDescription,
} from "@/server/submissions/submission-service";

type RouteContext = {
  params: Promise<{ competitionId: string; registrationId: string }>;
};

// GET — current submission for a registration the caller can access. Returns
// { submission: CandidateSubmission | null }. 404 when the access resolver returns null (missing
// registration, cross-competition IDOR, or caller not authorized).
export async function GET(_request: Request, context: RouteContext): Promise<Response> {
  try {
    const session = await requireSessionRole(["candidate"]);
    const { competitionId, registrationId } = await context.params;
    const submission = await getSubmission(competitionId, registrationId, session.user.id);
    const answer = submission === null ? null : toCandidateSubmission(submission);
    return NextResponse.json({ submission: answer });
  } catch (error) {
    if (error instanceof SubmissionError) return toSubmissionErrorResponse(error);
    return toAccessDeniedResponse(error);
  }
}

// PUT — record (create) or replace submission metadata after the file is uploaded to R2.
// Body: { fileKey, fileName, fileSizeBytes?, description?, shownDescription? }. The stored content type is derived from the
// filename and confirmed against the object's magic bytes — a declared MIME is not accepted.
// A body without a description leaves the text of the entry as it is. A body with one, where null
// clears it, also names shownDescription, the text the page showed or null.
export async function PUT(request: Request, context: RouteContext): Promise<Response> {
  try {
    const session = await requireSessionRole(["candidate"]);
    assertSessionMatchesExpectedUser(request, session);
    const { competitionId, registrationId } = await context.params;

    let payload: unknown;
    try {
      payload = await request.json();
    } catch {
      throw new SubmissionError("submission_invalid_payload", "Request body must be valid JSON");
    }

    const parsed = parseSubmissionFileMetadata(payload);
    if (parsed instanceof SubmissionError) {
      throw parsed;
    }

    const submission = await createOrReplaceSubmission(
      competitionId,
      registrationId,
      session.user.id,
      parsed,
    );
    return NextResponse.json({ submission: toCandidateSubmission(submission) });
  } catch (error) {
    if (error instanceof SubmissionError) return toSubmissionErrorResponse(error);
    return toAccessDeniedResponse(error);
  }
}

// PATCH: edit the description of the current submission until the window closes. Body:
// { description: string | null, version, submittedAt, shownDescription: string | null }, where the last
// three are of the submission the page showed.
export async function PATCH(request: Request, context: RouteContext): Promise<Response> {
  try {
    const session = await requireSessionRole(["candidate"]);
    assertSessionMatchesExpectedUser(request, session);
    const { competitionId, registrationId } = await context.params;

    let payload: unknown;
    try {
      payload = await request.json();
    } catch {
      throw new SubmissionError("submission_invalid_payload", "Request body must be valid JSON");
    }

    const edit = parseSubmissionDescriptionEdit(payload);
    if (edit instanceof SubmissionError) {
      throw edit;
    }

    const submission = await updateSubmissionDescription(
      competitionId,
      registrationId,
      session.user.id,
      edit,
    );
    return NextResponse.json({ submission: toCandidateSubmission(submission) });
  } catch (error) {
    if (error instanceof SubmissionError) return toSubmissionErrorResponse(error);
    return toAccessDeniedResponse(error);
  }
}
