// @vitest-environment node
//
// The gate of a tool that needs a person. The token read, the grant read and the live check are
// replaced, so that a test states only what a grant holds.

import { beforeEach, describe, expect, it, vi } from "vitest";

const { envState, grantState, recordConnectedAppCall, recordConnectedAppUse } = vi.hoisted(() => ({
  envState: { mcpDisabledTools: undefined as string | undefined },
  grantState: { scopes: [] as string[] },
  recordConnectedAppCall: vi.fn(async () => true),
  recordConnectedAppUse: vi.fn(async () => undefined),
}));

vi.mock("@/config/env.server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/config/env.server")>();
  return {
    ...actual,
    serverEnv: {
      ...actual.serverEnv,
      redisUrl: undefined,
      get mcpDisabledTools() {
        return envState.mcpDisabledTools;
      },
    },
  };
});

const grantOf = () => ({ id: "grant-id", userId: "user-id", scopes: grantState.scopes });

vi.mock("@/server/connected-apps/connected-app-grant-service", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/connected-apps/connected-app-grant-service")>()),
  findConnectedAppToken: async () => ({
    expiresAt: new Date(Date.now() + 60_000),
    grant: grantOf(),
  }),
  findConnectedAppGrant: async () => grantOf(),
  recordConnectedAppUse,
}));

vi.mock("@/server/connected-apps/connected-app-live-check", () => ({
  checkConnectedAppGrantLive: async () => "live",
}));

vi.mock("@/server/connected-apps/connected-app-call-record", () => ({ recordConnectedAppCall }));

vi.mock("@/server/institution-workspace/managed-institution-check", () => ({
  managesAnInstitution: async () => true,
}));

// A tool that stands in for one that asks for the draft permission.
vi.mock("@/server/mcp/mcp-tools", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/mcp/mcp-tools")>();
  const standIn = { ...actual.MCP_TOOLS[0]!, name: "write_a_draft" };
  const draftTool = { ...standIn, requiredScope: "competitions_draft" as const };
  return {
    ...actual,
    MCP_TOOLS: [...actual.MCP_TOOLS, draftTool],
    MCP_TOOL_NAMES: [...actual.MCP_TOOL_NAMES, draftTool.name],
  };
});

import { POST } from "@/app/mcp/route";
import { absoluteSiteUrl } from "@/config/site-url";
import { logger } from "@/lib/logger";
import { mcpHandler } from "@/server/mcp/mcp-http";
import { passPersonalToolGate } from "@/server/mcp/personal-tool-gate";

const TOOL = "read_repost_details";
const ACCESS_TOKEN = "PlantedAccessToken";

const callMessage = (name: string) => ({
  jsonrpc: "2.0",
  id: 1,
  method: "tools/call",
  params: {
    name,
    arguments: { institutionSlug: "ruang", slug: "lomba" },
    _meta: {
      "io.modelcontextprotocol/protocolVersion": "2026-07-28",
      "io.modelcontextprotocol/clientInfo": { name: "test", version: "1" },
      "io.modelcontextprotocol/clientCapabilities": {},
    },
  },
});

const postCall = (name: string, token: string | null): Promise<Response> =>
  POST(
    new Request("http://localhost/mcp", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        "MCP-Protocol-Version": "2026-07-28",
        "Mcp-Method": "tools/call",
        "Mcp-Name": name,
        ...(token === null ? {} : { authorization: `Bearer ${token}` }),
      },
      body: JSON.stringify(callMessage(name)),
    }),
  );

beforeEach(() => {
  vi.clearAllMocks();
  vi.restoreAllMocks();
  envState.mcpDisabledTools = undefined;
  grantState.scopes = ["repost_details"];
  vi.spyOn(logger, "info").mockImplementation(() => {});
});

describe("a call of a tool that needs a person", () => {
  it("with a grant that lacks the scope is answered 403 and runs nothing", async () => {
    grantState.scopes = [];
    const handled = vi.spyOn(mcpHandler, "fetch");

    const response = await postCall(TOOL, ACCESS_TOKEN);

    const metadata = absoluteSiteUrl("/.well-known/oauth-protected-resource/mcp");
    expect(response.status).toBe(403);
    expect(response.headers.get("www-authenticate")).toBe(
      `Bearer error="insufficient_scope", scope="repost_details", resource_metadata="${metadata}"`,
    );
    expect(await response.text()).toBe("");
    expect(handled).not.toHaveBeenCalled();
    expect(recordConnectedAppUse).not.toHaveBeenCalled();
    expect(recordConnectedAppCall).not.toHaveBeenCalled();
  });

  it("names in the 403 what the grant holds and then what it lacks", async () => {
    grantState.scopes = ["competitions_view"];

    const response = await postCall(TOOL, ACCESS_TOKEN);

    const metadata = absoluteSiteUrl("/.well-known/oauth-protected-resource/mcp");
    expect(response.status).toBe(403);
    expect(response.headers.get("www-authenticate")).toBe(
      `Bearer error="insufficient_scope", scope="competitions_view repost_details", ` +
        `resource_metadata="${metadata}"`,
    );
  });

  it("with a grant of the reposts alone for a draft tool is answered 403 naming all three", async () => {
    const response = await postCall("write_a_draft", ACCESS_TOKEN);

    const metadata = absoluteSiteUrl("/.well-known/oauth-protected-resource/mcp");
    expect(response.status).toBe(403);
    expect(response.headers.get("www-authenticate")).toBe(
      `Bearer error="insufficient_scope", ` +
        `scope="repost_details competitions_view competitions_draft", ` +
        `resource_metadata="${metadata}"`,
    );
  });

  it("asks a call with no token for every permission", async () => {
    const response = await postCall(TOOL, null);

    const metadata = absoluteSiteUrl("/.well-known/oauth-protected-resource/mcp");
    expect(response.status).toBe(401);
    expect(response.headers.get("www-authenticate")).toBe(
      `Bearer scope="repost_details competitions_view competitions_draft candidate_view candidate_saves", ` +
        `resource_metadata="${metadata}"`,
    );
  });

  it("hands the library the grant and the user, and never the access token", async () => {
    const handled = vi.spyOn(mcpHandler, "fetch").mockResolvedValue(new Response(null));

    await postCall(TOOL, ACCESS_TOKEN);

    const { authInfo } = handled.mock.calls[0]![1]!;
    expect(authInfo).toEqual({
      token: "",
      clientId: "",
      scopes: [],
      extra: { grantId: "grant-id", userId: "user-id" },
    });
    expect(JSON.stringify(authInfo)).not.toContain(ACCESS_TOKEN);
  });

  it("asks nobody to sign in when the tool is switched off", async () => {
    envState.mcpDisabledTools = TOOL;

    for (const token of [null, ACCESS_TOKEN]) {
      const response = await postCall(TOOL, token);

      expect(response.status).toBe(200);
      const { result } = (await response.json()) as { result: { content: [{ text: string }] } };
      expect(JSON.parse(result.content[0].text).error.code).toBe("tool_disabled");
    }
    expect(recordConnectedAppCall).not.toHaveBeenCalled();
  });
});

describe("every other message", () => {
  it.each([
    ["tools/list", { jsonrpc: "2.0", id: 1, method: "tools/list" }],
    ["initialize", { jsonrpc: "2.0", id: 1, method: "initialize", params: {} }],
    ["a call of an open tool", callMessage("search_competitions")],
    ["a call of an unknown tool", callMessage("delete_competition")],
    ["a call that is not shaped like one", { jsonrpc: "2.0", id: 1, method: "tools/call" }],
    ["no message at all", undefined],
  ])("goes through with no person, with or without a grant: %s", async (_case, message) => {
    const grant = { id: "grant-id", userId: "user-id", scopes: [] };

    expect(await passPersonalToolGate(message, null)).toEqual({});
    expect(await passPersonalToolGate(message, grant)).toEqual({});
  });
});
