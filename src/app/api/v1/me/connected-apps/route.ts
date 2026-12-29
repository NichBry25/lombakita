import { NextResponse } from "next/server";
import {
  assertSessionMatchesExpectedUser,
  type AuthenticatedSession,
  toAccessDeniedResponse,
} from "@/server/auth/access-core";
import { assertExpectedUserNamed } from "@/server/auth/expected-user-named";
import { CONNECTED_APP_CONSENT_LIMIT } from "@/server/auth/rate-limit-constants";
import { checkOptionalBound, rateLimitedResponse } from "@/server/auth/rate-limit-response";
import { requireSessionRole } from "@/server/auth/session";
import {
  type AuthorizeRequest,
  buildReturnAddress,
  logRefusedAuthorizeAddress,
  readAuthorizeRequest,
} from "@/server/connected-apps/connected-app-authorize-request";
import {
  allowConnectedApp,
  reportUnavailableConnectedApps,
} from "@/server/connected-apps/connected-app-grant-service";

const refuse = (code: string, status: number): NextResponse =>
  NextResponse.json({ error: { code } }, { status, headers: { "Cache-Control": "no-store" } });

// Null for a body that holds no request this site accepts.
const readAcceptedRequest = async (request: Request): Promise<AuthorizeRequest | null> => {
  const body = (await request.json().catch(() => null)) as { query?: unknown } | null;
  if (typeof body?.query !== "string") return null;

  const reading = readAuthorizeRequest(new URLSearchParams(body.query));
  if (reading.status === "refused_address") logRefusedAuthorizeAddress(reading);
  return reading.status === "good" ? reading.request : null;
};

const allowAndAnswer = async (
  userId: string,
  sessionSignedInAt: Date,
  accepted: AuthorizeRequest,
): Promise<NextResponse> => {
  const { client, scopes, codeChallenge, state } = accepted;
  const result = await allowConnectedApp({
    userId,
    client,
    scopes,
    codeChallenge,
    sessionSignedInAt,
  });
  if (result.status === "refused") return refuse("forbidden", 403);

  const redirectTo = buildReturnAddress(client, { code: result.code }, state);
  return NextResponse.json({ redirectTo }, { headers: { "Cache-Control": "no-store" } });
};

export async function POST(request: Request) {
  let session: AuthenticatedSession;
  try {
    session = await requireSessionRole(["candidate", "recruiter"]);
    assertExpectedUserNamed(request);
    assertSessionMatchesExpectedUser(request, session);
  } catch (error) {
    return toAccessDeniedResponse(error);
  }

  const rate = await checkOptionalBound(session.user.id, CONNECTED_APP_CONSENT_LIMIT);
  if (!rate.allowed) return rateLimitedResponse(rate.retryAfterSeconds);

  const { signedInAtMs } = session.user;
  if (signedInAtMs === undefined) return refuse("unauthenticated", 401);

  const accepted = await readAcceptedRequest(request);
  if (!accepted) return refuse("invalid_request", 400);

  try {
    return await allowAndAnswer(session.user.id, new Date(signedInAtMs), accepted);
  } catch (error) {
    // A database error can hold the challenge and the code's hash, so it is reported without them.
    reportUnavailableConnectedApps("oauth_consent", error);
    return refuse("temporarily_unavailable", 503);
  }
}
