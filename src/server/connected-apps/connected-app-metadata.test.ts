// @vitest-environment node

import { describe, expect, it, vi } from "vitest";

vi.mock("@/config/env.server", () => ({
  serverEnv: { appBaseUrl: "https://lombakita.local", appEnv: "test" },
}));

import { GET as authorizationServerRoute } from "@/app/.well-known/oauth-authorization-server/route";
import { GET as mcpResourceRoute } from "@/app/.well-known/oauth-protected-resource/mcp/route";
import { GET as resourceRoute } from "@/app/.well-known/oauth-protected-resource/route";

type Route = (request: Request) => Response;

const askWithForgedHost = async (route: Route, path: string): Promise<unknown> => {
  const request = new Request(`https://evil.example${path}`, {
    headers: { host: "evil.example", "x-forwarded-host": "evil.example" },
  });
  const response = route(request);
  expect(response.status).toBe(200);
  return response.json();
};

const RESOURCE = {
  resource: "https://lombakita.local/mcp",
  authorization_servers: ["https://lombakita.local"],
  scopes_supported: [
    "repost_details",
    "competitions_view",
    "competitions_draft",
    "candidate_view",
    "candidate_saves",
  ],
  bearer_methods_supported: ["header"],
  resource_name: "Lombakita",
};

describe("the public descriptions, asked with a forged Host header", () => {
  it.each([
    ["/.well-known/oauth-protected-resource", resourceRoute],
    ["/.well-known/oauth-protected-resource/mcp", mcpResourceRoute],
  ])("describes the resource at %s from the configured origin", async (path, route) => {
    expect(await askWithForgedHost(route, path)).toEqual(RESOURCE);
  });

  it("describes the sign-in addresses from the configured origin", async () => {
    const path = "/.well-known/oauth-authorization-server";

    expect(await askWithForgedHost(authorizationServerRoute, path)).toEqual({
      issuer: "https://lombakita.local",
      authorization_endpoint: "https://lombakita.local/oauth/authorize",
      token_endpoint: "https://lombakita.local/oauth/token",
      response_types_supported: ["code"],
      grant_types_supported: ["authorization_code", "refresh_token"],
      code_challenge_methods_supported: ["S256"],
      token_endpoint_auth_methods_supported: ["none"],
      scopes_supported: [
        "repost_details",
        "competitions_view",
        "competitions_draft",
        "candidate_view",
        "candidate_saves",
      ],
      client_id_metadata_document_supported: true,
      authorization_response_iss_parameter_supported: true,
    });
  });
});
