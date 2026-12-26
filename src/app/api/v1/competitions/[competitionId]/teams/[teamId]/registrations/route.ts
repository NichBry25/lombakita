import { NextResponse } from "next/server";
import {
  assertSessionMatchesExpectedUser,
  toAccessDeniedResponse,
} from "@/server/auth/access-core";
import { requireSessionRole } from "@/server/auth/session";
import { readRegistrationRequestBody } from "@/server/registrations/registration-core";
import {
  RegistrationPaymentError,
  toRegistrationPaymentErrorResponse,
} from "@/server/registrations/registration-payment-core";
import { assertRegistrationRequestAllowed } from "@/server/registrations/registration-rate-limit";
import { TeamError, toTeamErrorResponse } from "@/server/teams/team-core";
import {
  cancelTeamRegistration,
  submitTeamRegistration,
} from "@/server/teams/team-registration-service";

type RouteContext = { params: Promise<{ competitionId: string; teamId: string }> };

type TeamRegistration = Awaited<ReturnType<typeof submitTeamRegistration>>;

// The captain is told how many registrations the request touched, and no account id.
const toRegistrationAnswer = ({ teamId, status, registrations }: TeamRegistration) => ({
  teamId,
  status,
  registrationCount: registrations.length,
});

// POST submits the team for the competition. Captain-only; gates enforced by the
// service. Auth + role=candidate runs before any DB read; non-candidates receive 403.
export async function POST(request: Request, context: RouteContext): Promise<Response> {
  try {
    const session = await requireSessionRole(["candidate"]);
    assertSessionMatchesExpectedUser(request, session);
    const limited = await assertRegistrationRequestAllowed(session.user.id);
    if (limited) return limited;
    const { competitionId, teamId } = await context.params;
    const { expectedFeeAmount } = await readRegistrationRequestBody(request);
    const result = await submitTeamRegistration(
      session.user.id,
      competitionId,
      teamId,
      undefined,
      undefined,
      expectedFeeAmount,
    );
    return NextResponse.json({ registration: toRegistrationAnswer(result) }, { status: 201 });
  } catch (error) {
    if (error instanceof TeamError) return toTeamErrorResponse(error);
    if (error instanceof RegistrationPaymentError) return toRegistrationPaymentErrorResponse(error);
    return toAccessDeniedResponse(error);
  }
}

// DELETE reverts a submitted team back to forming and cancels its registrations.
// Captain-only. The cancellation policy (allow toggle, cutoff, required reason) is enforced in
// the service. The
// optional JSON body carries the required cancellationReason; structural shape is validated here,
// the required-and-length business rule lives in the service after the captain + status gates.
export async function DELETE(request: Request, context: RouteContext): Promise<Response> {
  try {
    const session = await requireSessionRole(["candidate"]);
    assertSessionMatchesExpectedUser(request, session);
    const { competitionId, teamId } = await context.params;

    let cancellationReason: string | null = null;
    if ((request.headers.get("content-type") ?? "").includes("application/json")) {
      let body: unknown;
      try {
        body = await request.json();
      } catch {
        throw new TeamError("team_invalid_payload", "Request body must be valid JSON");
      }
      if (body && typeof body === "object" && !Array.isArray(body)) {
        const raw = (body as { cancellationReason?: unknown }).cancellationReason;
        if (typeof raw === "string") {
          const trimmed = raw.trim();
          cancellationReason = trimmed.length === 0 ? null : trimmed;
        }
      }
    }

    const result = await cancelTeamRegistration(
      session.user.id,
      competitionId,
      teamId,
      cancellationReason,
    );
    return NextResponse.json({ registration: toRegistrationAnswer(result) });
  } catch (error) {
    if (error instanceof TeamError) return toTeamErrorResponse(error);
    return toAccessDeniedResponse(error);
  }
}
