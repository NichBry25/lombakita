import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/connected-apps/connected-app-bearer");

import { absoluteSiteUrl } from "@/config/site-url";
import {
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

export type BearerJudgement = { refusal: Response } | { grantId: string | null };

const judgeAccessToken = async (accessToken: string): Promise<BearerJudgement> => {
  const token = await findConnectedAppToken(accessToken, "access");
  if (!token) return { refusal: refuseInvalidToken() };
  if (token.expiresAt.getTime() <= Date.now()) return { refusal: refuseInvalidToken() };

  const liveness = await checkConnectedAppGrantLive(token.grant);
  if (liveness === "unavailable") return { refusal: refuseWithoutBody(503) };
  if (liveness === "not_live") return { refusal: refuseInvalidToken() };

  return { grantId: token.grant.id };
};

const reportAndRefuseUnavailable = (error: unknown): Response => {
  reportUnavailableConnectedApps("mcp_bearer", error);
  return refuseWithoutBody(503);
};

/**
 * Judges the Authorization header of a request. A request that sends none has no grant, one with a
 * live access token has the grant of that token, and every other one gets its refusal.
 */
export const judgeBearer = async (request: Request): Promise<BearerJudgement> => {
  const authorization = request.headers.get("authorization");
  if (authorization === null) return { grantId: null };

  const accessToken = BEARER_HEADER.exec(authorization)?.[1];
  if (!accessToken) return { refusal: refuseInvalidToken() };

  try {
    return await judgeAccessToken(accessToken);
  } catch (error) {
    return { refusal: reportAndRefuseUnavailable(error) };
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
