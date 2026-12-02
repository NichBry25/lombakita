import { NextResponse } from "next/server";
import { toAccessDeniedResponse } from "@/server/auth/access-core";
import { OperatorActorError } from "@/server/platform-ops/operator-actor";
import {
  invalidRepostValue,
  RepostError,
  toRepostErrorResponse,
} from "@/server/reposts/repost-error";
import type { RepostRow } from "@/server/reposts/repost-fields";

/** The refusal of a repost route: the repost codes, the operator codes, then the access codes. */
export const toRepostRouteErrorResponse = (error: unknown): Response => {
  if (error instanceof RepostError) return toRepostErrorResponse(error);
  if (error instanceof OperatorActorError) {
    return NextResponse.json(
      { error: { code: error.code, message: error.message } },
      { status: error.status },
    );
  }
  return toAccessDeniedResponse(error);
};

/** The JSON body of a request. An empty body reads as an empty object. */
export const readRepostRequestBody = async (request: Request): Promise<unknown> => {
  const text = await request.text();
  if (text.trim() === "") return {};
  try {
    return JSON.parse(text);
  } catch {
    throw invalidRepostValue("body", "Isi permintaan bukan JSON yang valid.");
  }
};

export const toRepostSummary = (row: RepostRow) => ({
  id: row.id,
  slug: row.slug,
  status: row.status,
  publishedAt: row.publishedAt,
  takenDownAt: row.takenDownAt,
});
