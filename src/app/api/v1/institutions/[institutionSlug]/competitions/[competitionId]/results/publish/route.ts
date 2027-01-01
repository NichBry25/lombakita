import { NextResponse } from "next/server";
import { requireAuthenticatedSession } from "@/server/auth/session";
import { requireAdminInstitutionBySlug } from "@/server/institution-members/member-service";
import { getDb } from "@/server/db/client";
import {
  assertSessionMatchesExpectedUser,
  toAccessDeniedResponse,
} from "@/server/auth/access-core";
import {
  ResultError,
  toResultErrorResponse,
  publishCabangResults,
} from "@/server/participants/result-service";
import { enqueueResultPublished } from "@/server/async/enqueue";
import { finishAfterResponse } from "@/server/async/finish-after-response";
import { logger } from "@/lib/logger";

type RouteContext = {
  params: Promise<{ institutionSlug: string; competitionId: string }>;
};

const CATEGORY_ID_REQUIRED_MESSAGE = "categoryId must be a non-empty string";

const readCategoryId = async (request: Request): Promise<string> => {
  const body: unknown = await request.json().catch(() => null);
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    throw new ResultError("result_invalid_payload", 400, CATEGORY_ID_REQUIRED_MESSAGE);
  }

  const categoryId = (body as Record<string, unknown>).categoryId;
  if (typeof categoryId !== "string" || categoryId.length === 0) {
    throw new ResultError("result_invalid_payload", 400, CATEGORY_ID_REQUIRED_MESSAGE);
  }

  return categoryId;
};

// POST publishes every draft result of one cabang. One result.published job is enqueued per entry
// after the commit, and an enqueue failure is logged and does not fail the response. The publish is
// recorded under the caller's account, so a page drawn for another account publishes nothing.
export async function POST(request: Request, context: RouteContext): Promise<Response> {
  try {
    const session = await requireAuthenticatedSession();
    assertSessionMatchesExpectedUser(request, session);
    const { institutionSlug, competitionId } = await context.params;
    const db = getDb();
    const { institutionId, actorMembershipId } = await requireAdminInstitutionBySlug(
      session.user.id,
      institutionSlug,
      db,
    );
    const categoryId = await readCategoryId(request);

    const { entries, skippedWithoutLabelCount, publishedAt } = await publishCabangResults(
      institutionId,
      competitionId,
      categoryId,
      session.user.id,
      actorMembershipId,
      db,
    );

    for (const entry of entries) {
      finishAfterResponse(
        enqueueResultPublished({
          registrationId: entry.registrationId,
          competitionId,
          teamId: entry.teamId ?? undefined,
          publishedAt,
        }).catch((err: unknown) => {
          logger.error("result.published.enqueue_failed", {
            registrationId: entry.registrationId,
            competitionId,
            teamId: entry.teamId,
            error: err instanceof Error ? err.message : String(err),
          });
        }),
      );
    }

    return NextResponse.json({ publishedCount: entries.length, skippedWithoutLabelCount });
  } catch (error) {
    if (error instanceof ResultError) return toResultErrorResponse(error);
    return toAccessDeniedResponse(error);
  }
}
