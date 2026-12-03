import { NextResponse } from "next/server";
import { requireSessionRole } from "@/server/auth/session";
import { assertClaimIdShaped } from "@/server/reposts/repost-claim-service";
import { decideClaimAsStaff } from "@/server/reposts/repost-claim-staff-service";
import { readRepostRequestBody, toRepostRouteErrorResponse } from "@/server/reposts/repost-route";

type RouteParams = { params: Promise<{ claimId: string }> };

// POST: staff decide one claim: approve, refuse, keep the first claim of a dispute, or overturn it.
// platform_ops only. Staff act on another account's data, so the Rule 16 guard does not apply.
// Body: { action, note, corrections } as the service parses it.
export async function POST(request: Request, { params }: RouteParams): Promise<Response> {
  try {
    const session = await requireSessionRole(["platform_ops"]);
    const { claimId } = await params;
    assertClaimIdShaped(claimId);
    const body = await readRepostRequestBody(request);
    const decided = await decideClaimAsStaff(session.user.id, claimId, body);
    return NextResponse.json({ claim: decided }, { status: 200 });
  } catch (error) {
    return toRepostRouteErrorResponse(error);
  }
}
