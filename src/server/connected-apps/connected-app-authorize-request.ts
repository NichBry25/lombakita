import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/connected-apps/connected-app-authorize-request");

import { absoluteSiteUrl, resolveSiteOrigin } from "@/config/site-url";
import { READING_CONNECTED_APP_SCOPES } from "@/lib/connected-apps/connected-app-scope-needs";
import { logger } from "@/lib/logger";
import { MAX_RETURN_PATH_LENGTH } from "@/lib/session/return-path";
import {
  type ConnectedAppClient,
  findConnectedAppClient,
} from "@/server/connected-apps/connected-app-clients";
import { connectedAppScopeEnum } from "@/server/db/schema";

const AUTHORIZE_PATH = "/oauth/authorize";
const MAX_STATE_LENGTH = 1024;
// The base64url text of a SHA-256 digest.
const S256_CHALLENGE_SHAPE = /^[A-Za-z0-9_-]{43}$/;
// Claude publishes more than one client document, and the path tells which one was refused.
const CLAUDE_HOST = "claude.ai";
const CLAUDE_CLIENT_DOCUMENT_PATH = /^\/oauth\/[a-z0-9-]{1,80}$/;

export type ConnectedAppScope = (typeof connectedAppScopeEnum.enumValues)[number];

// What an app can ask for and is told of. The enum also holds permissions that are not offered.
export const OFFERED_CONNECTED_APP_SCOPES: readonly ConnectedAppScope[] = [
  "repost_details",
  "competitions_view",
  "competitions_draft",
  "candidate_view",
];

export type AuthorizeError =
  | "access_denied"
  | "invalid_request"
  | "invalid_scope"
  | "invalid_target"
  | "unsupported_response_type";

export type AuthorizeRequest = {
  client: ConnectedAppClient;
  scopes: ConnectedAppScope[];
  codeChallenge: string;
  state: string | null;
  // The path of this request on this site, with its query, for the way through sign-in.
  path: string;
  query: string;
};

type RefusedAddress = {
  status: "refused_address";
  failedCheck: "client_id" | "redirect_uri";
  host: string | null;
  // The path of a client document of claude.ai, and null for every other address.
  clientDocument: string | null;
};

export type AuthorizeReading =
  | RefusedAddress
  // The app's address is the right one, so it is told what failed.
  | { status: "refused"; returnAddress: string }
  | { status: "good"; request: AuthorizeRequest };

/** The one builder of an address that goes back to an app. */
export const buildReturnAddress = (
  client: ConnectedAppClient,
  answer: { code: string } | { error: AuthorizeError },
  state: string | null,
): string => {
  const address = new URL(client.redirectUri);
  for (const [name, value] of Object.entries(answer)) address.searchParams.set(name, value);
  if (state !== null) address.searchParams.set("state", state);
  address.searchParams.set("iss", resolveSiteOrigin());
  return address.toString();
};

/** The query of a page as the parameters it was sent as, a repeated one repeated. */
export const searchParamsOf = (
  query: Record<string, string | string[] | undefined>,
): URLSearchParams => {
  const params = new URLSearchParams();
  for (const [name, value] of Object.entries(query)) {
    const values = Array.isArray(value) ? value : [value ?? ""];
    for (const entry of values) params.append(name, entry);
  }
  return params;
};

// A parameter sent without a value counts as not sent (RFC 6749, section 3.1).
const readParam = (params: URLSearchParams, name: string): string | null =>
  params.get(name) || null;

const readSingleParam = (params: URLSearchParams, name: string): string | null =>
  params.getAll(name).length === 1 ? readParam(params, name) : null;

// Of a refused address only the host is logged, and the path of a client document of claude.ai.
const hostOf = (address: string | null): string | null => {
  if (address === null || !URL.canParse(address)) return null;
  return new URL(address).host || null;
};

const claudeClientDocumentOf = (clientId: string | null): string | null => {
  if (clientId === null || hostOf(clientId) !== CLAUDE_HOST) return null;
  const { pathname } = new URL(clientId);
  return CLAUDE_CLIENT_DOCUMENT_PATH.test(pathname) ? pathname : null;
};

const hasRepeatedName = (params: URLSearchParams): boolean => {
  const names = [...params.keys()];
  return new Set(names).size !== names.length;
};

// Null for a scope that this site does not give.
const readScopes = (scope: string | null): ConnectedAppScope[] | null => {
  const asked = new Set((scope ?? "").split(" ").filter(Boolean));
  // A request that names no scope asks for every permission that only reads, so that one consent
  // can cover them. A permission that writes is asked for by name.
  if (asked.size === 0) return [...READING_CONNECTED_APP_SCOPES];
  const known = OFFERED_CONNECTED_APP_SCOPES.filter((value) => asked.has(value));
  return known.length === asked.size ? known : null;
};

type CheckedParams =
  | { error: AuthorizeError }
  | { codeChallenge: string; scopes: ConnectedAppScope[] };

const checkParams = (params: URLSearchParams, path: string): CheckedParams => {
  if (hasRepeatedName(params)) return { error: "invalid_request" };
  if (readParam(params, "response_type") !== "code") return { error: "unsupported_response_type" };

  const codeChallenge = readParam(params, "code_challenge");
  if (codeChallenge === null || !S256_CHALLENGE_SHAPE.test(codeChallenge)) {
    return { error: "invalid_request" };
  }
  if (readParam(params, "code_challenge_method") !== "S256") return { error: "invalid_request" };

  const resource = readParam(params, "resource");
  if (resource !== null && resource !== absoluteSiteUrl("/mcp")) return { error: "invalid_target" };

  const scopes = readScopes(readParam(params, "scope"));
  if (scopes === null) return { error: "invalid_scope" };

  const state = readParam(params, "state");
  if (state !== null && state.length > MAX_STATE_LENGTH) return { error: "invalid_request" };
  if (path.length > MAX_RETURN_PATH_LENGTH) return { error: "invalid_request" };

  return { codeChallenge, scopes };
};

/**
 * Reads an authorize request. The client and its redirect address are checked first, because no
 * other check may send anything to an address that failed them.
 */
export const readAuthorizeRequest = (params: URLSearchParams): AuthorizeReading => {
  const clientId = readSingleParam(params, "client_id");
  const client = clientId === null ? null : findConnectedAppClient(clientId);
  if (!client) {
    const refusedClientId = readParam(params, "client_id");
    const host = hostOf(refusedClientId);
    const clientDocument = claudeClientDocumentOf(refusedClientId);
    return { status: "refused_address", failedCheck: "client_id", host, clientDocument };
  }
  if (readSingleParam(params, "redirect_uri") !== client.redirectUri) {
    const host = hostOf(readParam(params, "redirect_uri"));
    return { status: "refused_address", failedCheck: "redirect_uri", host, clientDocument: null };
  }

  const query = params.toString();
  const path = `${AUTHORIZE_PATH}?${query}`;
  const state = readParam(params, "state");
  const checked = checkParams(params, path);
  if ("error" in checked) {
    const returnAddress = buildReturnAddress(client, { error: checked.error }, state);
    return { status: "refused", returnAddress };
  }

  return { status: "good", request: { client, state, path, query, ...checked } };
};

export const logRefusedAuthorizeAddress = (refused: RefusedAddress): void => {
  const { failedCheck, host, clientDocument } = refused;
  logger.warn("connected_apps.authorize_address_refused", { failedCheck, host, clientDocument });
};
