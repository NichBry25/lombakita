import { NextResponse } from "next/server";
import { toAccessDeniedResponse } from "@/server/auth/access-core";
import { extractClientIp } from "@/server/auth/client-ip";
import { PUBLIC_COMPETITION_READ_IP_LIMIT } from "@/server/auth/rate-limit-constants";
import { checkClientIpBound, rateLimitedResponse } from "@/server/auth/rate-limit-response";
import { readOpenCompetition } from "@/server/open-api/open-competitions";

type RouteParams = { params: Promise<{ institutionSlug: string; slug: string }> };

// GET: one public competition for programs, by the two slugs a search result carries. No session and
// no cookie is read, so the answer is always the signed-out one.
export async function GET(request: Request, { params }: RouteParams): Promise<Response> {
  const clientIp = extractClientIp((name) => request.headers.get(name));
  const ipRate = await checkClientIpBound(clientIp, PUBLIC_COMPETITION_READ_IP_LIMIT);
  if (!ipRate.allowed) return rateLimitedResponse(ipRate.retryAfterSeconds);

  try {
    const { institutionSlug, slug } = await params;
    const competition = await readOpenCompetition(institutionSlug, slug);
    if (!competition) {
      return NextResponse.json(
        { error: { code: "competition_not_found", message: "Lomba tidak ditemukan." } },
        { status: 404 },
      );
    }
    return NextResponse.json(competition);
  } catch (error) {
    return toAccessDeniedResponse(error);
  }
}
