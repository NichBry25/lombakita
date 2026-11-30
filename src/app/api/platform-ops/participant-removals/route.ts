import { NextResponse } from "next/server";
import { OperatorActorError } from "@/server/platform-ops/operator-actor";
import { toAccessDeniedResponse } from "@/server/auth/access-core";
import { requireSessionRole } from "@/server/auth/session";
import { listParticipantRemovals } from "@/server/participants/participant-removal-service";

// GET: the log of every host removal of a participant, newest first. platform_ops only, with the MFA
// the role gate enforces. It reads only and acts on no account, so it carries no Rule 16 guard.
export async function GET(): Promise<Response> {
  try {
    await requireSessionRole(["platform_ops"]);
    const removals = await listParticipantRemovals();
    return NextResponse.json({ removals });
  } catch (error) {
    if (error instanceof OperatorActorError) {
      return NextResponse.json(
        { error: { code: error.code, message: error.message } },
        { status: error.status },
      );
    }
    return toAccessDeniedResponse(error);
  }
}
