// @vitest-environment node

import { describe, expect, it, vi } from "vitest";

vi.mock("@/config/env.server", () => ({
  serverEnv: { appBaseUrl: "https://lombakita.local", appEnv: "test" },
}));

import {
  readAuthorizeRequest,
  searchParamsOf,
} from "@/server/connected-apps/connected-app-authorize-request";
import { CONNECTED_APP_CLIENTS } from "@/server/connected-apps/connected-app-clients";

const CLIENT = CONNECTED_APP_CLIENTS[0]!;
const CHALLENGE = "c".repeat(43);
const REQUEST = {
  response_type: "code",
  client_id: CLIENT.clientId,
  redirect_uri: CLIENT.redirectUri,
  code_challenge: CHALLENGE,
  code_challenge_method: "S256",
  state: "xyz",
};

type Changes = Record<string, string | undefined>;

const paramsWith = (changes: Changes = {}): URLSearchParams =>
  searchParamsOf({ ...REQUEST, ...changes });

const without = (name: keyof typeof REQUEST): URLSearchParams => {
  const params = paramsWith();
  params.delete(name);
  return params;
};

const read = (params: URLSearchParams) => readAuthorizeRequest(params);

const sentBack = (params: URLSearchParams): Record<string, string> => {
  const reading = read(params);
  if (reading.status !== "refused") throw new Error(`The request reads as ${reading.status}`);
  const address = new URL(reading.returnAddress);
  expect(`${address.origin}${address.pathname}`).toBe(CLIENT.redirectUri);
  return Object.fromEntries(address.searchParams);
};

const accepted = (params: URLSearchParams) => {
  const reading = read(params);
  if (reading.status !== "good") throw new Error(`The request reads as ${reading.status}`);
  return reading.request;
};

const errorWithState = (error: string, state = "xyz") => ({
  error,
  state,
  iss: "https://lombakita.local",
});

describe("the answers of a request that fails a check", () => {
  it.each([
    ["no response type", without("response_type"), "unsupported_response_type"],
    ["another response type", paramsWith({ response_type: "token" }), "unsupported_response_type"],
    ["no challenge", without("code_challenge"), "invalid_request"],
    ["a short challenge", paramsWith({ code_challenge: "c".repeat(42) }), "invalid_request"],
    ["a long challenge", paramsWith({ code_challenge: "c".repeat(44) }), "invalid_request"],
    ["a padded challenge", paramsWith({ code_challenge: `${"c".repeat(42)}=` }), "invalid_request"],
    ["no challenge method", without("code_challenge_method"), "invalid_request"],
    ["the plain method", paramsWith({ code_challenge_method: "plain" }), "invalid_request"],
    ["another resource", paramsWith({ resource: "https://evil.example/mcp" }), "invalid_target"],
    ["an unknown scope", paramsWith({ scope: "everything" }), "invalid_scope"],
    [
      "an unknown scope beside the save permission",
      paramsWith({ scope: "candidate_saves write" }),
      "invalid_scope",
    ],
    [
      "an unknown scope beside a known one",
      paramsWith({ scope: "repost_details write" }),
      "invalid_scope",
    ],
  ])("sends back %s as %s", (_case, params, error) => {
    expect(sentBack(params)).toEqual(errorWithState(error));
  });

  it("sends back a parameter given twice", () => {
    const params = paramsWith();
    params.append("response_type", "code");

    expect(sentBack(params)).toEqual(errorWithState("invalid_request"));
  });

  it("checks a repeated parameter before the response type", () => {
    const params = paramsWith({ response_type: "token" });
    params.append("scope", "a");
    params.append("scope", "b");

    expect(sentBack(params).error).toBe("invalid_request");
  });

  it("checks in the order response type, challenge, resource, scope, length", () => {
    const allWrong = {
      response_type: "token",
      code_challenge: "short",
      resource: "https://evil.example/mcp",
      scope: "everything",
      state: "s".repeat(1025),
    };

    expect(sentBack(paramsWith(allWrong)).error).toBe("unsupported_response_type");
    expect(sentBack(paramsWith({ ...allWrong, response_type: "code" })).error).toBe(
      "invalid_request",
    );
    const goodChallenge = { ...allWrong, response_type: "code", code_challenge: CHALLENGE };
    expect(sentBack(paramsWith(goodChallenge)).error).toBe("invalid_target");
    const goodResource = { ...goodChallenge, resource: undefined };
    expect(sentBack(paramsWith(goodResource)).error).toBe("invalid_scope");
    expect(sentBack(paramsWith({ ...goodResource, scope: "" })).error).toBe("invalid_request");
  });

  it("sends back no state when none was sent", () => {
    const params = without("state");
    params.set("response_type", "token");

    expect(sentBack(params)).toEqual({
      error: "unsupported_response_type",
      iss: "https://lombakita.local",
    });
  });
});

describe("a request that passes", () => {
  const BOTH = ["repost_details", "competitions_view"];
  const REPOSTS = ["repost_details"];
  const EVERY_READING = [...BOTH, "candidate_view"];

  it.each([
    ["no resource", paramsWith(), EVERY_READING],
    [
      "the address of the tools",
      paramsWith({ resource: "https://lombakita.local/mcp" }),
      EVERY_READING,
    ],
    ["no scope", paramsWith({ scope: undefined }), EVERY_READING],
    ["an empty scope", paramsWith({ scope: "" }), EVERY_READING],
    ["the candidate view scope", paramsWith({ scope: "candidate_view" }), ["candidate_view"]],
    ["the save scope", paramsWith({ scope: "candidate_saves" }), ["candidate_saves"]],
    ["a repeated scope", paramsWith({ scope: "repost_details repost_details" }), REPOSTS],
    [
      "the organizer scope alone",
      paramsWith({ scope: "competitions_view" }),
      ["competitions_view"],
    ],
    ["both scopes", paramsWith({ scope: "competitions_view repost_details" }), BOTH],
    ["the draft scope", paramsWith({ scope: "competitions_draft" }), ["competitions_draft"]],
    [
      "all three scopes",
      paramsWith({ scope: "competitions_draft competitions_view repost_details" }),
      [...BOTH, "competitions_draft"],
    ],
    ["no state", without("state"), EVERY_READING],
  ])("is accepted with %s", (_case, params, scopes) => {
    const request = accepted(params);

    expect(request.scopes).toEqual(scopes);
    expect(request.codeChallenge).toBe(CHALLENGE);
    expect(request.client).toEqual(CLIENT);
    expect(request.path).toBe(`/oauth/authorize?${request.query}`);
  });

  it.each([
    ["1,024 letters", "s".repeat(1024)],
    ["marks and other scripts", "a&b#c+d e%20f=é漢字🙂"],
  ])("keeps a state of %s letter for letter", (_case, state) => {
    const request = accepted(paramsWith({ state }));

    expect(request.state).toBe(state);
    expect(new URLSearchParams(request.query).get("state")).toBe(state);
  });

  it("refuses a state of 1,025 letters and sends it back whole", () => {
    const state = "s".repeat(1025);

    expect(sentBack(paramsWith({ state }))).toEqual(errorWithState("invalid_request", state));
  });

  it("accepts a path of 2,048 characters and refuses one more", () => {
    const room = 2048 - accepted(paramsWith({ extra: "" })).path.length;

    expect(accepted(paramsWith({ extra: "e".repeat(room) })).path).toHaveLength(2048);
    expect(sentBack(paramsWith({ extra: "e".repeat(room + 1) }))).toEqual(
      errorWithState("invalid_request"),
    );
  });

  it("counts the path after encoding", () => {
    const state = "é".repeat(400);

    expect(sentBack(paramsWith({ state }))).toEqual(errorWithState("invalid_request", state));
  });
});

describe("a refused client or redirect address", () => {
  it.each([
    ["no client", without("client_id"), "client_id", null],
    [
      "another client",
      paramsWith({ client_id: "https://evil.example/x" }),
      "client_id",
      "evil.example",
    ],
    ["a client that is no address", paramsWith({ client_id: "evil" }), "client_id", null],
    ["no redirect address", without("redirect_uri"), "redirect_uri", null],
    [
      "another redirect address",
      paramsWith({ redirect_uri: "https://claude.ai/api/mcp/other" }),
      "redirect_uri",
      "claude.ai",
    ],
  ])("sends nothing back for %s", (_case, params, failedCheck, host) => {
    expect(read(params)).toEqual({
      status: "refused_address",
      failedCheck,
      host,
      clientDocument: null,
    });
  });

  const refusedDocumentOf = (params: URLSearchParams): unknown => {
    const reading = read(params);
    return reading.status === "refused_address" ? reading.clientDocument : "not refused";
  };

  it.each([
    ["a document of claude.ai", "https://claude.ai/oauth/another-document"],
    ["one with a query and a fragment", "https://claude.ai/oauth/another-document?k=v#part"],
    ["one with a user in the address", "https://user:secret@claude.ai/oauth/another-document"],
  ])("names the path of %s", (_case, clientId) => {
    expect(refusedDocumentOf(paramsWith({ client_id: clientId }))).toBe("/oauth/another-document");
  });

  it("names a path of 80 characters after /oauth/ and none of 81", () => {
    const pathOf = (length: number) => `/oauth/${"a".repeat(length)}`;
    const documentOf = (length: number) =>
      refusedDocumentOf(paramsWith({ client_id: `https://claude.ai${pathOf(length)}` }));

    expect(documentOf(80)).toBe(pathOf(80));
    expect(documentOf(81)).toBeNull();
  });

  it.each([
    ["another host", "https://evil.example/oauth/another-document"],
    ["a host that ends like claude.ai", "https://evilclaude.ai/oauth/another-document"],
    ["a subdomain of claude.ai", "https://docs.claude.ai/oauth/another-document"],
    ["another port", "https://claude.ai:8443/oauth/another-document"],
    ["another folder", "https://claude.ai/share/another-document"],
    ["a deeper path", "https://claude.ai/oauth/another/document"],
    ["capital letters", "https://claude.ai/oauth/Another"],
    ["an encoded character", "https://claude.ai/oauth/another%2Fdocument"],
    ["no name after the folder", "https://claude.ai/oauth/"],
  ])("names no path for %s", (_case, clientId) => {
    expect(refusedDocumentOf(paramsWith({ client_id: clientId }))).toBeNull();
  });

  it("names no path for a refused redirect address", () => {
    const params = paramsWith({ redirect_uri: "https://claude.ai/oauth/another-document" });

    expect(refusedDocumentOf(params)).toBeNull();
  });

  it("is judged before every other check", () => {
    const params = paramsWith({ response_type: "token", redirect_uri: "https://evil.example/" });

    expect(read(params).status).toBe("refused_address");
  });
});
