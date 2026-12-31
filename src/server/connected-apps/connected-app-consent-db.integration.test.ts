// @vitest-environment node
//
// A connected app from the authorize page to its disconnect, against real rows: the real page, the
// real sign-in and session callbacks, the real routes, the token endpoint and the MCP address. Every
// code comes from the POST and every token from the token endpoint. Every test runs in a transaction
// that is rolled back.

import { createHash, randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import type { Session } from "next-auth";
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/server/db/schema";
import type { Database } from "@/server/db/client";
import { skipWithoutDatabase } from "@/server/testing/database-url";

const routeState = vi.hoisted(() => ({
  transaction: null as Database | null,
  actorUserId: null as string | null,
  actorRole: "candidate" as string,
  storedObjects: new Map<string, { sizeBytes: number; contentType: string | null }>(),
  scheduled: [] as Array<() => unknown>,
}));

const { browser, redisCounts, beforeCount, searchOpenCompetitions } = vi.hoisted(() => ({
  // The token in the browser's cookie.
  browser: { token: {} as Record<string, unknown> },
  redisCounts: new Map<string, number>(),
  // Runs when a limit is counted, which the POST does between reading the session and writing.
  beforeCount: { run: async (): Promise<void> => {} },
  searchOpenCompetitions: vi.fn(),
}));

vi.mock("@/server/db/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/db/client")>();
  return { ...actual, getDb: () => routeState.transaction ?? actual.getDb() };
});
vi.mock("@auth/drizzle-adapter", () => ({ DrizzleAdapter: vi.fn(() => ({})) }));
vi.mock("@/config/env.server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/config/env.server")>();
  return {
    ...actual,
    assertRuntimeEnv: vi.fn(),
    serverEnv: { ...actual.serverEnv, redisUrl: "redis://stand-in" },
  };
});
vi.mock("@/server/redis/client", () => ({
  getRedisClient: () => ({
    status: "ready",
    incr: async (key: string) => {
      await beforeCount.run();
      const count = (redisCounts.get(key) ?? 0) + 1;
      redisCounts.set(key, count);
      return count;
    },
    expire: async () => 1,
    ttl: async () => 60,
    get: async () => null,
    set: async () => "OK",
  }),
}));
vi.mock("next-auth", () => ({
  getServerSession: async (options: {
    callbacks: {
      jwt: (args: unknown) => Promise<Record<string, unknown>>;
      session: (args: unknown) => Promise<Session>;
    };
  }) => {
    const token = await options.callbacks.jwt({ token: { ...browser.token } });
    return options.callbacks.session({ session: { user: {}, expires: "2099-01-01" }, token });
  },
}));
vi.mock("next/navigation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/navigation")>()),
  redirect: (address: string) => {
    throw Object.assign(new Error("redirected"), { address });
  },
}));
vi.mock("@/server/language/request-language", () => ({ readRequestLanguage: async () => "id" }));
vi.mock("@/server/open-api/open-competitions", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/open-api/open-competitions")>()),
  searchOpenCompetitions,
}));

import { DELETE as disconnectDELETE } from "@/app/api/v1/me/connected-apps/[appKey]/route";
import { POST as allowPOST } from "@/app/api/v1/me/connected-apps/route";
import { POST as mcpPOST } from "@/app/mcp/route";
import { ConsentForm } from "@/app/oauth/authorize/consent-form";
import AuthorizePage from "@/app/oauth/authorize/page";
import { POST as tokenPOST } from "@/app/oauth/token/route";
import { resolveSiteOrigin } from "@/config/site-url";
import { logger } from "@/lib/logger";
import { authOptions } from "@/server/auth/auth.config";
import { CONNECTED_APP_CLIENTS } from "@/server/connected-apps/connected-app-clients";
import { listConnectedApps } from "@/server/connected-apps/connected-app-list-service";
import {
  bindRouteState,
  closeFixtureDatabase,
  inRollback,
  seedUser,
} from "@/server/testing/open-competition-fixtures";

bindRouteState(routeState);
afterAll(closeFixtureDatabase);

beforeEach(() => {
  vi.clearAllMocks();
  redisCounts.clear();
  browser.token = {};
  beforeCount.run = async () => {};
  vi.spyOn(logger, "info").mockImplementation(() => {});
  vi.spyOn(logger, "warn").mockImplementation(() => {});
  vi.spyOn(logger, "error").mockImplementation(() => {});
  searchOpenCompetitions.mockResolvedValue({
    data: [],
    meta: { total: 0, page: 1, limit: 10, totalPages: 0 },
  });
});

const CLIENT = CONNECTED_APP_CLIENTS[0]!;
const VERIFIER = "v".repeat(43);
const CHALLENGE = createHash("sha256").update(VERIFIER).digest("base64url");
const STATE = "state &#+ é 漢";
const HOUR_MS = 60 * 60 * 1000;

const AUTHORIZE_QUERY = {
  response_type: "code",
  client_id: CLIENT.clientId,
  redirect_uri: CLIENT.redirectUri,
  code_challenge: CHALLENGE,
  code_challenge_method: "S256",
  state: STATE,
};

type Role = "candidate" | "recruiter";

/** Signs in through the real callback, at the given time, and keeps the token as the cookie. */
const signIn = async (userId: string, role: Role, at = new Date()): Promise<void> => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(at);
  try {
    const jwt = authOptions.callbacks!.jwt!;
    browser.token = await jwt({
      token: { sub: userId },
      user: { id: userId, role },
      account: null,
    } as unknown as Parameters<typeof jwt>[0]);
  } finally {
    vi.useRealTimers();
  }
};

type Opened = { element: ReactElement<Record<string, unknown>> } | { redirectedTo: string };

const openAuthorizePage = async (
  query: Record<string, string> = AUTHORIZE_QUERY,
): Promise<Opened> => {
  try {
    const element = await AuthorizePage({ searchParams: Promise.resolve(query) });
    return { element: element as ReactElement<Record<string, unknown>> };
  } catch (error) {
    const { address } = error as { address?: string };
    if (!address) throw error;
    return { redirectedTo: address };
  }
};

const findElement = (node: ReactNode, type: unknown): ReactElement | null => {
  if (Array.isArray(node)) {
    return node.map((child) => findElement(child, type)).find(Boolean) ?? null;
  }
  if (!isValidElement<{ children?: ReactNode }>(node)) return null;
  if (node.type === type) return node;
  return findElement(node.props.children, type);
};

type Form = {
  query: string;
  expectedUserId: string;
  declineAddress: string;
  scopes: readonly string[];
};

// What the consent screen hands to its form is what a press sends.
const formOfConsent = async (query?: Record<string, string>): Promise<Form> => {
  const opened = await openAuthorizePage(query);
  if (!("element" in opened)) throw new Error(`Redirected to ${opened.redirectedTo}`);
  const screen = opened.element.type as (props: unknown) => ReactNode;
  const form = findElement(screen(opened.element.props), ConsentForm);
  if (!form) throw new Error("The page shows no consent form");
  return form.props as Form;
};

// Sends every permission of the form it is given as ticked.
const press = (form: {
  query: string;
  expectedUserId: string;
  scopes: readonly string[];
}): Promise<Response> =>
  allowPOST(
    new Request("http://localhost/api/v1/me/connected-apps", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-expected-user-id": form.expectedUserId,
      },
      body: JSON.stringify({ query: form.query, scopes: form.scopes }),
    }),
  );

const codeOf = async (response: Response): Promise<string> => {
  expect(response.status).toBe(200);
  const { redirectTo } = (await response.json()) as { redirectTo: string };
  return new URL(redirectTo).searchParams.get("code")!;
};

const postToken = (params: Record<string, string>): Promise<Response> =>
  tokenPOST(
    new Request("http://localhost/oauth/token", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(params).toString(),
    }),
  );

const exchange = (code: string): Promise<Response> =>
  postToken({
    grant_type: "authorization_code",
    client_id: CLIENT.clientId,
    code,
    redirect_uri: CLIENT.redirectUri,
    code_verifier: VERIFIER,
  });

const callSearchTool = (accessToken: string): Promise<Response> => {
  const meta = {
    "io.modelcontextprotocol/protocolVersion": "2026-07-28",
    "io.modelcontextprotocol/clientInfo": { name: "test", version: "1" },
    "io.modelcontextprotocol/clientCapabilities": {},
  };
  return mcpPOST(
    new Request("http://localhost/mcp", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        "MCP-Protocol-Version": "2026-07-28",
        "Mcp-Method": "tools/call",
        "Mcp-Name": "search_competitions",
        authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "search_competitions", arguments: {}, _meta: meta },
      }),
    }),
  );
};

const disconnect = (userId: string): Promise<Response> =>
  disconnectDELETE(
    new Request(`http://localhost/api/v1/me/connected-apps/${CLIENT.key}`, {
      method: "DELETE",
      headers: { "x-expected-user-id": userId },
    }),
    { params: Promise.resolve({ appKey: CLIENT.key }) },
  );

const grantsOf = (tx: Database, userId: string) =>
  tx.select().from(schema.connectedAppGrants).where(eq(schema.connectedAppGrants.userId, userId));

const codeCount = async (tx: Database, userId: string): Promise<number> => {
  const codes = await tx
    .select({ id: schema.connectedAppCodes.id })
    .from(schema.connectedAppCodes)
    .innerJoin(
      schema.connectedAppGrants,
      eq(schema.connectedAppGrants.id, schema.connectedAppCodes.grantId),
    )
    .where(eq(schema.connectedAppGrants.userId, userId));
  return codes.length;
};

const changeUser = async (
  tx: Database,
  userId: string,
  values: Partial<typeof schema.users.$inferInsert>,
): Promise<void> => {
  await tx.update(schema.users).set(values).where(eq(schema.users.id, userId));
};

describe.skipIf(skipWithoutDatabase)("the whole way through", () => {
  it.each(["candidate", "recruiter"] as const)(
    "connects a %s and disconnects them again",
    async (role) => {
      await inRollback(async (tx) => {
        const userId = await seedUser(tx, "way", role);

        const signedOut = await openAuthorizePage();
        if (!("redirectedTo" in signedOut)) throw new Error("The page showed to nobody");
        const login = new URL(signedOut.redirectedTo, "http://localhost");
        expect(login.pathname).toBe("/auth/login");
        const returnPath = new URL(login.searchParams.get("callbackUrl")!, "http://localhost");
        expect(returnPath.pathname).toBe("/oauth/authorize");
        expect(Object.fromEntries(returnPath.searchParams)).toEqual(AUTHORIZE_QUERY);

        await signIn(userId, role);
        const form = await formOfConsent();
        expect(form.expectedUserId).toBe(userId);

        const allowed = await press(form);
        const { redirectTo } = (await allowed.json()) as { redirectTo: string };
        const callback = new URL(redirectTo);
        expect(`${callback.origin}${callback.pathname}`).toBe(CLIENT.redirectUri);
        expect(callback.searchParams.get("state")).toBe(STATE);
        expect(callback.searchParams.get("iss")).toBe(resolveSiteOrigin());

        const exchanged = await exchange(callback.searchParams.get("code")!);
        expect(exchanged.status).toBe(200);
        const tokens = (await exchanged.json()) as {
          access_token: string;
          refresh_token: string;
        };

        expect((await callSearchTool(tokens.access_token)).status).toBe(200);
        expect(await listConnectedApps(userId)).toHaveLength(1);

        expect((await disconnect(userId)).status).toBe(204);

        expect((await callSearchTool(tokens.access_token)).status).toBe(401);
        const refreshed = await postToken({
          grant_type: "refresh_token",
          client_id: CLIENT.clientId,
          refresh_token: tokens.refresh_token,
        });
        expect(refreshed.status).toBe(400);
        expect(await listConnectedApps(userId)).toEqual([]);
      });
    },
  );

  it("the consent page knows that a reused code ended the connection", async () => {
    await inRollback(async (tx) => {
      const userId = await seedUser(tx, "reused", "candidate");
      await signIn(userId, "candidate");
      const code = await codeOf(await press(await formOfConsent()));
      expect((await exchange(code)).status).toBe(200);
      expect((await exchange(code)).status).toBe(400);

      const opened = await openAuthorizePage();

      if (!("element" in opened)) throw new Error(`Redirected to ${opened.redirectedTo}`);
      const [grant] = await grantsOf(tx, userId);
      expect(grant!.endedReason).toBe("code_reused");
      expect(opened.element.props.endedByReuseAt).toEqual(grant!.endedAt);
    });
  });

  it("gives the app an error and no code when the person declines", async () => {
    await inRollback(async (tx) => {
      const userId = await seedUser(tx, "decline", "candidate");
      await signIn(userId, "candidate");

      const form = await formOfConsent();

      const declined = new URL(form.declineAddress);
      expect(`${declined.origin}${declined.pathname}`).toBe(CLIENT.redirectUri);
      expect(Object.fromEntries(declined.searchParams)).toEqual({
        error: "access_denied",
        state: STATE,
        iss: resolveSiteOrigin(),
      });
      expect(await grantsOf(tx, userId)).toEqual([]);
    });
  });
});

describe.skipIf(skipWithoutDatabase)("a press that must write nothing", () => {
  it.each([
    ["another redirect address", { redirect_uri: "https://evil.example/cb" }],
    ["another client", { client_id: "https://evil.example/app" }],
    ["another resource", { resource: "https://evil.example/mcp" }],
  ])("writes no grant and no code for %s", async (_case, change) => {
    await inRollback(async (tx) => {
      const userId = await seedUser(tx, "refused", "candidate");
      await signIn(userId, "candidate");
      const query = new URLSearchParams({ ...AUTHORIZE_QUERY, ...change }).toString();

      const response = await press({ query, expectedUserId: userId, scopes: ["repost_details"] });

      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({ error: { code: "invalid_request" } });
      expect(await grantsOf(tx, userId)).toEqual([]);
      expect(await codeCount(tx, userId)).toBe(0);
    });
  });

  it("refuses the older tab of two, and writes nothing for either account", async () => {
    await inRollback(async (tx) => {
      const firstId = await seedUser(tx, "tab_first", "candidate");
      const secondId = await seedUser(tx, "tab_second", "candidate");
      await signIn(firstId, "candidate");
      const olderTab = await formOfConsent();
      await signIn(secondId, "candidate");

      const response = await press(olderTab);

      expect(response.status).toBe(409);
      expect(await grantsOf(tx, firstId)).toEqual([]);
      expect(await grantsOf(tx, secondId)).toEqual([]);
    });
  });

  it.each([
    ["a role that became staff", { role: "platform_ops" as const }, 403],
    ["a suspension", { suspendedAt: new Date() }, 403],
  ])("refuses a press after %s on a page opened before it", async (_case, change, status) => {
    await inRollback(async (tx) => {
      const userId = await seedUser(tx, "changed", "candidate");
      await signIn(userId, "candidate");
      const form = await formOfConsent();
      await changeUser(tx, userId, change);

      const response = await press(form);

      expect(response.status).toBe(status);
      expect(await grantsOf(tx, userId)).toEqual([]);
    });
  });

  it("refuses a press after a password change", async () => {
    await inRollback(async (tx) => {
      const userId = await seedUser(tx, "password_before", "candidate");
      await signIn(userId, "candidate", new Date(Date.now() - HOUR_MS));
      const form = await formOfConsent();
      await changeUser(tx, userId, { sessionsInvalidBefore: new Date() });

      const response = await press(form);

      expect(response.status).toBe(401);
      expect(await grantsOf(tx, userId)).toEqual([]);
    });
  });

  it("gives no live connection when the password changes while the press is served", async () => {
    await inRollback(async (tx) => {
      const userId = await seedUser(tx, "password_during", "candidate");
      await signIn(userId, "candidate", new Date(Date.now() - HOUR_MS));
      const form = await formOfConsent();
      beforeCount.run = () =>
        changeUser(tx, userId, { sessionsInvalidBefore: new Date(Date.now() - 1000) });

      const code = await codeOf(await press(form));
      beforeCount.run = async () => {};

      const exchanged = await exchange(code);
      expect(exchanged.status).toBe(400);
      expect(await listConnectedApps(userId)).toEqual([]);
    });
  });
});

describe.skipIf(skipWithoutDatabase)("the accounts that cannot connect", () => {
  const screenNameOf = (opened: Opened): string =>
    "element" in opened ? (opened.element.type as { name: string }).name : opened.redirectedTo;

  it("shows a staff account its own notice", async () => {
    await inRollback(async (tx) => {
      const userId = await seedUser(tx, "staff", "candidate");
      await changeUser(tx, userId, { role: "platform_ops" });
      await signIn(userId, "candidate");

      expect(screenNameOf(await openAuthorizePage())).toBe("StaffAccountNotice");
    });
  });

  it("sends a suspended account to its own page", async () => {
    await inRollback(async (tx) => {
      const userId = await seedUser(tx, "suspended", "candidate");
      await signIn(userId, "candidate");
      await changeUser(tx, userId, { suspendedAt: new Date() });

      expect(screenNameOf(await openAuthorizePage())).toBe("/suspended");
    });
  });
});

type MembershipInsert = typeof schema.institutionMemberships.$inferInsert;

// Planted directly: what an account may be offered depends on the membership row alone.
const seedMembership = async (
  tx: Database,
  userId: string,
  membershipRole: MembershipInsert["membershipRole"],
  status: MembershipInsert["status"] = "active",
): Promise<void> => {
  const suffix = randomUUID().slice(0, 8);
  const [institution] = await tx
    .insert(schema.institutions)
    .values({
      slug: `consent-${suffix}`,
      displayName: `Institusi ${suffix}`,
      institutionType: "company",
    })
    .returning({ id: schema.institutions.id });
  await tx
    .insert(schema.institutionMemberships)
    .values({ institutionId: institution!.id, userId, membershipRole, status });
};

const BOTH = ["repost_details", "competitions_view"];
// What a request that names no scope asks of an account that manages an institution.
const EVERY_READING = [...BOTH, "candidate_view"];

const signedInOwner = async (tx: Database, label: string): Promise<string> => {
  const userId = await seedUser(tx, label, "recruiter");
  await seedMembership(tx, userId, "institution_owner");
  await signIn(userId, "recruiter");
  return userId;
};

type Tokens = { access_token: string; scope: string };

const tokensOf = async (response: Response): Promise<Tokens> => {
  const exchanged = await exchange(await codeOf(response));
  expect(exchanged.status).toBe(200);
  return (await exchanged.json()) as Tokens;
};

const scopesOfGrants = async (tx: Database, userId: string) =>
  (await grantsOf(tx, userId)).map((grant) => grant.scopes);

describe.skipIf(skipWithoutDatabase)("who is offered the permission to see competitions", () => {
  it.each(["institution_owner", "institution_staff"] as const)(
    "offers every reading permission to an active %s",
    async (membershipRole) => {
      await inRollback(async (tx) => {
        const userId = await seedUser(tx, "offered", "candidate");
        await seedMembership(tx, userId, membershipRole);
        await signIn(userId, "candidate");

        expect((await formOfConsent(AUTHORIZE_QUERY)).scopes).toEqual(EVERY_READING);
      });
    },
  );

  it.each([
    ["institution_member", "active"],
    ["institution_owner", "revoked"],
    ["institution_staff", "inactive"],
    ["institution_owner", "invited"],
  ] as const)(
    "does not offer it to a %s whose membership is %s",
    async (membershipRole, status) => {
      await inRollback(async (tx) => {
        const userId = await seedUser(tx, "not_offered", "candidate");
        await seedMembership(tx, userId, membershipRole, status);
        await signIn(userId, "candidate");

        expect((await formOfConsent(AUTHORIZE_QUERY)).scopes).toEqual([
          "repost_details",
          "candidate_view",
        ]);
      });
    },
  );
});

describe.skipIf(skipWithoutDatabase)("the permissions a press gives", () => {
  it.each([
    ["both", BOTH, BOTH, "repost_details competitions_view"],
    ["the reposts alone", ["repost_details"], ["repost_details"], "repost_details"],
    ["the competitions alone", ["competitions_view"], ["competitions_view"], "competitions_view"],
    [
      "an unknown one beside one",
      ["repost_details", "everything"],
      ["repost_details"],
      "repost_details",
    ],
  ])("gives an owner who ticked %s exactly that", async (_case, ticked, scopes, tokenScope) => {
    await inRollback(async (tx) => {
      const userId = await signedInOwner(tx, "ticked");
      const form = await formOfConsent(AUTHORIZE_QUERY);

      const tokens = await tokensOf(await press({ ...form, scopes: ticked }));

      expect(await scopesOfGrants(tx, userId)).toEqual([scopes]);
      expect(tokens.scope).toBe(tokenScope);
    });
  });

  it("gives no permission that was not asked", async () => {
    await inRollback(async (tx) => {
      const userId = await signedInOwner(tx, "not_asked");
      const form = await formOfConsent({ ...AUTHORIZE_QUERY, scope: "repost_details" });

      await codeOf(await press({ ...form, scopes: BOTH }));

      expect(await scopesOfGrants(tx, userId)).toEqual([["repost_details"]]);
    });
  });

  it.each([
    ["ticked", ["repost_details", "candidate_saves"]],
    ["not ticked", ["repost_details"]],
  ])("holds candidate_saves only when it was ticked: %s", async (_case, ticked) => {
    await inRollback(async (tx) => {
      const userId = await signedInOwner(tx, "saves");
      const scope = "repost_details candidate_saves";
      const form = await formOfConsent({ ...AUTHORIZE_QUERY, scope });
      expect(form.scopes).toEqual(["repost_details", "candidate_saves"]);

      await codeOf(await press({ ...form, scopes: ticked }));

      expect(await scopesOfGrants(tx, userId)).toEqual([ticked]);
    });
  });

  const ALL_THREE = ["repost_details", "competitions_view", "competitions_draft"];
  const ASKS_ALL_THREE = { ...AUTHORIZE_QUERY, scope: ALL_THREE.join(" ") };

  it("stores no grant of the draft permission sent without the view permission", async () => {
    await inRollback(async (tx) => {
      const userId = await signedInOwner(tx, "draft_without_view");
      const form = await formOfConsent(ASKS_ALL_THREE);

      await codeOf(await press({ ...form, scopes: ["repost_details", "competitions_draft"] }));

      expect(await scopesOfGrants(tx, userId)).toEqual([["repost_details"]]);
    });
  });

  it("writes no grant when the draft permission is sent alone", async () => {
    await inRollback(async (tx) => {
      const userId = await signedInOwner(tx, "draft_alone");
      const form = await formOfConsent(ASKS_ALL_THREE);

      const response = await press({ ...form, scopes: ["competitions_draft"] });

      expect(response.status).toBe(400);
      expect(await grantsOf(tx, userId)).toEqual([]);
    });
  });

  it("leaves a permission that was shown and not ticked out of the grant", async () => {
    await inRollback(async (tx) => {
      const userId = await signedInOwner(tx, "not_ticked");
      const form = await formOfConsent(ASKS_ALL_THREE);
      expect(form.scopes).toEqual(ALL_THREE);

      await codeOf(await press({ ...form, scopes: BOTH }));

      expect(await scopesOfGrants(tx, userId)).toEqual([BOTH]);
    });
  });

  it("gives a person without an institution the candidate view alone when only it is ticked", async () => {
    await inRollback(async (tx) => {
      const userId = await seedUser(tx, "candidate_view", "candidate");
      await signIn(userId, "candidate");
      const form = await formOfConsent(AUTHORIZE_QUERY);

      const tokens = await tokensOf(await press({ ...form, scopes: ["candidate_view"] }));

      expect(await scopesOfGrants(tx, userId)).toEqual([["candidate_view"]]);
      expect(tokens.scope).toBe("candidate_view");
    });
  });

  it("writes no grant when nothing is ticked", async () => {
    await inRollback(async (tx) => {
      const userId = await signedInOwner(tx, "none");
      const form = await formOfConsent(AUTHORIZE_QUERY);

      const response = await press({ ...form, scopes: [] });

      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({ error: { code: "invalid_request" } });
      expect(await grantsOf(tx, userId)).toEqual([]);
    });
  });

  it("takes the organizer permission from an account without an institution", async () => {
    await inRollback(async (tx) => {
      const userId = await seedUser(tx, "no_institution", "candidate");
      await signIn(userId, "candidate");
      const form = await formOfConsent(AUTHORIZE_QUERY);

      await codeOf(await press({ ...form, scopes: BOTH }));

      expect(await scopesOfGrants(tx, userId)).toEqual([["repost_details"]]);
    });
  });

  it("writes no grant when such an account sends only the organizer permission", async () => {
    await inRollback(async (tx) => {
      const userId = await seedUser(tx, "only_organizer", "candidate");
      await signIn(userId, "candidate");
      const form = await formOfConsent(AUTHORIZE_QUERY);
      const query = new URLSearchParams({ ...AUTHORIZE_QUERY, scope: "competitions_view" });

      const response = await press({
        ...form,
        query: query.toString(),
        scopes: ["competitions_view"],
      });

      expect(response.status).toBe(400);
      expect(await grantsOf(tx, userId)).toEqual([]);
    });
  });
});

describe.skipIf(skipWithoutDatabase)("a permission that a new consent leaves out", () => {
  it("leaves the older connection at the press and ends it at the exchange", async () => {
    await inRollback(async (tx) => {
      const userId = await signedInOwner(tx, "unticked_later");
      const older = await tokensOf(await press(await formOfConsent(AUTHORIZE_QUERY)));
      const [olderGrant] = await grantsOf(tx, userId);
      // Every row of one rolled-back test is made at the same instant, so its age is written here.
      await tx
        .update(schema.connectedAppGrants)
        .set({ createdAt: new Date(Date.now() - HOUR_MS) })
        .where(eq(schema.connectedAppGrants.id, olderGrant!.id));
      const form = await formOfConsent(AUTHORIZE_QUERY);

      const code = await codeOf(await press({ ...form, scopes: ["repost_details"] }));

      expect((await callSearchTool(older.access_token)).status).toBe(200);
      expect((await listConnectedApps(userId))[0]!.scopes).toEqual(EVERY_READING);

      expect((await exchange(code)).status).toBe(200);

      expect((await callSearchTool(older.access_token)).status).toBe(401);
      expect((await listConnectedApps(userId))[0]!.scopes).toEqual(["repost_details"]);
      const ended = (await grantsOf(tx, userId)).find((grant) => grant.id === olderGrant!.id);
      expect(ended!.endedReason).toBe("disconnected");
    });
  });
});
