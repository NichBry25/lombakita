// @vitest-environment node
//
// The answer of the consent page, with the real session and access gates. Only the session source,
// the write of the grant, the limit's counter and Sentry are stand-ins.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CONNECTED_APP_CLIENTS } from "@/server/connected-apps/connected-app-clients";

const { getServerSession, allowConnectedApp, managesAnInstitution, sentryCapture, counts } =
  vi.hoisted(() => ({
    getServerSession: vi.fn(),
    allowConnectedApp: vi.fn(),
    managesAnInstitution: vi.fn(),
    sentryCapture: vi.fn(),
    counts: new Map<string, number>(),
  }));

vi.mock("next-auth", () => ({ getServerSession }));
vi.mock("@/server/auth/auth.config", () => ({ authOptions: {} }));
vi.mock("@/server/db/client", () => ({ getDb: vi.fn() }));
vi.mock("@/config/env.server", () => ({
  serverEnv: { appBaseUrl: "https://lombakita.local", appEnv: "test" },
}));
vi.mock("@/server/connected-apps/connected-app-grant-service", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/connected-apps/connected-app-grant-service")>()),
  allowConnectedApp,
}));
vi.mock("@/server/institution-workspace/managed-institution-check", () => ({
  managesAnInstitution,
}));
vi.mock("@/server/redis/rate-limit", () => ({
  checkFixedWindowLimit: async (params: { key: string; limit: number }) => {
    const count = (counts.get(params.key) ?? 0) + 1;
    counts.set(params.key, count);
    return { allowed: count <= params.limit, retryAfterSeconds: 60 };
  },
}));
vi.mock("@/server/observability/report-unexpected-error", () => ({
  reportUnexpectedError: sentryCapture,
  captureInSentryAfterResponse: (send: { capture: (sentry: unknown) => void }) =>
    send.capture({ captureException: sentryCapture }),
}));

import { POST } from "./route";

const CLIENT = CONNECTED_APP_CLIENTS[0]!;
const CHALLENGE = "PlantedChallenge".padEnd(43, "x");
const STATE = "PlantedState&#+é漢";
const CODE = "PlantedCode";
const SIGNED_IN_AT_MS = 1_700_000_000_000;

const REQUEST = {
  response_type: "code",
  client_id: CLIENT.clientId,
  redirect_uri: CLIENT.redirectUri,
  code_challenge: CHALLENGE,
  code_challenge_method: "S256",
  state: STATE,
};

const queryOf = (changes: Record<string, string> = {}): string =>
  new URLSearchParams({ ...REQUEST, ...changes }).toString();

const sessionOf = (user: Record<string, unknown> = {}) => ({
  user: {
    id: "user-1",
    role: "candidate",
    verifiedRoles: ["candidate"],
    mfaStatus: "not_applicable",
    signedInAtMs: SIGNED_IN_AT_MS,
    ...user,
  },
});

type Sent = { body?: string; headers?: Record<string, string> };

const bodyOf = (query: string, scopes: unknown = ["repost_details"]): string =>
  JSON.stringify({ query, scopes });

const press = ({
  body = bodyOf(queryOf()),
  headers = { "x-expected-user-id": "user-1" },
}: Sent = {}): Promise<Response> =>
  POST(
    new Request("https://lombakita.local/api/v1/me/connected-apps", {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body,
    }),
  );

const errorCodeOf = async (response: Response): Promise<string> => {
  const body = (await response.json()) as { error: { code: string } };
  return body.error.code;
};

const written: unknown[][] = [];

beforeEach(() => {
  vi.clearAllMocks();
  counts.clear();
  written.length = 0;
  for (const level of ["log", "warn", "error"] as const) {
    vi.spyOn(console, level).mockImplementation((...args) => {
      written.push(args);
    });
  }
  getServerSession.mockResolvedValue(sessionOf());
  managesAnInstitution.mockResolvedValue(false);
  allowConnectedApp.mockResolvedValue({ status: "allowed", code: CODE });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("the press of Izinkan", () => {
  it("allows the app and answers the address to go back to", async () => {
    const response = await press();

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const { redirectTo } = (await response.json()) as { redirectTo: string };
    const address = new URL(redirectTo);
    expect(`${address.origin}${address.pathname}`).toBe(CLIENT.redirectUri);
    expect(Object.fromEntries(address.searchParams)).toEqual({
      code: CODE,
      state: STATE,
      iss: "https://lombakita.local",
    });
    expect(allowConnectedApp.mock.calls).toEqual([
      [
        {
          userId: "user-1",
          client: CLIENT,
          scopes: ["repost_details"],
          codeChallenge: CHALLENGE,
          sessionSignedInAt: new Date(SIGNED_IN_AT_MS),
        },
      ],
    ]);
  });

  it("answers no address when the account may not be allowed any more", async () => {
    allowConnectedApp.mockResolvedValue({ status: "refused" });

    const response = await press();

    expect(response.status).toBe(403);
    expect(await errorCodeOf(response)).toBe("forbidden");
  });
});

describe("who may press", () => {
  it.each([
    ["no session", null, 401, "unauthenticated"],
    ["an account with no role", sessionOf({ role: undefined }), 401, "unauthenticated"],
    [
      "a suspended account",
      sessionOf({ suspendedAt: "2026-01-01T00:00:00Z" }),
      403,
      "account_suspended",
    ],
    [
      "an account that cannot be read",
      sessionOf({ accountStateUnavailable: true }),
      503,
      "account_state_unavailable",
    ],
    [
      "platform_ops",
      sessionOf({ role: "platform_ops", verifiedRoles: [], mfaStatus: "satisfied" }),
      403,
      "forbidden",
    ],
    [
      "finance_ops",
      sessionOf({ role: "finance_ops", verifiedRoles: ["candidate"], mfaStatus: "satisfied" }),
      403,
      "forbidden",
    ],
    [
      "reviewer_or_judge",
      sessionOf({ role: "reviewer_or_judge", mfaStatus: "satisfied" }),
      403,
      "forbidden",
    ],
    [
      "a session without its sign-in time",
      sessionOf({ signedInAtMs: undefined }),
      401,
      "unauthenticated",
    ],
  ])("refuses %s and writes nothing", async (_case, session, status, code) => {
    getServerSession.mockResolvedValue(session);

    const response = await press();

    expect(response.status).toBe(status);
    expect(await errorCodeOf(response)).toBe(code);
    expect(allowConnectedApp).not.toHaveBeenCalled();
  });

  it("allows a recruiter", async () => {
    getServerSession.mockResolvedValue(sessionOf({ role: "recruiter" }));

    const response = await press();

    expect(response.status).toBe(200);
  });

  it("refuses a request that names no account, and writes nothing", async () => {
    const response = await press({ headers: {} });

    expect(response.status).toBe(409);
    expect(await errorCodeOf(response)).toBe("session_user_mismatch");
    expect(allowConnectedApp).not.toHaveBeenCalled();
  });

  it("refuses the press of another account's page, and writes nothing", async () => {
    const response = await press({ headers: { "x-expected-user-id": "user-2" } });

    expect(response.status).toBe(409);
    expect(await errorCodeOf(response)).toBe("session_user_mismatch");
    expect(allowConnectedApp).not.toHaveBeenCalled();
  });

  it("answers a missing account exactly as a different one", async () => {
    const missing = await press({ headers: {} });
    const different = await press({ headers: { "x-expected-user-id": "user-2" } });

    expect(missing.status).toBe(different.status);
    expect(await missing.text()).toBe(await different.text());
  });
});

describe("the checks of the request, repeated on the body", () => {
  it.each([
    ["another client", queryOf({ client_id: "https://evil.example/app" })],
    ["another redirect address", queryOf({ redirect_uri: "https://evil.example/cb" })],
    ["the redirect address given twice", `${queryOf()}&redirect_uri=${CLIENT.redirectUri}`],
    ["a parameter given twice", `${queryOf()}&state=other`],
    ["another response type", queryOf({ response_type: "token" })],
    ["a challenge of the wrong shape", queryOf({ code_challenge: "short" })],
    ["another challenge method", queryOf({ code_challenge_method: "plain" })],
    ["another resource", queryOf({ resource: "https://evil.example/mcp" })],
    ["an unknown scope", queryOf({ scope: "everything" })],
    ["a state that is too long", queryOf({ state: "s".repeat(1025) })],
    ["a path that is too long", queryOf({ padding: "p".repeat(2048) })],
  ])("refuses %s, writes nothing and answers no address", async (_case, query) => {
    const response = await press({ body: bodyOf(query) });

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: { code: "invalid_request" } });
    expect(allowConnectedApp).not.toHaveBeenCalled();
  });

  it.each(["", "not json", "null", "{}", '{"query":5}'])(
    "refuses the body %j and writes nothing",
    async (body) => {
      const response = await press({ body });

      expect(response.status).toBe(400);
      expect(allowConnectedApp).not.toHaveBeenCalled();
    },
  );
});

describe("the ticked permissions", () => {
  const grantedScopes = (): unknown => allowConnectedApp.mock.calls[0]![0].scopes;

  it.each([
    ["no list", JSON.stringify({ query: queryOf() })],
    ["a text in place of the list", bodyOf(queryOf(), "repost_details")],
    ["a list that holds a number", bodyOf(queryOf(), ["repost_details", 5])],
    ["an empty list", bodyOf(queryOf(), [])],
    ["only an unknown permission", bodyOf(queryOf(), ["everything"])],
  ])("refuses %s and writes nothing", async (_case, body) => {
    const response = await press({ body });

    expect(response.status).toBe(400);
    expect(await errorCodeOf(response)).toBe("invalid_request");
    expect(allowConnectedApp).not.toHaveBeenCalled();
  });

  it("gives both to an account that manages an institution", async () => {
    managesAnInstitution.mockResolvedValue(true);

    await press({ body: bodyOf(queryOf(), ["competitions_view", "repost_details"]) });

    expect(grantedScopes()).toEqual(["repost_details", "competitions_view"]);
    expect(managesAnInstitution).toHaveBeenCalledWith("user-1");
  });

  const ALL_THREE = ["repost_details", "competitions_view", "competitions_draft"];
  const asksAllThree = queryOf({ scope: ALL_THREE.join(" ") });

  it("gives no draft permission sent without the view permission", async () => {
    managesAnInstitution.mockResolvedValue(true);

    await press({ body: bodyOf(asksAllThree, ["repost_details", "competitions_draft"]) });

    expect(grantedScopes()).toEqual(["repost_details"]);
  });

  it("refuses the draft permission sent alone and writes nothing", async () => {
    managesAnInstitution.mockResolvedValue(true);

    const response = await press({ body: bodyOf(asksAllThree, ["competitions_draft"]) });

    expect(response.status).toBe(400);
    expect(await errorCodeOf(response)).toBe("invalid_request");
    expect(allowConnectedApp).not.toHaveBeenCalled();
  });

  it("leaves out a permission that was shown and not ticked", async () => {
    managesAnInstitution.mockResolvedValue(true);

    await press({ body: bodyOf(asksAllThree, ["repost_details", "competitions_view"]) });

    expect(grantedScopes()).toEqual(["repost_details", "competitions_view"]);
  });

  it("gives no permission that was not asked", async () => {
    managesAnInstitution.mockResolvedValue(true);
    const query = queryOf({ scope: "repost_details" });

    await press({ body: bodyOf(query, ["repost_details", "competitions_view"]) });

    expect(grantedScopes()).toEqual(["repost_details"]);
  });
});

describe("the limit on presses", () => {
  it("allows 20 a minute for one account and refuses the next", async () => {
    for (let count = 0; count < 20; count += 1) {
      expect((await press()).status).toBe(200);
    }

    const response = await press();

    expect(response.status).toBe(429);
    expect(response.headers.get("retry-after")).toBe("60");
    expect(await errorCodeOf(response)).toBe("rate_limited");
    expect(allowConnectedApp).toHaveBeenCalledTimes(20);
    expect([...counts.keys()]).toEqual(["rl:connected-app-consent:user-1"]);
  });
});

describe("what a failure writes down", () => {
  const plantedEverywhere = () => JSON.stringify([written, sentryCapture.mock.calls]);
  // An error's message is not a field JSON writes, so it is read on its own.
  const capturedMessages = () =>
    sentryCapture.mock.calls.flat().map((entry) => (entry instanceof Error ? entry.message : ""));

  it("holds neither the state, the challenge nor a code when the database fails", async () => {
    const parameters = `Failed query: insert params: ${STATE},${CHALLENGE},${CODE}`;
    allowConnectedApp.mockRejectedValue(new Error(parameters));

    const response = await press();

    expect(response.status).toBe(503);
    expect(await errorCodeOf(response)).toBe("temporarily_unavailable");
    expect(written.length).toBeGreaterThan(0);
    expect(sentryCapture).toHaveBeenCalled();
    for (const planted of ["PlantedState", "PlantedChallenge", "PlantedCode"]) {
      expect(plantedEverywhere()).not.toContain(planted);
      expect(capturedMessages().join()).not.toContain(planted);
    }
  });

  it("holds only the host of a refused address", async () => {
    const query = queryOf({ redirect_uri: "https://evil.example/PlantedPath" });

    await press({ body: bodyOf(query) });

    expect(JSON.stringify(written)).toContain("evil.example");
    for (const planted of ["PlantedState", "PlantedChallenge", "PlantedPath"]) {
      expect(plantedEverywhere()).not.toContain(planted);
    }
  });

  it("holds neither the state nor the challenge for a refused body", async () => {
    await press({ body: bodyOf(queryOf({ response_type: "token" })) });
    await press({ body: `{"query":"${queryOf()}` });

    for (const planted of ["PlantedState", "PlantedChallenge"]) {
      expect(plantedEverywhere()).not.toContain(planted);
    }
  });
});
