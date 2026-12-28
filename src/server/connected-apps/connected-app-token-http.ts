import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/connected-apps/connected-app-token-http");

import { readRequestBody } from "@modelcontextprotocol/server";
import { absoluteSiteUrl } from "@/config/site-url";
import { CONNECTED_APP_GRANT_TOKEN_LIMIT } from "@/server/auth/rate-limit-constants";
import { checkOptionalBound } from "@/server/auth/rate-limit-response";
import { findConnectedAppClient } from "@/server/connected-apps/connected-app-clients";
import {
  ACCESS_TOKEN_LIFETIME_SECONDS,
  exchangeConnectedAppCode,
  findConnectedAppCode,
  findConnectedAppToken,
  refreshConnectedAppTokens,
  reportUnavailableConnectedApps,
  type TokenGrantResult,
} from "@/server/connected-apps/connected-app-grant-service";

const MAX_TOKEN_BODY_BYTES = 8192;
const FORM_CONTENT_TYPE = "application/x-www-form-urlencoded";
const CODE_VERIFIER_SHAPE = /^[A-Za-z0-9\-._~]{43,128}$/;

const TOKEN_ERROR_STATUS = {
  invalid_request: 400,
  invalid_client: 401,
  unsupported_grant_type: 400,
  invalid_grant: 400,
  invalid_target: 400,
  slow_down: 429,
  temporarily_unavailable: 503,
} as const;

const answer = (body: object, status: number, headers: Record<string, string> = {}): Response =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store", ...headers } });

const refuse = (
  error: keyof typeof TOKEN_ERROR_STATUS,
  headers: Record<string, string> = {},
): Response => answer({ error }, TOKEN_ERROR_STATUS[error], headers);

// Null for a body this endpoint does not read: another content type, one too large, one that
// cannot be read to its end, or one that sends a parameter twice.
const readFormParams = async (request: Request): Promise<URLSearchParams | null> => {
  const [mediaType = ""] = (request.headers.get("content-type") ?? "").split(";");
  if (mediaType.trim().toLowerCase() !== FORM_CONTENT_TYPE) return null;

  // A body that breaks off is the caller's failure, so it must not be reported as one of the site.
  const body = await readRequestBody(request, MAX_TOKEN_BODY_BYTES).catch(() => null);
  if (!body || body.tooLarge) return null;

  const params = new URLSearchParams(body.text);
  const names = [...params.keys()];
  const hasRepeatedName = new Set(names).size !== names.length;
  return hasRepeatedName ? null : params;
};

// A parameter sent without a value counts as not sent (RFC 6749, section 3.2).
const readParam = (params: URLSearchParams, name: string): string | null =>
  params.get(name) || null;

// Only a known code or token is counted, under its grant. A count shared by unknown ones would let
// a stranger keep honest apps from their refusal.
const answerTokenGrant = async <Found extends { grant: { id: string } }>(
  found: Found | null,
  issueTokens: (found: Found) => Promise<TokenGrantResult>,
): Promise<Response> => {
  if (!found) return refuse("invalid_grant");
  const rate = await checkOptionalBound(found.grant.id, CONNECTED_APP_GRANT_TOKEN_LIMIT);
  if (!rate.allowed) {
    return refuse("slow_down", { "Retry-After": String(rate.retryAfterSeconds) });
  }

  const result = await issueTokens(found);
  if (result.status === "unavailable") return refuse("temporarily_unavailable");
  if (result.status === "refused") return refuse("invalid_grant");

  const { accessToken, refreshToken, scopes } = result.tokens;
  const body = {
    access_token: accessToken,
    token_type: "Bearer",
    expires_in: ACCESS_TOKEN_LIFETIME_SECONDS,
    refresh_token: refreshToken,
    scope: scopes.join(" "),
  };
  return answer(body, 200);
};

const answerCodeExchange = async (params: URLSearchParams, clientId: string): Promise<Response> => {
  const code = readParam(params, "code");
  const redirectUri = readParam(params, "redirect_uri");
  const codeVerifier = readParam(params, "code_verifier");
  if (code === null || redirectUri === null || codeVerifier === null) {
    return refuse("invalid_request");
  }
  if (!CODE_VERIFIER_SHAPE.test(codeVerifier)) return refuse("invalid_request");

  const found = await findConnectedAppCode(code);
  return answerTokenGrant(found, (known) =>
    exchangeConnectedAppCode(known, { clientId, redirectUri, codeVerifier }),
  );
};

const answerRefresh = async (params: URLSearchParams, clientId: string): Promise<Response> => {
  const refreshToken = readParam(params, "refresh_token");
  if (refreshToken === null) return refuse("invalid_request");

  const found = await findConnectedAppToken(refreshToken, "refresh");
  return answerTokenGrant(found, (known) => refreshConnectedAppTokens(known, { clientId }));
};

const answerFormRequest = async (params: URLSearchParams): Promise<Response> => {
  const grantType = readParam(params, "grant_type");
  if (grantType === null) return refuse("invalid_request");
  if (grantType !== "authorization_code" && grantType !== "refresh_token") {
    return refuse("unsupported_grant_type");
  }

  const clientId = readParam(params, "client_id");
  if (clientId === null) return refuse("invalid_request");
  if (!findConnectedAppClient(clientId)) return refuse("invalid_client");

  const resource = readParam(params, "resource");
  if (resource !== null && resource !== absoluteSiteUrl("/mcp")) return refuse("invalid_target");

  if (grantType === "refresh_token") return answerRefresh(params, clientId);
  return answerCodeExchange(params, clientId);
};

/** The token endpoint. No refusal says more than its error code. */
export const answerTokenRequest = async (request: Request): Promise<Response> => {
  try {
    const params = await readFormParams(request);
    if (!params) return refuse("invalid_request");
    return await answerFormRequest(params);
  } catch (error) {
    reportUnavailableConnectedApps("oauth_token", error);
    return refuse("temporarily_unavailable");
  }
};
