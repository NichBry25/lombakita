import { NextResponse } from "next/server";
import { SESSION_USER_HEADER } from "@/lib/session/session-fetch";
import {
  AccessError,
  assertSessionMatchesExpectedUser,
  type AuthenticatedSession,
  toAccessDeniedResponse,
} from "@/server/auth/access-core";
import { requireAuthenticatedSession } from "@/server/auth/session";
import { findConnectedAppClientByKey } from "@/server/connected-apps/connected-app-clients";
import { reportUnavailableConnectedApps } from "@/server/connected-apps/connected-app-grant-service";
import { disconnectConnectedApp } from "@/server/connected-apps/connected-app-list-service";

type RouteContext = { params: Promise<{ appKey: string }> };

const refuse = (code: string, status: number): NextResponse =>
  NextResponse.json({ error: { code } }, { status });

// Unlike assertSessionMatchesExpectedUser, this refuses a request that names no account at all.
const assertExpectedUserNamed = (request: Request): void => {
  if (!request.headers.get(SESSION_USER_HEADER)) {
    throw new AccessError(
      "session_user_mismatch",
      409,
      "Session changed since this page was rendered — reload the page and try again",
    );
  }
};

export async function DELETE(request: Request, context: RouteContext) {
  let session: AuthenticatedSession;
  try {
    session = await requireAuthenticatedSession();
    assertExpectedUserNamed(request);
    assertSessionMatchesExpectedUser(request, session);
  } catch (error) {
    return toAccessDeniedResponse(error);
  }

  const { appKey } = await context.params;
  const client = findConnectedAppClientByKey(appKey);
  if (!client) return refuse("not_found", 404);

  try {
    await disconnectConnectedApp(session.user.id, client.clientId);
  } catch (error) {
    reportUnavailableConnectedApps("connected_app_disconnect", error);
    return refuse("temporarily_unavailable", 503);
  }
  return new NextResponse(null, { status: 204 });
}
