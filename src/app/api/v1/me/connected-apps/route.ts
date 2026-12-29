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
import { listGrantedScopes } from "@/server/connected-apps/connected-app-scope-choice";

const refuse = (code: string, status: number): NextResponse =>
  NextResponse.json({ error: { code } }, { status, headers: { "Cache-Control": "no-store" } });

type Press = { accepted: AuthorizeRequest; tickedScopes: string[] };

const isTextList = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((entry) => typeof entry === "string");

// Null for a body that holds no request this site accepts, or no list of ticked permissions.
const readPress = async (request: Request): Promise<Press | null> => {
  const body = (await request.json().catch(() => null)) as {
    query?: unknown;
    scopes?: unknown;
  } | null;
  if (typeof body?.query !== "string" || !isTextList(body.scopes)) return null;

  const reading = readAuthorizeRequest(new URLSearchParams(body.query));
  if (reading.status === "refused_address") logRefusedAuthorizeAddress(reading);
  if (reading.status !== "good") return null;
  return { accepted: reading.request, tickedScopes: body.scopes };
};

const allowAndAnswer = async (
  userId: string,
  sessionSignedInAt: Date,
  { accepted, tickedScopes }: Press,
): Promise<NextResponse> => {
  const { client, codeChallenge, state } = accepted;
  const scopes = await listGrantedScopes(userId, accepted.scopes, tickedScopes);
  if (scopes.length === 0) return refuse("invalid_request", 400);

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

  const press = await readPress(request);
  if (!press) return refuse("invalid_request", 400);

  try {
    return await allowAndAnswer(session.user.id, new Date(signedInAtMs), press);
  } catch (error) {
    // A database error can hold the challenge and the code's hash, so it is reported without them.
    reportUnavailableConnectedApps("oauth_consent", error);
    return refuse("temporarily_unavailable", 503);
  }
}
