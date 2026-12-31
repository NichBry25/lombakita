import { NextResponse } from "next/server";
import { extractClientIp, UNKNOWN_CLIENT_IP } from "@/server/auth/client-ip";
import { rateLimitAddressOf } from "@/server/auth/rate-limit-address";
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
import {
  readTakedownRequestOnLiveRepost,
  storeTakedownRequest,
} from "@/server/reposts/repost-takedown-request-service";

type RouteParams = { params: Promise<{ competitionId: string }> };

// POST: anyone asks for a repost, or their own contact on it, to be removed. No session is needed,
// because the requester is an organiser or a named contact who may hold no account. The Rule 16
// guard does not apply either: the request acts on no account. Both bounds fail open when Redis is
// down, as the sign-up bounds do, and the internet address is counted in Redis for the bound's
// window and never written to the database. The per-competition bound is keyed by the competition
// and the internet address, so no Redis key holds an email and a refusal is the same whatever email
// asked. It is taken only for a request that parsed on a live repost, and it is skipped when the
// address is unknown, as the address bound is. A sender with a request already open gets the same
// 201 a new sender gets, so the answer does not reveal who has asked.
export async function POST(request: Request, { params }: RouteParams): Promise<Response> {
  const clientIp = extractClientIp((name) => request.headers.get(name));
  const ipRate = await checkClientIpBound(clientIp, REPOST_TAKEDOWN_REQUEST_IP_LIMIT);
  if (!ipRate.allowed) return rateLimitedResponse(ipRate.retryAfterSeconds);

  try {
    const { competitionId } = await params;
    assertRepostIdShaped(competitionId);
    const body = await readRepostRequestBody(request);
    const takedownRequest = await readTakedownRequestOnLiveRepost(competitionId, body);
    const competitionBoundSubject =
      clientIp === UNKNOWN_CLIENT_IP ? null : `${competitionId}:${rateLimitAddressOf(clientIp)}`;
    const competitionRate = await checkOptionalBound(
      competitionBoundSubject,
      REPOST_TAKEDOWN_REQUEST_COMPETITION_LIMIT,
    );
    if (!competitionRate.allowed) return rateLimitedResponse(competitionRate.retryAfterSeconds);

    const stored = await storeTakedownRequest(competitionId, takedownRequest);
    if (stored.kind === "daily_bound_reached") return rateLimitedResponse(stored.retryAfterSeconds);
    return NextResponse.json({ id: stored.id }, { status: 201 });
  } catch (error) {
    return toRepostRouteErrorResponse(error);
  }
}
