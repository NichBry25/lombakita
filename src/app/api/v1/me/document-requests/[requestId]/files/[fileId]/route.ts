import { NextResponse } from "next/server";
import { requireSessionRole } from "@/server/auth/session";
import {
  assertSessionMatchesExpectedUser,
  toAccessDeniedResponse,
} from "@/server/auth/access-core";
import {
  RegistrationDocumentError,
  toRegistrationDocumentErrorResponse,
} from "@/server/registration-documents/registration-document-core";
import {
  deleteRequestDocumentFile,
  resolveRequestFileUrlForCandidate,
} from "@/server/registration-documents/registration-document-service";

// Mints a short-lived link to one file of a request the caller may act on: their own, or a
// once-per-team request of their live team. A read: no cross-session guard, and no audit row,
// unlike the host's view.
export async function GET(
  request: Request,
  context: { params: Promise<{ requestId: string; fileId: string }> },
) {
  try {
    const session = await requireSessionRole(["candidate"]);
    const { requestId, fileId } = await context.params;

    const requested = new URL(request.url).searchParams.get("disposition");
    const disposition = requested === "attachment" ? "attachment" : "inline";

    const result = await resolveRequestFileUrlForCandidate(
      session.user.id,
      requestId,
      fileId,
      disposition,
    );
    return NextResponse.json(result);
  } catch (error) {
    if (error instanceof RegistrationDocumentError) {
      return toRegistrationDocumentErrorResponse(error);
    }
    return toAccessDeniedResponse(error);
  }
}

// Removes one attached file from a request the caller may act on: their own, or a once-per-team
// request of their live team, whoever uploaded the file. Refused after a closing rejection, where
// the file is the evidence the refusal rests on.
//
// Acts on the caller's OWN data, so Rule #16's cross-session guard applies.
export async function DELETE(
  request: Request,
  context: { params: Promise<{ requestId: string; fileId: string }> },
) {
  try {
    const session = await requireSessionRole(["candidate"]);
    assertSessionMatchesExpectedUser(request, session);

    const { fileId } = await context.params;
    await deleteRequestDocumentFile(session.user.id, fileId);

    return NextResponse.json({ ok: true });
  } catch (error) {
    if (error instanceof RegistrationDocumentError) {
      return toRegistrationDocumentErrorResponse(error);
    }
    return toAccessDeniedResponse(error);
  }
}
