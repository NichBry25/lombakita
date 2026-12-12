import { NextResponse } from "next/server";
import { toAccessDeniedResponse } from "@/server/auth/access-core";
import { requireSessionRole } from "@/server/auth/session";
import { SubmissionError, toSubmissionErrorResponse } from "@/server/submissions/submission-core";
import { resolveSubmissionFileUrlForCandidate } from "@/server/submissions/submission-service";

type RouteContext = {
  params: Promise<{ competitionId: string; registrationId: string }>;
};

// Mints a short-lived link to the current submission of a registration the caller can access.
// Served inline only for a type the app renders safely, otherwise as a download. A read: no
// cross-session guard, and no audit row, unlike the host's view.
export async function GET(request: Request, context: RouteContext): Promise<Response> {
  try {
    const session = await requireSessionRole(["candidate"]);
    const { competitionId, registrationId } = await context.params;

    const requested = new URL(request.url).searchParams.get("disposition");
    const disposition = requested === "attachment" ? "attachment" : "inline";

    const result = await resolveSubmissionFileUrlForCandidate(
      competitionId,
      registrationId,
      session.user.id,
      disposition,
    );
    return NextResponse.json(result);
  } catch (error) {
    if (error instanceof SubmissionError) return toSubmissionErrorResponse(error);
    return toAccessDeniedResponse(error);
  }
}
