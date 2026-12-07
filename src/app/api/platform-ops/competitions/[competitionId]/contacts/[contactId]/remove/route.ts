import { NextResponse } from "next/server";
import { OperatorActorError } from "@/server/platform-ops/operator-actor";
import { toAccessDeniedResponse } from "@/server/auth/access-core";
import { requireSessionRole } from "@/server/auth/session";
import {
  CompetitionError,
  toCompetitionErrorResponse,
} from "@/server/competitions/competition-core";
import { removeHostedContactAsStaff } from "@/server/competitions/competition-contacts-service";

type RouteParams = { params: Promise<{ competitionId: string; contactId: string }> };

// POST: staff remove one contact person of a hosted competition. platform_ops only, with the MFA
// the role gate enforces. Staff act on another account's data, so the Rule 16 guard does not apply.
export async function POST(_request: Request, { params }: RouteParams): Promise<Response> {
  try {
    const session = await requireSessionRole(["platform_ops"]);
    const { competitionId, contactId } = await params;
    await removeHostedContactAsStaff(session.user.id, competitionId, contactId);
    return NextResponse.json({ competitionId, contactId }, { status: 200 });
  } catch (error) {
    if (error instanceof CompetitionError) return toCompetitionErrorResponse(error);
    if (error instanceof OperatorActorError) {
      return NextResponse.json(
        { error: { code: error.code, message: error.message } },
        { status: error.status },
      );
    }
    return toAccessDeniedResponse(error);
  }
}
