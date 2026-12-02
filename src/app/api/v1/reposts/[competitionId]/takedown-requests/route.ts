import { NextResponse } from "next/server";
import { extractClientIp } from "@/server/auth/client-ip";
import {
  REPOST_TAKEDOWN_REQUEST_COMPETITION_LIMIT,
  REPOST_TAKEDOWN_REQUEST_IP_LIMIT,
} from "@/server/auth/rate-limit-constants";
import {
  checkClientIpBound,
  checkOptionalBound,
  rateLimitedResponse,
} from "@/server/auth/rate-limit-response";
import {
  assertRepostIdShaped,
  readRepostRequestBody,
  toRepostRouteErrorResponse,
} from "@/server/reposts/repost-route";
import { createTakedownRequest } from "@/server/reposts/repost-takedown-request-service";

type RouteParams = { params: Promise<{ competitionId: string }> };

// POST: anyone asks for a repost, or their own contact on it, to be removed. No session is needed,
// because the requester is an organiser or a named contact who may hold no account. The Rule 16
// guard does not apply either: the request acts on no account. Both bounds fail open when Redis is
// down, as the sign-up bounds do, and the internet address is counted and never stored.
export async function POST(request: Request, { params }: RouteParams): Promise<Response> {
  const clientIp = extractClientIp((name) => request.headers.get(name));
  const ipRate = await checkClientIpBound(clientIp, REPOST_TAKEDOWN_REQUEST_IP_LIMIT);
  if (!ipRate.allowed) return rateLimitedResponse(ipRate.retryAfterSeconds);

  try {
    const { competitionId } = await params;
    assertRepostIdShaped(competitionId);
    const competitionRate = await checkOptionalBound(
      competitionId,
      REPOST_TAKEDOWN_REQUEST_COMPETITION_LIMIT,
    );
    if (!competitionRate.allowed) return rateLimitedResponse(competitionRate.retryAfterSeconds);

    const body = await readRepostRequestBody(request);
    const created = await createTakedownRequest(competitionId, body);
    return NextResponse.json({ id: created.id }, { status: 201 });
  } catch (error) {
    return toRepostRouteErrorResponse(error);
  }
}
