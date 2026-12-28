// @vitest-environment node
//
// The token endpoint and the MCP address when the database or the account read does not answer, and
// when a request body breaks off. A database error holds the secret the caller sent, as a real one
// can, and it must reach no log line and no captured event.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const sentry = vi.hoisted(() => ({
  captureException: vi.fn(),
  flush: vi.fn(async () => true),
}));
const database = vi.hoisted(() => ({ getDb: vi.fn() }));
const scheduled = vi.hoisted(() => [] as Array<() => Promise<unknown>>);

vi.mock("@sentry/nextjs", () => sentry);
vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  after: (task: () => Promise<unknown>) => {
    scheduled.push(task);
  },
}));
vi.mock("@/server/db/client", () => database);
vi.mock("@/lib/logger", () => ({ logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn() } }));

import { POST as mcpPOST } from "@/app/mcp/route";
import { POST as tokenPOST } from "@/app/oauth/token/route";
import { logger } from "@/lib/logger";
import { CONNECTED_APP_CLIENTS } from "@/server/connected-apps/connected-app-clients";
import { users } from "@/server/db/schema";

const PLANTED_SECRET = "planted-secret-0123456789";
const CLIENT = CONNECTED_APP_CLIENTS[0]!;

const databaseError = (): Error => new Error(`Failed query: select 1\nparams: ${PLANTED_SECRET}`);

const liveRow = () => ({
  id: "row-1",
  expiresAt: new Date(Date.now() + 60_000),
  grant: {
    id: "grant-1",
    userId: "user-1",
    clientId: CLIENT.clientId,
    scopes: ["repost_details"],
    sessionSignedInAt: new Date(),
    createdAt: new Date(),
    lastUsedAt: null,
    endedAt: null,
  },
});

// Code and token lookups join the grant, and the account read selects from users.
const databaseWhereTheAccountReadFails = () => ({
  select: () => ({
    from: (table: unknown) =>
      table === users
        ? { where: () => ({ limit: () => Promise.reject(databaseError()) }) }
        : { innerJoin: () => ({ where: async () => [liveRow()] }) },
  }),
});

const liveAccountRow = {
  role: "candidate",
  status: "active",
  suspendedAt: null,
  sessionsInvalidBefore: null,
};

const databaseWhereEveryReadFails = () => {
  throw databaseError();
};

const tokenRequest = (params: Record<string, string>): Request =>
  new Request("http://localhost/oauth/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: CLIENT.clientId, ...params }).toString(),
  });

const exchangeRequest = (): Request =>
  tokenRequest({
    grant_type: "authorization_code",
    code: PLANTED_SECRET,
    redirect_uri: CLIENT.redirectUri,
    code_verifier: PLANTED_SECRET.repeat(2),
  });

const refreshRequest = (): Request =>
  tokenRequest({ grant_type: "refresh_token", refresh_token: PLANTED_SECRET });

const mcpRequest = (): Request =>
  new Request("http://localhost/mcp", {
    method: "POST",
    headers: { authorization: `Bearer ${PLANTED_SECRET}` },
    body: "{}",
  });

const textOf = (value: unknown): string =>
  value instanceof Error ? `${value.message}\n${value.stack}` : (JSON.stringify(value) ?? "");

const everythingReported = async (): Promise<string> => {
  for (const task of scheduled) await task();
  const calls = [logger.error, logger.warn, logger.info, sentry.captureException].flatMap(
    (reporter) => vi.mocked(reporter).mock.calls,
  );
  return calls.flat().map(textOf).join("\n");
};

beforeEach(() => {
  vi.clearAllMocks();
  scheduled.length = 0;
  vi.stubEnv("NEXT_RUNTIME", "nodejs");
});

afterEach(() => {
  vi.unstubAllEnvs();
});

// The stream fails after its first part, as a broken upload does.
const brokenUpload = (url: string, contentType: string, firstPart: string): Request => {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(firstPart));
    },
    pull(controller) {
      controller.error(new Error("The connection was reset"));
    },
  });
  const init: RequestInit & { duplex: "half" } = {
    method: "POST",
    headers: { "content-type": contentType },
    body,
    duplex: "half",
  };
  return new Request(url, init);
};

const brokenTokenRequest = (): Request =>
  brokenUpload(
    "http://localhost/oauth/token",
    "application/x-www-form-urlencoded",
    "grant_type=refresh_token&",
  );

describe("when the body of a token request breaks off", () => {
  it("answers invalid_request and reports no failure", async () => {
    const response = await tokenPOST(brokenTokenRequest());

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "invalid_request" });
    expect(await everythingReported()).toBe("");
    expect(sentry.captureException).not.toHaveBeenCalled();
  });
});

describe("when the body of a request to the MCP address breaks off", () => {
  it("answers 400 and reports no failure", async () => {
    const request = brokenUpload("http://localhost/mcp", "application/json", '{"jsonrpc":');

    const response = await mcpPOST(request);

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      jsonrpc: "2.0",
      id: null,
      error: { code: -32700, message: "Request body could not be read." },
    });
    expect(await everythingReported()).toBe("");
    expect(sentry.captureException).not.toHaveBeenCalled();
  });
});

const databaseWhereTheLastUseCannotBeWritten = () => ({
  select: () => ({
    from: (table: unknown) =>
      table === users
        ? { where: () => ({ limit: async () => [liveAccountRow] }) }
        : { innerJoin: () => ({ where: async () => [liveRow()] }) },
  }),
  update: () => ({ set: () => ({ where: () => Promise.reject(databaseError()) }) }),
});

describe("when the last use cannot be written", () => {
  it("answers 503 at the MCP address and reports no secret", async () => {
    database.getDb.mockImplementation(databaseWhereTheLastUseCannotBeWritten);

    const response = await mcpPOST(mcpRequest());

    expect(response.status).toBe(503);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.text()).toBe("");
    const reported = await everythingReported();
    expect(reported).toContain("connected_apps.unavailable");
    expect(reported).not.toContain(PLANTED_SECRET);
  });
});

describe.each([
  { failure: "no read answers", getDb: databaseWhereEveryReadFails },
  { failure: "the account read does not answer", getDb: databaseWhereTheAccountReadFails },
])("when $failure", ({ getDb }) => {
  beforeEach(() => {
    database.getDb.mockImplementation(getDb);
  });

  it.each([
    { grant: "a code exchange", request: exchangeRequest },
    { grant: "a refresh", request: refreshRequest },
  ])("answers 503 to $grant and reports no secret", async ({ request }) => {
    const response = await tokenPOST(request());

    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: "temporarily_unavailable" });
    expect(response.headers.get("cache-control")).toBe("no-store");
    const reported = await everythingReported();
    expect(reported).not.toContain(PLANTED_SECRET);
    expect(reported).not.toBe("");
  });

  it("answers 503 without a body at the MCP address and reports no secret", async () => {
    const response = await mcpPOST(mcpRequest());

    expect(response.status).toBe(503);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("www-authenticate")).toBeNull();
    expect(await response.text()).toBe("");
    const reported = await everythingReported();
    expect(reported).not.toContain(PLANTED_SECRET);
    expect(reported).not.toBe("");
  });
});
