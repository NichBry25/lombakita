import { NextResponse } from "next/server";
import { APP_ROLES } from "@/lib/access/roles";
import { assertSessionMatchesExpectedUser } from "@/server/auth/access-core";
import { requireSessionRole } from "@/server/auth/session";
import {
  CompetitionError,
  toCompetitionErrorResponse,
} from "@/server/competitions/competition-core";
import { readHostedCompetitionForProposal } from "@/server/competitions/hosted-reading-service";
import { parseReadingBody } from "@/server/reposts/repost-reading-request";
import { readRepostRequestBody, toRepostRouteErrorResponse } from "@/server/reposts/repost-route";

type RouteParams = { params: Promise<{ competitionId: string }> };

// The model request may wait 60 seconds and the document read 30, so the function is allowed 120.
export const maxDuration = 120;

// POST: the host gets a proposal for the editor, read from the stored posters, an optional document
// and an optional website page by the outside reader. Any signed-in account may call it and the
// service refuses everyone who may not edit the competition. Body: { documentKey?, websiteUrl? }.
// Writes nothing to the competition and keeps neither the document nor the page. The Rule 16
// session match applies.
export async function POST(request: Request, { params }: RouteParams): Promise<Response> {
  try {
    const session = await requireSessionRole(APP_ROLES);
    assertSessionMatchesExpectedUser(request, session);
    const { competitionId } = await params;
    const body = parseReadingBody(await readRepostRequestBody(request));
    // DEC-0326: the role is the live one that requireSessionRole returned, never one from the token.
    const actor = { userId: session.user.id, role: session.user.role };
    const reading = await readHostedCompetitionForProposal(actor, competitionId, {
      documentKey: body.documentKey,
      websiteUrl: body.websiteUrl,
    });
    return NextResponse.json(reading, { status: 200 });
  } catch (error) {
    if (error instanceof CompetitionError) return toCompetitionErrorResponse(error);
    return toRepostRouteErrorResponse(error);
  }
}
