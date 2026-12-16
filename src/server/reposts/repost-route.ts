import { NextResponse } from "next/server";
import { isRepostIdShaped } from "@/lib/reposts/repost-id";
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

/**
 * The "Posting sebagai" choice of a body: undefined when the body does not carry it, null for the
 * house workspace, else the id of the workspace to post as. The service decides whether the poster
 * may.
 */
export const readPostAsInstitutionId = (body: unknown): string | null | undefined => {
  if (typeof body !== "object" || body === null) return undefined;
  if (!("postAsInstitutionId" in body)) return undefined;
  const value = (body as Record<string, unknown>).postAsInstitutionId;
  if (value === undefined) return undefined;
  if (value === null || value === "") return null;
  if (typeof value === "string") return value;
  throw invalidRepostValue("postAsInstitutionId", "Institusi tidak valid.");
};

export const toRepostSummary = (row: RepostRow) => ({
  id: row.id,
  slug: row.slug,
  status: row.status,
  publishedAt: row.publishedAt,
  takenDownAt: row.takenDownAt,
});

const repostNotFoundError = (): RepostError =>
  new RepostError("repost_not_found", 404, "Repost tidak ditemukan.");

/** Answers not found before any database call when the id in the address is not shaped as an id. */
export const assertRepostIdShaped = (competitionId: string): void => {
  if (!isRepostIdShaped(competitionId)) throw repostNotFoundError();
};

export const assertRepostImageIdShaped = (imageId: string): void => {
  if (isRepostIdShaped(imageId)) return;
  throw new RepostError("repost_image_not_found", 404, "Gambar tidak ditemukan.");
};
