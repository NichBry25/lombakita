import { NextResponse } from "next/server";
import { APP_ROLES } from "@/lib/access/roles";
import { assertSessionMatchesExpectedUser } from "@/server/auth/access-core";
import { requireSessionRole } from "@/server/auth/session";
import { parseReadingBody } from "@/server/reposts/repost-reading-request";
import { readRepostForProposal } from "@/server/reposts/repost-reading-service";
import {
  assertRepostIdShaped,
  readRepostRequestBody,
  toRepostRouteErrorResponse,
} from "@/server/reposts/repost-route";

type RouteParams = { params: Promise<{ competitionId: string }> };

// The model request may wait 60 seconds and the document read 30, so the function is allowed 120.
export const maxDuration = 120;

// POST: the poster gets a proposal for the form, read from the caption, the stored poster images,
// an optional document and an optional organiser website page by the outside reader. Any signed-in
// account may call it and the service refuses everyone who may not edit the repost. Body:
// { caption?, documentKey?, guidebookFiles?: { fileId, cabangTitle }[], websiteUrl? }. Writes
// nothing to the repost and keeps neither the caption, the document nor the page. The Rule 16
// session match applies.
export async function POST(request: Request, { params }: RouteParams): Promise<Response> {
  try {
    const session = await requireSessionRole(APP_ROLES);
    assertSessionMatchesExpectedUser(request, session);
    const { competitionId } = await params;
    assertRepostIdShaped(competitionId);
    const body = parseReadingBody(await readRepostRequestBody(request));
    const editor = { userId: session.user.id, role: session.user.role };
    const reading = await readRepostForProposal({ kind: "poster", editor }, competitionId, body);
    return NextResponse.json(reading, { status: 200 });
  } catch (error) {
    return toRepostRouteErrorResponse(error);
  }
}
