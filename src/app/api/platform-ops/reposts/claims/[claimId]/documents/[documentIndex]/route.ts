import { NextResponse } from "next/server";
import { requireSessionRole } from "@/server/auth/session";
import { assertClaimIdShaped } from "@/server/reposts/repost-claim-service";
import {
  createClaimDocumentReadUrl,
  readClaimDocumentIndex,
} from "@/server/reposts/repost-claim-staff-service";
import { toRepostRouteErrorResponse } from "@/server/reposts/repost-route";

type RouteParams = { params: Promise<{ claimId: string; documentIndex: string }> };

// GET: a short-lived address to read one document of a claim from, and the only way to reach one.
// platform_ops only. Staff read another account's data, so the Rule 16 guard does not apply.
export async function GET(_request: Request, { params }: RouteParams): Promise<Response> {
  try {
    const session = await requireSessionRole(["platform_ops"]);
    const { claimId, documentIndex } = await params;
    assertClaimIdShaped(claimId);
    const index = readClaimDocumentIndex(documentIndex);
    const { url } = await createClaimDocumentReadUrl(session.user.id, claimId, index);
    return NextResponse.json({ url });
  } catch (error) {
    return toRepostRouteErrorResponse(error);
  }
}
