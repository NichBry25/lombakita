import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/connected-apps/connected-app-bearer");

import { absoluteSiteUrl } from "@/config/site-url";
import {
  countUnknownConnectedAppSecret,
  findConnectedAppToken,
  recordConnectedAppUse,
  reportUnavailableConnectedApps,
} from "@/server/connected-apps/connected-app-grant-service";
import { checkConnectedAppGrantLive } from "@/server/connected-apps/connected-app-live-check";

const RESOURCE_METADATA_PATH = "/.well-known/oauth-protected-resource/mcp";
const BEARER_HEADER = /^Bearer +([A-Za-z0-9\-._~+/]+=*)$/i;

const refuseWithoutBody = (status: number, headers: Record<string, string> = {}): Response =>
  new Response(null, { status, headers: { "Cache-Control": "no-store", ...headers } });

const refuseInvalidToken = (): Response => {
  const metadataUrl = absoluteSiteUrl(RESOURCE_METADATA_PATH);
  const challenge = `Bearer error="invalid_token", scope="repost_details", resource_metadata="${metadataUrl}"`;
  return refuseWithoutBody(401, { "WWW-Authenticate": challenge });
};

const refuseUnknownToken = async (): Promise<Response> => {
  const rate = await countUnknownConnectedAppSecret();
  if (rate.allowed) return refuseInvalidToken();
  return refuseWithoutBody(429, { "Retry-After": String(rate.retryAfterSeconds) });
};

const refuseTokenOrRecordUse = async (accessToken: string): Promise<Response | null> => {
  const token = await findConnectedAppToken(accessToken, "access");
  if (!token) return refuseUnknownToken();
  if (token.expiresAt.getTime() <= Date.now()) return refuseInvalidToken();

  const liveness = await checkConnectedAppGrantLive(token.grant);
  if (liveness === "unavailable") return refuseWithoutBody(503);
  if (liveness === "not_live") return refuseInvalidToken();

  await recordConnectedAppUse(token.grant.id);
  return null;
};

/**
 * Judges the Authorization header of a request. Null for a request that sends none, and for one
 * with a live access token, whose use is then recorded. Every other request gets its refusal.
 */
export const refuseBearerOrRecordUse = async (request: Request): Promise<Response | null> => {
  const authorization = request.headers.get("authorization");
  if (authorization === null) return null;

  const accessToken = BEARER_HEADER.exec(authorization)?.[1];
  if (!accessToken) return refuseInvalidToken();

  try {
    return await refuseTokenOrRecordUse(accessToken);
  } catch (error) {
    reportUnavailableConnectedApps("mcp_bearer", error);
    return refuseWithoutBody(503);
  }
};
