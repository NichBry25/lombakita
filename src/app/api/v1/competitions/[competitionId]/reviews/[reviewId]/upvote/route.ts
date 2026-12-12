import { NextResponse } from "next/server";
import {
  assertSessionMatchesExpectedUser,
  toAccessDeniedResponse,
} from "@/server/auth/access-core";
import { requireAuthenticatedSession } from "@/server/auth/session";
import {
  CompetitionReviewError,
  toCompetitionReviewErrorResponse,
} from "@/server/competitions/competition-reviews-core";
import {
  addReviewUpvote,
  removeReviewUpvote,
} from "@/server/competitions/competition-review-upvotes-service";

type RouteContext = { params: Promise<{ competitionId: string; reviewId: string }> };

// Any signed-in account may upvote, so the gate is the session and not a role. The upvoter acts on their own account, so the Rule 16 header check runs right after the gate.
export async function PUT(request: Request, context: RouteContext): Promise<Response> {
  try {
    const session = await requireAuthenticatedSession();
    assertSessionMatchesExpectedUser(request, session);
    const { competitionId, reviewId } = await context.params;
    await addReviewUpvote(session.user.id, competitionId, reviewId);
    return NextResponse.json({ upvoted: true });
  } catch (error) {
    if (error instanceof CompetitionReviewError) return toCompetitionReviewErrorResponse(error);
    return toAccessDeniedResponse(error);
  }
}

export async function DELETE(request: Request, context: RouteContext): Promise<Response> {
  try {
    const session = await requireAuthenticatedSession();
    assertSessionMatchesExpectedUser(request, session);
    const { competitionId, reviewId } = await context.params;
    await removeReviewUpvote(session.user.id, competitionId, reviewId);
    return NextResponse.json({ upvoted: false });
  } catch (error) {
    if (error instanceof CompetitionReviewError) return toCompetitionReviewErrorResponse(error);
    return toAccessDeniedResponse(error);
  }
}
