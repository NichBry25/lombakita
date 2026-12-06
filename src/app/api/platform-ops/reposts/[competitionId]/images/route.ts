import { NextResponse } from "next/server";
import { requireSessionRole } from "@/server/auth/session";
import { attachCompetitionImage } from "@/server/competitions/competition-image-service";
import {
  assertRepostIdShaped,
  readRepostRequestBody,
  toRepostRouteErrorResponse,
} from "@/server/reposts/repost-route";

type RouteParams = { params: Promise<{ competitionId: string }> };

// POST: attach an uploaded object as the last image. platform_ops only. Body: { fileKey }.
export async function POST(request: Request, { params }: RouteParams): Promise<Response> {
  try {
    const session = await requireSessionRole(["platform_ops"]);
    const { competitionId } = await params;
    assertRepostIdShaped(competitionId);
    const body = (await readRepostRequestBody(request)) as { fileKey?: unknown } | null;
    const image = await attachCompetitionImage(
      { kind: "staff", userId: session.user.id },
      competitionId,
      body?.fileKey,
    );
    return NextResponse.json({ image }, { status: 201 });
  } catch (error) {
    return toRepostRouteErrorResponse(error);
  }
}
