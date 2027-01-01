import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/connected-apps/connected-app-metadata");

import { absoluteSiteUrl, resolveSiteOrigin } from "@/config/site-url";
import { connectedAppScopeEnum } from "@/server/db/schema";

// Every address comes from the configured origin. None is read from the request, because its Host
// header is the caller's to choose.

export const answerProtectedResourceMetadata = (): Response =>
  Response.json({
    resource: absoluteSiteUrl("/mcp"),
    authorization_servers: [resolveSiteOrigin()],
    scopes_supported: [...connectedAppScopeEnum.enumValues],
    bearer_methods_supported: ["header"],
    resource_name: "Lombakita",
  });

export const answerAuthorizationServerMetadata = (): Response =>
  Response.json({
    issuer: resolveSiteOrigin(),
    authorization_endpoint: absoluteSiteUrl("/oauth/authorize"),
    token_endpoint: absoluteSiteUrl("/oauth/token"),
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none"],
    scopes_supported: [...connectedAppScopeEnum.enumValues],
    client_id_metadata_document_supported: true,
    authorization_response_iss_parameter_supported: true,
  });
