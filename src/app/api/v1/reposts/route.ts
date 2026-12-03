import { NextResponse } from "next/server";
import { APP_ROLES } from "@/lib/access/roles";
import { assertSessionMatchesExpectedUser } from "@/server/auth/access-core";
import { requireSessionRole } from "@/server/auth/session";
import { invalidRepostValue } from "@/server/reposts/repost-error";
import { parseRepostInput } from "@/server/reposts/repost-fields";
import { createManualRepostDraft } from "@/server/reposts/repost-manual-service";
import {
  readRepostRequestBody,
  toRepostRouteErrorResponse,
  toRepostSummary,
} from "@/server/reposts/repost-route";

// Absent or null means the house workspace. A string names the workspace to post as, and the service
// decides whether the poster may.
const readPostAsInstitutionId = (body: unknown): string | null => {
  if (typeof body !== "object" || body === null) return null;
  const value = (body as Record<string, unknown>).postAsInstitutionId;
  if (value === undefined || value === null) return null;
  if (typeof value === "string") return value;
  throw invalidRepostValue("postAsInstitutionId", "Ruang kerja tidak valid.");
};

// POST: any signed-in account with a confirmed email starts a repost draft, in the house workspace or
// as a trusted workspace it runs. The fields are all optional, because a draft may be saved empty.
// The poster acts on their own data, so the Rule 16 session match applies.
export async function POST(request: Request): Promise<Response> {
  try {
    const session = await requireSessionRole(APP_ROLES);
    assertSessionMatchesExpectedUser(request, session);
    const body = await readRepostRequestBody(request);
    const postAsInstitutionId = readPostAsInstitutionId(body);
    const input = parseRepostInput(body);
    const poster = { userId: session.user.id, role: session.user.role };
    const repost = await createManualRepostDraft(poster, input, postAsInstitutionId);
    return NextResponse.json({ repost: toRepostSummary(repost) }, { status: 201 });
  } catch (error) {
    return toRepostRouteErrorResponse(error);
  }
}
