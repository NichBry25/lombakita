import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/connected-apps/connected-app-bearer");

import { absoluteSiteUrl } from "@/config/site-url";
import { addNeededScopes } from "@/lib/connected-apps/connected-app-scope-needs";
import type { ConnectedAppScope } from "@/server/connected-apps/connected-app-authorize-request";
import {
  findConnectedAppGrant,
  findConnectedAppToken,
  recordConnectedAppUse,
  reportUnavailableConnectedApps,
} from "@/server/connected-apps/connected-app-grant-service";
import {
  checkConnectedAppGrantLive,
  type ConnectedAppGrantState,
} from "@/server/connected-apps/connected-app-live-check";
import { connectedAppScopeEnum } from "@/server/db/schema";

const RESOURCE_METADATA_PATH = "/.well-known/oauth-protected-resource/mcp";
const BEARER_HEADER = /^Bearer +([A-Za-z0-9\-._~+/]+=*)$/i;

const refuseWithoutBody = (status: number, headers: Record<string, string> = {}): Response =>
  new Response(null, { status, headers: { "Cache-Control": "no-store", ...headers } });

const refuseWithChallenge = (status: 401 | 403, challengeFields: string): Response => {
  const metadataUrl = absoluteSiteUrl(RESOURCE_METADATA_PATH);
  const challenge = `Bearer ${challengeFields}, resource_metadata="${metadataUrl}"`;
  return refuseWithoutBody(status, { "WWW-Authenticate": challenge });
};

// A 401 names every permission, so that one consent can cover them all.
const everyScopeField = (): string => `scope="${connectedAppScopeEnum.enumValues.join(" ")}"`;

const refuseInvalidToken = (): Response =>
  refuseWithChallenge(401, `error="invalid_token", ${everyScopeField()}`);

/** For a request with no token that asks for what needs a person. */
export const refuseWithoutSignIn = (): Response => refuseWithChallenge(401, everyScopeField());

// The app asks again for what is named here, so what the grant holds is named too.
export const refuseMissingScope = (
  held: readonly ConnectedAppScope[],
  missing: ConnectedAppScope,
): Response => {
  const askedScopes = addNeededScopes([...held, missing]);
  const scope = [...new Set(askedScopes)].join(" ");
  return refuseWithChallenge(403, `error="insufficient_scope", scope="${scope}"`);
};

/** The grant of a live access token. */
export type BearerGrant = { id: string; userId: string; scopes: ConnectedAppScope[] };

export type BearerJudgement = { refusal: Response } | { grant: BearerGrant | null };

// Null while the grant is live.
const refuseUnlessLive = async (grant: ConnectedAppGrantState): Promise<Response | null> => {
  const liveness = await checkConnectedAppGrantLive(grant);
  if (liveness === "unavailable") return refuseWithoutBody(503);
  if (liveness === "not_live") return refuseInvalidToken();
  return null;
};

const judgeAccessToken = async (accessToken: string): Promise<BearerJudgement> => {
  const token = await findConnectedAppToken(accessToken, "access");
  if (!token) return { refusal: refuseInvalidToken() };
  if (token.expiresAt.getTime() <= Date.now()) return { refusal: refuseInvalidToken() };

  const refusal = await refuseUnlessLive(token.grant);
  if (refusal) return { refusal };

  return { grant: token.grant };
};

export const reportAndRefuseUnavailable = (error: unknown): Response => {
  reportUnavailableConnectedApps("mcp_bearer", error);
  return refuseWithoutBody(503);
};

/**
 * Judges the Authorization header of a request. A request that sends none has no grant, one with a
 * live access token has the grant of that token, and every other one gets its refusal.
 */
export const judgeBearer = async (request: Request): Promise<BearerJudgement> => {
  const authorization = request.headers.get("authorization");
  if (authorization === null) return { grant: null };

  const accessToken = BEARER_HEADER.exec(authorization)?.[1];
  if (!accessToken) return { refusal: refuseInvalidToken() };

  try {
    return await judgeAccessToken(accessToken);
  } catch (error) {
    return { refusal: reportAndRefuseUnavailable(error) };
  }
};

/**
 * Reads a grant again and judges it again, for a request whose body arrived after its token was
 * judged. Null while the grant is still live, and the refusal when it is not or cannot be read.
 */
export const refuseEndedGrant = async (grantId: string): Promise<Response | null> => {
  try {
    const grant = await findConnectedAppGrant(grantId);
    if (!grant) return refuseInvalidToken();
    return await refuseUnlessLive(grant);
  } catch (error) {
    return reportAndRefuseUnavailable(error);
  }
};

/** Records the use of a grant. Null when it is written, and the refusal when it cannot be. */
export const recordUseOrRefuse = async (grantId: string): Promise<Response | null> => {
  try {
    await recordConnectedAppUse(grantId);
    return null;
  } catch (error) {
    return reportAndRefuseUnavailable(error);
  }
};
