import { NextResponse } from "next/server";
import { requireSessionRole } from "@/server/auth/session";
import { removeCompetitionImage } from "@/server/competitions/competition-image-service";
import {
  assertRepostIdShaped,
  assertRepostImageIdShaped,
  toRepostRouteErrorResponse,
} from "@/server/reposts/repost-route";

type RouteParams = { params: Promise<{ competitionId: string; imageId: string }> };

// DELETE: remove one image and close the gap in the order. platform_ops only.
export async function DELETE(_request: Request, { params }: RouteParams): Promise<Response> {
  try {
    const session = await requireSessionRole(["platform_ops"]);
    const { competitionId, imageId } = await params;
    assertRepostIdShaped(competitionId);
    assertRepostImageIdShaped(imageId);
    await removeCompetitionImage(
      { kind: "staff", userId: session.user.id },
      competitionId,
      imageId,
    );
    return NextResponse.json({ ok: true }, { status: 200 });
  } catch (error) {
    return toRepostRouteErrorResponse(error);
  }
}
