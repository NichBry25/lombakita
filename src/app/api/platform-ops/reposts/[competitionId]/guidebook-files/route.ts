import { NextResponse } from "next/server";
import { requireSessionRole } from "@/server/auth/session";
import { attachGuidebookFile } from "@/server/reposts/repost-guidebook-upload";
import {
  assertRepostIdShaped,
  readRepostRequestBody,
  toRepostRouteErrorResponse,
} from "@/server/reposts/repost-route";

type RouteParams = { params: Promise<{ competitionId: string }> };

// POST: attach an uploaded guidebook file to the repost. platform_ops only. Body:
// { fileKey, fileName }.
export async function POST(request: Request, { params }: RouteParams): Promise<Response> {
  try {
    const session = await requireSessionRole(["platform_ops"]);
    const { competitionId } = await params;
    assertRepostIdShaped(competitionId);
    const body = (await readRepostRequestBody(request)) as {
      fileKey?: unknown;
      fileName?: unknown;
    } | null;
    const file = await attachGuidebookFile(
      { kind: "staff", userId: session.user.id },
      competitionId,
      { fileKey: body?.fileKey, fileName: body?.fileName },
    );
    return NextResponse.json({ file }, { status: 201 });
  } catch (error) {
    return toRepostRouteErrorResponse(error);
  }
}
