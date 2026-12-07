import { NextResponse } from "next/server";
import { requireSessionRole } from "@/server/auth/session";
import { reorderCompetitionImages } from "@/server/competitions/competition-image-service";
import {
  assertRepostIdShaped,
  readRepostRequestBody,
  toRepostRouteErrorResponse,
} from "@/server/reposts/repost-route";

type RouteParams = { params: Promise<{ competitionId: string }> };

// PUT: store the full order of the images. platform_ops only. Body: { imageIds } naming every image once.
export async function PUT(request: Request, { params }: RouteParams): Promise<Response> {
  try {
    const session = await requireSessionRole(["platform_ops"]);
    const { competitionId } = await params;
    assertRepostIdShaped(competitionId);
    const body = (await readRepostRequestBody(request)) as { imageIds?: unknown } | null;
    const images = await reorderCompetitionImages(
      { kind: "staff", userId: session.user.id },
      competitionId,
      body?.imageIds,
    );
    return NextResponse.json({ images }, { status: 200 });
  } catch (error) {
    return toRepostRouteErrorResponse(error);
  }
}
