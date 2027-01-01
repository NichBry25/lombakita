// @vitest-environment node
//
// The tool that needs a person, through the POST of the MCP address against real rows. Every person
// is connected through the allow route and the token endpoint, every repost is made through the
// production routes, and the Redis client is a stand-in that keeps real counts and real texts.
// Every test runs in a transaction that is rolled back.

import { createHash } from "node:crypto";
import { inspect } from "node:util";
import { eq } from "drizzle-orm";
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

const { redisState, sentryCapture } = vi.hoisted(() => ({
  redisState: { counts: new Map<string, number>(), texts: new Map<string, string>() },
  sentryCapture: vi.fn(),
}));

vi.mock("@/server/async/enqueue", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/async/enqueue")>();
  const spiedEnqueues = Object.fromEntries(
    Object.keys(actual)
      .filter((name) => name.startsWith("enqueue"))
      .map((name) => [name, vi.fn(async () => ({}))]),
  );
  return { ...actual, ...spiedEnqueues };
});

vi.mock("@/server/storage/r2.client", () => ({
  isR2Available: () => true,
  generatePresignedPutUrl: async (fileKey: string) => `https://r2.test/${fileKey}?signed=1`,
  generatePresignedGetUrl: async (fileKey: string) => `https://r2.test/get/${fileKey}?signed=1`,
  readObjectHead: async () => new Uint8Array(16),
  headObject: async (fileKey: string) => routeState.storedObjects.get(fileKey) ?? null,
  deleteObject: async () => undefined,
}));

// after() needs the request scope of the framework.
vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  after: (task: () => unknown) => {
    routeState.scheduled.push(task);
  },
}));

vi.mock("@/server/db/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/db/client")>();
  return { ...actual, getDb: () => routeState.transaction ?? actual.getDb() };
});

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
      const count = (redisState.counts.get(key) ?? 0) + 1;
      redisState.counts.set(key, count);
      return count;
    },
    expire: async () => 1,
    ttl: async () => 60,
    get: async (key: string) => redisState.texts.get(key) ?? null,
    set: async (key: string, value: string) => {
      redisState.texts.set(key, value);
      return "OK";
    },
  }),
}));

// The session the person holds in the browser. Null when nobody is signed in.
vi.mock("next-auth", () => ({
  getServerSession: async () =>
    routeState.actorUserId === null
      ? null
      : {
          user: {
            id: routeState.actorUserId,
            role: routeState.actorRole,
            verifiedRoles: [],
            mfaStatus: "satisfied",
            signedInAtMs: Date.now(),
          },
        },
}));

vi.mock("@sentry/nextjs", () => ({
  captureException: sentryCapture,
  flush: async () => true,
}));

import { POST as staffImageUploadRoute } from "@/app/api/platform-ops/reposts/[competitionId]/image-upload-url/route";
import { POST as staffAttachImageRoute } from "@/app/api/platform-ops/reposts/[competitionId]/images/route";
import { POST as takedownStaffRepostRoute } from "@/app/api/platform-ops/reposts/[competitionId]/takedown/route";
import { DELETE as disconnectDELETE } from "@/app/api/v1/me/connected-apps/[appKey]/route";
import { POST as allowPOST } from "@/app/api/v1/me/connected-apps/route";
import { POST as mcpPOST } from "@/app/mcp/route";
import { POST as tokenPOST } from "@/app/oauth/token/route";
import { absoluteSiteUrl } from "@/config/site-url";
import { logger } from "@/lib/logger";
import { CONNECTED_APP_CLIENTS } from "@/server/connected-apps/connected-app-clients";
import { mcpHandler } from "@/server/mcp/mcp-http";
import { readRepostDetailsTool } from "@/server/mcp/read-repost-details-tool";
import { REGISTRATION_NOTES } from "@/server/mcp/repost-details-answer";
import {
  actAs,
  attachPoster,
  bindRouteState,
  categoryRowsOf,
  closeFixtureDatabase,
  competitionRowOf,
  createStaffRepostDraft,
  freshLetters,
  inRollback,
  institutionSlugOf,
  jsonRequest,
  paramsOf,
  publishStaffRepost,
  publishedHosted,
  publishedStaffRepost,
  reply,
  repostCabang,
  repostFields,
  seedUser,
  stageStaff,
  type Body,
} from "@/server/testing/open-competition-fixtures";

bindRouteState(routeState);
afterAll(closeFixtureDatabase);

beforeEach(() => {
  vi.clearAllMocks();
  routeState.actorUserId = null;
  routeState.storedObjects.clear();
  routeState.scheduled.length = 0;
  redisState.counts.clear();
  redisState.texts.clear();
  vi.spyOn(logger, "debug").mockImplementation(() => {});
  vi.spyOn(logger, "info").mockImplementation(() => {});
  vi.spyOn(logger, "warn").mockImplementation(() => {});
  vi.spyOn(logger, "error").mockImplementation(() => {});
});

const CLIENT = CONNECTED_APP_CLIENTS[0]!;
const VERIFIER = "v".repeat(43);
const CHALLENGE = createHash("sha256").update(VERIFIER).digest("base64url");
// An address Claude calls from, so that the shared limit of one address does not stand in the way.
const CLAUDE_ADDRESS = "160.79.104.1";
const TOOL = "read_repost_details";
const DAY_MS = 24 * 60 * 60 * 1000;

const metadataUrl = () => absoluteSiteUrl("/.well-known/oauth-protected-resource/mcp");
const sha256 = (text: string): string => createHash("sha256").update(text).digest("hex");

type Person = { userId: string; accessToken: string };

const allowRequest = (userId: string): Request => {
  const query = new URLSearchParams({
    response_type: "code",
    client_id: CLIENT.clientId,
    redirect_uri: CLIENT.redirectUri,
    code_challenge: CHALLENGE,
    code_challenge_method: "S256",
    state: "state",
  });
  return new Request("http://localhost/api/v1/me/connected-apps", {
    method: "POST",
    headers: { "content-type": "application/json", "x-expected-user-id": userId },
    body: JSON.stringify({ query: query.toString(), scopes: ["repost_details"] }),
  });
};

const exchange = (code: string): Promise<Response> => {
  const params = {
    grant_type: "authorization_code",
    client_id: CLIENT.clientId,
    code,
    redirect_uri: CLIENT.redirectUri,
    code_verifier: VERIFIER,
  };
  return tokenPOST(
    new Request("http://localhost/oauth/token", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(params).toString(),
    }),
  );
};

// One connection of the app to an account, and the access token the app got for it.
const connectAccount = async (userId: string): Promise<Person> => {
  actAs(userId, "candidate");
  const allowed = await allowPOST(allowRequest(userId));
  expect(allowed.status).toBe(200);
  const { redirectTo } = (await allowed.json()) as { redirectTo: string };
  const exchanged = await exchange(new URL(redirectTo).searchParams.get("code")!);
  expect(exchanged.status).toBe(200);
  const tokens = (await exchanged.json()) as { access_token: string };
  routeState.actorUserId = null;
  return { userId, accessToken: tokens.access_token };
};

// A candidate who allowed the app.
const connectPerson = async (tx: Database): Promise<Person> =>
  connectAccount(await seedUser(tx, "person", "candidate"));

const disconnect = async (userId: string): Promise<number> => {
  actAs(userId, "candidate");
  const response = await disconnectDELETE(
    new Request(`http://localhost/api/v1/me/connected-apps/${CLIENT.key}`, {
      method: "DELETE",
      headers: { "x-expected-user-id": userId },
    }),
    { params: Promise.resolve({ appKey: CLIENT.key }) },
  );
  routeState.actorUserId = null;
  return response.status;
};

const messageOf = (method: string, params: Body = {}): Body => {
  const meta = {
    "io.modelcontextprotocol/protocolVersion": "2026-07-28",
    "io.modelcontextprotocol/clientInfo": { name: "test", version: "1" },
    "io.modelcontextprotocol/clientCapabilities": {},
  };
  return { jsonrpc: "2.0", id: 1, method, params: { ...params, _meta: meta } };
};

type Sent = { token?: string; address?: string };

const headersOf = (method: string, toolName: string | null, sent: Sent) => ({
  "content-type": "application/json",
  accept: "application/json, text/event-stream",
  "x-forwarded-for": sent.address ?? CLAUDE_ADDRESS,
  "MCP-Protocol-Version": "2026-07-28",
  "Mcp-Method": method,
  ...(toolName === null ? {} : { "Mcp-Name": toolName }),
  ...(sent.token === undefined ? {} : { authorization: `Bearer ${sent.token}` }),
});

const postCall = (name: string, input: Body, sent: Sent = {}): Promise<Response> =>
  mcpPOST(
    new Request("http://localhost/mcp", {
      method: "POST",
      headers: headersOf("tools/call", name, sent),
      body: JSON.stringify(messageOf("tools/call", { name, arguments: input })),
    }),
  );

type ToolReply = {
  isError: boolean;
  content: [{ type: "text"; text: string }];
  structuredContent: Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
};

const toolReplyOf = async (response: Response): Promise<ToolReply> => {
  expect(response.status).toBe(200);
  const body = (await response.json()) as { result: ToolReply };
  return body.result;
};

type Repost = { competitionId: string; institutionSlug: string; slug: string };

const repostOf = async (tx: Database, competitionId: string): Promise<Repost> => {
  const institutionSlug = await institutionSlugOf(tx, competitionId);
  const { slug } = await competitionRowOf(tx, competitionId);
  return { competitionId, institutionSlug, slug };
};

// Fixed links, so that no random part of one can read as a phone number.
const REGISTRATION_URL = "https://lomba.example/daftar/rencana";

const plainRepostBody = (overrides: Body = {}): Body =>
  repostFields(
    {
      categories: [repostCabang("Rencana Bisnis", { description: "Uraian cabang." })],
      ...overrides,
    },
    { registrationUrl: REGISTRATION_URL },
  );

const publishedRepost = async (tx: Database, body: Body = plainRepostBody()): Promise<Repost> => {
  const competitionId = await publishedStaffRepost(tx, body);
  routeState.actorUserId = null;
  return repostOf(tx, competitionId);
};

const inputOf = ({ institutionSlug, slug }: Repost): Body => ({ institutionSlug, slug });

const readRepost = async (person: Person, repost: Repost, asked: Body = {}): Promise<ToolReply> =>
  toolReplyOf(
    await postCall(TOOL, { ...inputOf(repost), ...asked }, { token: person.accessToken }),
  );

// What the repost's page shows and the tool never gives: as saved, and as searched for.
const pageOnlyValuesOf = (part: string) => ({
  fields: {
    organizerWebsiteUrl: `https://situs.example/${part}`,
    originalPostUrl: `https://instagram.com/p/${part}`,
    sourceAccount: `@akun${part}`,
    guidebooks: [{ name: `Panduan ${part}`, url: `https://panduan.example/${part}`, fileId: null }],
  },
  absent: [
    "situs.example",
    "instagram.com/p/",
    `akun${part}`,
    `Panduan ${part}`,
    "panduan.example",
  ],
});

const expectNoneOf = (answer: unknown, absent: string[]) => {
  const text = JSON.stringify(answer);
  for (const value of absent) expect(text).not.toContain(value);
};

// A contact with a phone number and a role, one without a phone number, and a name alone. Their
// order is not the order of their names.
const contactListOf = (part: string) => ({
  saved: [
    { name: `Zaki ${part}`, phone: "081234567804", roleLabel: `Ketua ${part}` },
    { name: `Budi ${part}`, phone: null, roleLabel: `Humas ${part}` },
    { name: `Sari ${part}`, phone: null, roleLabel: null },
  ],
  given: [
    {
      name: { listingText: `Zaki ${part}` },
      phone: { listingText: "6281234567804" },
      roleLabel: { listingText: `Ketua ${part}` },
    },
    {
      name: { listingText: `Budi ${part}` },
      phone: null,
      roleLabel: { listingText: `Humas ${part}` },
    },
    { name: { listingText: `Sari ${part}` }, phone: null, roleLabel: null },
  ],
  absent: [
    `Zaki ${part}`,
    `Budi ${part}`,
    `Sari ${part}`,
    `Ketua ${part}`,
    `Humas ${part}`,
    "81234567804",
  ],
});

const errorCodeOf = (answer: ToolReply): string | undefined =>
  answer.isError ? JSON.parse(answer.content[0].text).error.code : undefined;

const callRowsOf = async (tx: Database, userId: string) =>
  tx
    .select({ tool: schema.connectedAppCalls.tool, outcome: schema.connectedAppCalls.outcome })
    .from(schema.connectedAppCalls)
    .innerJoin(
      schema.connectedAppGrants,
      eq(schema.connectedAppGrants.id, schema.connectedAppCalls.grantId),
    )
    .where(eq(schema.connectedAppGrants.userId, userId));

const grantOf = async (tx: Database, userId: string) => {
  const [grant] = await tx
    .select()
    .from(schema.connectedAppGrants)
    .where(eq(schema.connectedAppGrants.userId, userId));
  return grant!;
};

const loggedToolCalls = () =>
  vi.mocked(logger.info).mock.calls.filter(([event]) => event === "mcp.tool_call");

type Stage = "select" | "insert";

// The test's transaction, with one kind of statement on one table failing as a lost database would.
const failingOn = (
  tx: Database,
  stage: Stage,
  table: unknown,
  errorText: string = "The database did not answer",
): Database => {
  const failure = () => {
    throw new Error(errorText, { cause: new Error(errorText) });
  };
  return new Proxy(tx, {
    get(target, property) {
      const value = Reflect.get(target, property, target) as unknown;
      if (property === "insert" && stage === "insert") {
        return (written: unknown) =>
          written === table ? failure() : target.insert(written as typeof schema.users);
      }
      if (property === "select" && stage === "select") {
        return (columns: unknown) => {
          const builder = (
            target.select as (columns: unknown) => { from: (t: unknown) => unknown }
          )(columns);
          return { from: (read: unknown) => (read === table ? failure() : builder.from(read)) };
        };
      }
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
};

// A call whose body is sent only after `whileOnItsWay` has run.
const postCallWithLateBody = (
  input: Body,
  token: string,
  whileOnItsWay: () => Promise<unknown>,
): Promise<Response> => {
  const text = JSON.stringify(messageOf("tools/call", { name: TOOL, arguments: input }));
  const body = new ReadableStream<Uint8Array>(
    {
      async pull(controller) {
        await whileOnItsWay();
        controller.enqueue(new TextEncoder().encode(text));
        controller.close();
      },
    },
    { highWaterMark: 0 },
  );
  const init = {
    method: "POST",
    headers: headersOf("tools/call", TOOL, { token }),
    body,
    duplex: "half",
  };
  return mcpPOST(new Request("http://localhost/mcp", init));
};

// Runs one call as inside Next.js, and then what the call left for after its answer.
const runAsInNextJs = async <Answer>(call: () => Promise<Answer>): Promise<Answer> => {
  vi.stubEnv("NEXT_RUNTIME", "nodejs");
  routeState.scheduled.length = 0;
  try {
    const answer = await call();
    for (const task of routeState.scheduled) await task();
    return answer;
  } finally {
    vi.unstubAllEnvs();
  }
};

const describeDb = describe.skipIf(skipWithoutDatabase);

describeDb("who may call the tool that needs a person", () => {
  it("a call without a token is asked to sign in, and reads and writes nothing", async () => {
    await inRollback(async (tx) => {
      const repost = await publishedRepost(tx);
      const rowsBefore = await tx.select().from(schema.connectedAppCalls);

      const response = await postCall(TOOL, inputOf(repost));

      expect(response.status).toBe(401);
      expect(response.headers.get("www-authenticate")).toBe(
        `Bearer scope="repost_details competitions_view competitions_draft candidate_view candidate_saves", ` +
          `resource_metadata="${metadataUrl()}"`,
      );
      expect(await response.text()).toBe("");
      expect(await tx.select().from(schema.connectedAppCalls)).toEqual(rowsBefore);
      expect(loggedToolCalls()).toEqual([]);
    });
  });

  it("a person who disconnects is refused on the next call", async () => {
    await inRollback(async (tx) => {
      const repost = await publishedRepost(tx);
      const person = await connectPerson(tx);
      expect((await readRepost(person, repost)).isError).toBe(false);
      expect(await disconnect(person.userId)).toBe(204);

      const response = await postCall(TOOL, inputOf(repost), { token: person.accessToken });

      expect(response.status).toBe(401);
      expect(response.headers.get("www-authenticate")).toContain('error="invalid_token"');
      expect(await response.text()).toBe("");
    });
  });

  it("a connection that ends while the body is on its way gets 401, no row and no repost", async () => {
    await inRollback(async (tx) => {
      const repost = await publishedRepost(tx);
      const person = await connectPerson(tx);
      let disconnected = 0;

      const response = await postCallWithLateBody(inputOf(repost), person.accessToken, async () => {
        disconnected = await disconnect(person.userId);
      });

      expect(disconnected).toBe(204);
      expect(response.status).toBe(401);
      expect(response.headers.get("www-authenticate")).toBe(
        `Bearer error="invalid_token", ` +
          `scope="repost_details competitions_view competitions_draft candidate_view candidate_saves", ` +
          `resource_metadata="${metadataUrl()}"`,
      );
      expect(await response.text()).toBe("");
      expect(await callRowsOf(tx, person.userId)).toEqual([]);
      expect(loggedToolCalls()).toEqual([]);
    });
  });

  it("a grant that cannot be read again after the body gets 503 and no repost", async () => {
    await inRollback(async (tx) => {
      const repost = await publishedRepost(tx);
      const person = await connectPerson(tx);

      // The token is judged before the body, and the grant is read by itself only after it.
      const response = await postCallWithLateBody(inputOf(repost), person.accessToken, async () => {
        routeState.transaction = failingOn(tx, "select", schema.connectedAppGrants);
      });
      routeState.transaction = tx;

      expect(response.status).toBe(503);
      expect(await response.text()).toBe("");
      expect(await callRowsOf(tx, person.userId)).toEqual([]);
    });
  });

  it("a caller without a session cannot allow an app", async () => {
    await inRollback(async (tx) => {
      const userId = await seedUser(tx, "nobody", "candidate");

      const response = await allowPOST(allowRequest(userId));

      expect(response.status).toBe(401);
      const grants = await tx.select().from(schema.connectedAppGrants);
      expect(grants.filter((grant) => grant.userId === userId)).toEqual([]);
    });
  });
});

describeDb("the call record", () => {
  it("each call past the gate writes one row: answered, refused or failed", async () => {
    await inRollback(async (tx) => {
      const repost = await publishedRepost(tx);
      const person = await connectPerson(tx);

      expect((await readRepost(person, repost)).isError).toBe(false);
      const unknown = { ...repost, slug: "tidak-ada" };
      expect(errorCodeOf(await readRepost(person, unknown))).toBe("competition_not_found");
      routeState.transaction = failingOn(tx, "select", schema.competitions);
      const failed = await readRepost(person, repost);
      routeState.transaction = tx;

      expect(errorCodeOf(failed)).toBe("temporarily_unavailable");
      const rows = await callRowsOf(tx, person.userId);
      expect(rows.map((row) => row.outcome).sort()).toEqual(["answered", "failed", "refused"]);
      expect(new Set(rows.map((row) => row.tool))).toEqual(new Set([TOOL]));
    });
  });

  it("when the row cannot be written, nothing of the repost goes out", async () => {
    await inRollback(async (tx) => {
      const repost = await publishedRepost(tx);
      const person = await connectPerson(tx);
      routeState.transaction = failingOn(tx, "insert", schema.connectedAppCalls);

      const answer = await readRepost(person, repost);
      routeState.transaction = tx;

      expect(errorCodeOf(answer)).toBe("temporarily_unavailable");
      expect(answer.structuredContent).toBeUndefined();
      expect(JSON.stringify(answer)).not.toContain("Uraian cabang");
      expect(JSON.stringify(answer)).not.toContain(REGISTRATION_URL);
      expect(loggedToolCalls().at(-1)![1]).toMatchObject({
        tool: TOOL,
        outcome: "temporarily_unavailable",
      });
    });
  });

  it("the open tools write no row, with a token or without", async () => {
    await inRollback(async (tx) => {
      const repost = await publishedRepost(tx);
      const person = await connectPerson(tx);

      await postCall("search_competitions", {}, { token: person.accessToken });
      await postCall("read_competition", inputOf(repost), { token: person.accessToken });

      expect(await callRowsOf(tx, person.userId)).toEqual([]);
    });
  });
});

describeDb("the limit for each person", () => {
  it("the 61st call in a minute of one person is refused, and another person is answered", async () => {
    await inRollback(async (tx) => {
      const repost = await publishedRepost(tx);
      const first = await connectPerson(tx);
      const second = await connectPerson(tx);
      redisState.counts.set(`rl:connected-app-person:${first.userId}`, 59);

      const sixtieth = await readRepost(first, repost);
      const refused = await readRepost(first, repost);
      const other = await readRepost(second, repost);

      expect(sixtieth.isError).toBe(false);
      expect(errorCodeOf(refused)).toBe("rate_limited");
      expect(other.isError).toBe(false);
      const rows = await callRowsOf(tx, first.userId);
      expect(rows.map((row) => row.outcome).sort()).toEqual(["answered", "refused"]);
    });
  });

  it("sixty calls go through and the next one does not", async () => {
    await inRollback(async (tx) => {
      const person = await connectPerson(tx);
      const nothing = { institutionSlug: "tidak-ada", slug: "tidak-ada" };
      const codes: (string | undefined)[] = [];
      for (let sent = 0; sent < 61; sent += 1) {
        const response = await postCall(TOOL, nothing, { token: person.accessToken });
        codes.push(errorCodeOf(await toolReplyOf(response)));
      }

      expect(codes.slice(0, 60)).toEqual(Array(60).fill("competition_not_found"));
      expect(codes[60]).toBe("rate_limited");
    });
  });

  it("a call the shared limit refuses is not counted for the person", async () => {
    await inRollback(async (tx) => {
      const person = await connectPerson(tx);
      redisState.counts.set("rl:mcp-claude:shared", 3000);

      const answer = await readRepost(person, {
        competitionId: "",
        institutionSlug: "tidak-ada",
        slug: "tidak-ada",
      });

      expect(errorCodeOf(answer)).toBe("rate_limited");
      expect(redisState.counts.has(`rl:connected-app-person:${person.userId}`)).toBe(false);
    });
  });
});

describeDb("what the tool gives", () => {
  it("answers the description and registration link of a repost, field by field", async () => {
    await inRollback(async (tx) => {
      const body = plainRepostBody({
        title: "Lomba Rencana Bisnis Contoh",
        categories: [
          repostCabang("Rencana Bisnis", {
            description: "Tulis rencana bisnis.\nMaksimal sepuluh halaman.",
          }),
        ],
      });
      const repost = await publishedRepost(tx, body);
      const person = await connectPerson(tx);

      const answer = await readRepost(person, repost);

      const [category] = await categoryRowsOf(tx, repost.competitionId);
      const description = { listingText: "Tulis rencana bisnis.\nMaksimal sepuluh halaman." };
      const path = `/competitions/${repost.institutionSlug}/${repost.slug}`;
      expect(answer.structuredContent).toEqual({
        url: absoluteSiteUrl(path),
        institutionSlug: repost.institutionSlug,
        slug: repost.slug,
        title: { listingText: "Lomba Rencana Bisnis Contoh" },
        description,
        cabang: [
          {
            title: { listingText: "Rencana Bisnis" },
            description,
            registrationEndAt: category!.registrationEndAt!.toISOString(),
            registrationEndHasTime: false,
            registrationState: "open",
            registrationUrl: { listingText: REGISTRATION_URL },
            registrationInstructions: null,
            registrationNote: null,
          },
        ],
        contacts: null,
      });
      expect(JSON.parse(answer.content[0].text)).toEqual(answer.structuredContent);
    });
  });

  it("makes each answer from the rows of that moment and keeps no copy of it", async () => {
    await inRollback(async (tx) => {
      const repost = await publishedRepost(tx);
      const first = await connectPerson(tx);
      const second = await connectPerson(tx);
      const before = await readRepost(first, repost);
      // Planted directly: a second read must see the row as it now stands.
      await tx
        .update(schema.competitionCategories)
        .set({ description: "Uraian yang baru." })
        .where(eq(schema.competitionCategories.competitionId, repost.competitionId));

      const after = await readRepost(second, repost);

      expect(before.structuredContent.description).toEqual({ listingText: "Uraian cabang." });
      expect(after.structuredContent.description).toEqual({ listingText: "Uraian yang baru." });
      expect([...redisState.texts.keys()]).toEqual([]);
      expect(await callRowsOf(tx, first.userId)).toHaveLength(1);
      expect(await callRowsOf(tx, second.userId)).toHaveLength(1);
    });
  });

  it("a draft, a taken-down one, a hosted one and an unknown one are not found", async () => {
    await inRollback(async (tx) => {
      const draftId = await createStaffRepostDraft(tx, plainRepostBody());
      const draft = await repostOf(tx, draftId);
      const takenDown = await publishedRepost(tx);
      await stageStaff(tx);
      const takedown = await reply(
        await takedownStaffRepostRoute(
          jsonRequest("POST", { reason: "Lomba dibatalkan." }),
          paramsOf(takenDown.competitionId),
        ),
      );
      expect(takedown.status).toBe(200);
      const hosted = await repostOf(tx, (await publishedHosted(tx)).competitionId);
      const unknown = { ...takenDown, slug: "tidak-ada" };
      const person = await connectPerson(tx);

      for (const repost of [draft, takenDown, hosted, unknown]) {
        expect(errorCodeOf(await readRepost(person, repost))).toBe("competition_not_found");
      }
    });
  });

  it("a cabang that closed or was cancelled gives no link and no words, an open one both", async () => {
    await inRollback(async (tx) => {
      const registrationInstructions = "Kirim berkas ke meja panitia.";
      const body = plainRepostBody({
        categories: ["Buka", "Tutup", "Batal"].map((title) =>
          repostCabang(title, { registrationInstructions }),
        ),
      });
      const repost = await publishedRepost(tx, body);
      const [, closed, cancelled] = await categoryRowsOf(tx, repost.competitionId);
      const past = new Date(Date.now() - 2 * DAY_MS);
      // Planted directly: no route publishes a repost that has already closed or been cancelled.
      await tx
        .update(schema.competitionCategories)
        .set({ registrationEndAt: past })
        .where(eq(schema.competitionCategories.id, closed!.id));
      await tx
        .update(schema.competitionCategories)
        .set({
          minimumParticipantEntries: 1,
          cancelledAt: new Date(Date.now() + 40 * DAY_MS),
          cancellationReason: "insufficient_participants",
        })
        .where(eq(schema.competitionCategories.id, cancelled!.id));
      const person = await connectPerson(tx);

      const answer = await readRepost(person, repost);

      const linkOf = (cabang: Body) => [
        (cabang.title as { listingText: string }).listingText,
        cabang.registrationState,
        cabang.registrationUrl,
        cabang.registrationInstructions,
        cabang.registrationNote,
      ];
      const url = { listingText: REGISTRATION_URL };
      const words = { listingText: registrationInstructions };
      expect(answer.structuredContent.cabang.map(linkOf)).toEqual([
        ["Buka", "open", url, words, null],
        ["Tutup", "closed", null, null, REGISTRATION_NOTES.closed],
        ["Batal", "closed", null, null, REGISTRATION_NOTES.closed],
      ]);
    });
  });

  it("once the lomba itself has closed, no cabang gives a link", async () => {
    await inRollback(async (tx) => {
      const repost = await publishedRepost(tx);
      // Planted directly: no route publishes a repost that has already closed.
      await tx
        .update(schema.competitions)
        .set({ registrationEndAt: new Date(Date.now() - DAY_MS) })
        .where(eq(schema.competitions.id, repost.competitionId));
      const person = await connectPerson(tx);

      const answer = await readRepost(person, repost);

      expect(answer.structuredContent.cabang[0]).toMatchObject({
        registrationState: "closed",
        registrationUrl: null,
        registrationNote: REGISTRATION_NOTES.closed,
      });
      expect(JSON.stringify(answer)).not.toContain(REGISTRATION_URL);
    });
  });

  it("gives the words on how to register of a cabang that holds words and no link", async () => {
    await inRollback(async (tx) => {
      const registrationInstructions = "Isi formulir di meja panitia.\nTunggu kabar.";
      const cabang = repostCabang("Kata", { registrationUrl: null, registrationInstructions });
      const repost = await publishedRepost(tx, plainRepostBody({ categories: [cabang] }));
      const person = await connectPerson(tx);

      const answer = await readRepost(person, repost);

      expect(answer.structuredContent.cabang[0]).toMatchObject({
        registrationUrl: null,
        registrationInstructions: { listingText: registrationInstructions },
        registrationNote: null,
      });
    });
  });

  it("gives the description, the words and the link as stored, with the contacts in them", async () => {
    await inRollback(async (tx) => {
      const part = freshLetters();
      const pageOnly = pageOnlyValuesOf(part);
      const planted = [
        "Telepon 0812-3456-7801.",
        "Rekening BCA 1234567890 atas nama panitia.",
        `Email panitia.${part}@contoh.co.id`,
        "Chat https://wa.me/6281234567802",
        `Formulir https://forms.gle/${part}`,
        `Profil https://instagram.com/panitia.${part}`,
      ];
      const description = ["Uraian lomba.", ...planted].join("\r\n");
      const registrationInstructions = ["Cara mendaftar.", ...planted].join("\n\n");
      const registrationUrl = "https://wa.me/6281234567803";
      const cabang = repostCabang("Kontak", {
        description,
        registrationInstructions,
        registrationUrl,
      });
      const body = plainRepostBody({ ...pageOnly.fields, categories: [cabang] });
      const competitionId = await createStaffRepostDraft(tx, body);
      const posterKey = await attachPoster(competitionId, {
        upload: staffImageUploadRoute,
        attach: staffAttachImageRoute,
      });
      await publishStaffRepost(competitionId);
      routeState.actorUserId = null;
      const repost = await repostOf(tx, competitionId);
      const person = await connectPerson(tx);

      const answer = await readRepost(person, repost);

      expect(answer.isError, answer.content[0].text).toBe(false);
      const [category] = await categoryRowsOf(tx, competitionId);
      expect([category!.description, category!.registrationInstructions]).toEqual([
        description,
        registrationInstructions,
      ]);
      expect(answer.structuredContent.description).toEqual({ listingText: description });
      expect(answer.structuredContent.cabang[0]).toMatchObject({
        description: { listingText: description },
        registrationInstructions: { listingText: registrationInstructions },
        registrationUrl: { listingText: registrationUrl },
        registrationNote: null,
      });
      expect(answer.structuredContent.contacts).toBeNull();
      expectNoneOf(answer, [...pageOnly.absent, posterKey]);
    });
  });

  it("gives the contact list only when it is asked for", async () => {
    await inRollback(async (tx) => {
      const part = freshLetters();
      const pageOnly = pageOnlyValuesOf(part);
      const contacts = contactListOf(part);
      const body = plainRepostBody({ ...pageOnly.fields, contacts: contacts.saved });
      const repost = await publishedRepost(tx, body);
      const person = await connectPerson(tx);

      const leftOut = await readRepost(person, repost);
      const notAsked = await readRepost(person, repost, { includeContacts: false });
      const asked = await readRepost(person, repost, { includeContacts: true });

      for (const answer of [leftOut, notAsked]) {
        expect(answer.isError, answer.content[0].text).toBe(false);
        expect(answer.structuredContent.contacts).toBeNull();
        expectNoneOf(answer, [...contacts.absent, ...pageOnly.absent]);
      }
      expect(asked.structuredContent.contacts).toEqual(contacts.given);
      expect(JSON.parse(asked.content[0].text)).toEqual(asked.structuredContent);
      expectNoneOf(asked, pageOnly.absent);
    });
  });

  it("gives the contact list of a repost that has closed", async () => {
    await inRollback(async (tx) => {
      const part = freshLetters();
      const pageOnly = pageOnlyValuesOf(part);
      const contacts = contactListOf(part);
      const body = plainRepostBody({ ...pageOnly.fields, contacts: contacts.saved });
      const repost = await publishedRepost(tx, body);
      // Planted directly: no route publishes a repost that has already closed.
      await tx
        .update(schema.competitions)
        .set({ registrationEndAt: new Date(Date.now() - DAY_MS) })
        .where(eq(schema.competitions.id, repost.competitionId));
      const person = await connectPerson(tx);

      const answer = await readRepost(person, repost, { includeContacts: true });

      expect(answer.structuredContent.cabang[0].registrationState).toBe("closed");
      expect(answer.structuredContent.contacts).toEqual(contacts.given);
      expectNoneOf(answer, [...pageOnly.absent, REGISTRATION_URL]);
    });
  });

  it("gives an empty list for a repost that names nobody", async () => {
    await inRollback(async (tx) => {
      const pageOnly = pageOnlyValuesOf(freshLetters());
      const repost = await publishedRepost(tx, plainRepostBody(pageOnly.fields));
      const person = await connectPerson(tx);

      const answer = await readRepost(person, repost, { includeContacts: true });

      expect(answer.structuredContent.contacts).toEqual([]);
      expectNoneOf(answer, pageOnly.absent);
    });
  });

  it("gives no contact to a call without a connection that asks for them", async () => {
    await inRollback(async (tx) => {
      const part = freshLetters();
      const pageOnly = pageOnlyValuesOf(part);
      const contacts = contactListOf(part);
      const body = plainRepostBody({ ...pageOnly.fields, contacts: contacts.saved });
      const repost = await publishedRepost(tx, body);
      const person = await connectPerson(tx);
      expect(await disconnect(person.userId)).toBe(204);
      const input = { ...inputOf(repost), includeContacts: true };

      const withoutToken = await postCall(TOOL, input);
      const disconnected = await postCall(TOOL, input, { token: person.accessToken });

      for (const response of [withoutToken, disconnected]) {
        expect(response.status).toBe(401);
        const text = await response.text();
        expect(text).toBe("");
        expectNoneOf(text, [...contacts.absent, ...pageOnly.absent]);
      }
    });
  });
});

const contactsCountKey = (person: Person) => `rl:connected-app-contacts:${person.userId}`;

const LIMIT_NOTE =
  "This account has received 50 contact lists in 24 hours, which is the limit. The page at url " +
  "shows the contacts.";

const namedRepost = async (tx: Database) => {
  const contacts = contactListOf(freshLetters());
  const body = plainRepostBody({ contacts: contacts.saved });
  return { contacts, repost: await publishedRepost(tx, body) };
};

const askContacts = (person: Person, repost: Repost): Promise<ToolReply> =>
  readRepost(person, repost, { includeContacts: true });

describeDb("the 50 contact lists a day", () => {
  it("gives the 50th list and not the 51st, which still says how to register", async () => {
    await inRollback(async (tx) => {
      const { contacts, repost } = await namedRepost(tx);
      const person = await connectPerson(tx);
      redisState.counts.set(contactsCountKey(person), 49);

      const fiftieth = await askContacts(person, repost);
      const refused = await askContacts(person, repost);

      expect(fiftieth.structuredContent.contacts).toEqual(contacts.given);
      expect(fiftieth.structuredContent).not.toHaveProperty("contactsNote");
      expect(refused.isError, refused.content[0].text).toBe(false);
      expect(refused.structuredContent.contacts).toBeNull();
      expect(refused.structuredContent.contactsNote).toBe(LIMIT_NOTE);
      expectNoneOf(refused, contacts.absent);
      expect(refused.structuredContent.url).toContain(repost.slug);
      expect(refused.structuredContent.cabang[0]).toMatchObject({
        description: { listingText: "Uraian cabang." },
        registrationUrl: { listingText: REGISTRATION_URL },
      });
    });
  });

  it("counts the two connections of one person together, and another person apart", async () => {
    await inRollback(async (tx) => {
      const { contacts, repost } = await namedRepost(tx);
      const first = await connectPerson(tx);
      const again = await connectAccount(first.userId);
      const other = await connectPerson(tx);
      redisState.counts.set(contactsCountKey(first), 49);

      const fiftieth = await askContacts(first, repost);
      const refused = await askContacts(again, repost);
      const theirs = await askContacts(other, repost);

      expect(fiftieth.structuredContent.contacts).toEqual(contacts.given);
      expect(refused.structuredContent.contactsNote).toBe(LIMIT_NOTE);
      expect(theirs.structuredContent.contacts).toEqual(contacts.given);
      expect(redisState.counts.get(contactsCountKey(other))).toBe(1);
    });
  });

  it("uses no place for a list not asked for, an empty list or a repost not found", async () => {
    await inRollback(async (tx) => {
      const { repost } = await namedRepost(tx);
      // Its own registration link: two reposts cannot hold the same one.
      const unnamed = await publishedRepost(tx, repostFields());
      const person = await connectPerson(tx);
      const unknown = { ...repost, slug: "tidak-ada" };

      const notAsked = await readRepost(person, repost, { includeContacts: false });
      const empty = await askContacts(person, unnamed);
      const notFound = await askContacts(person, unknown);

      expect(notAsked.structuredContent.contacts).toBeNull();
      expect(empty.structuredContent.contacts).toEqual([]);
      expect(errorCodeOf(notFound)).toBe("competition_not_found");
      expect(redisState.counts.has(contactsCountKey(person))).toBe(false);
    });
  });
});

describeDb("the open messages and the token", () => {
  it("tools/list, search_competitions and read_competition answer the same with a token", async () => {
    await inRollback(async (tx) => {
      const repost = await publishedRepost(tx);
      const person = await connectPerson(tx);
      const listRequest = (sent: Sent) =>
        new Request("http://localhost/mcp", {
          method: "POST",
          headers: headersOf("tools/list", null, sent),
          body: JSON.stringify(messageOf("tools/list")),
        });
      const answersOf = async (sent: Sent) => {
        const listed = await mcpPOST(listRequest(sent));
        const searched = await postCall(
          "search_competitions",
          { institutionSlug: repost.institutionSlug },
          sent,
        );
        const read = await postCall("read_competition", inputOf(repost), sent);
        const responses = [listed, searched, read];
        return Promise.all(
          responses.map(async (response) => ({
            status: response.status,
            body: await response.text(),
          })),
        );
      };

      const without = await answersOf({});
      redisState.texts.clear();
      const withToken = await answersOf({ token: person.accessToken });

      expect(withToken).toEqual(without);
      expect(without.map((answer) => answer.status)).toEqual([200, 200, 200]);
      expect(without[0]!.body).toContain(TOOL);
    });
  });

  it("the library is handed the grant and the user, and neither the token nor its hash", async () => {
    await inRollback(async (tx) => {
      const repost = await publishedRepost(tx);
      const person = await connectPerson(tx);
      const grant = await grantOf(tx, person.userId);
      const handled = vi.spyOn(mcpHandler, "fetch");

      expect((await readRepost(person, repost)).isError).toBe(false);

      const { authInfo } = handled.mock.calls[0]![1]!;
      expect(authInfo).toEqual({
        token: "",
        clientId: "",
        scopes: [],
        extra: { grantId: grant.id, userId: person.userId },
      });
      const handedOn = JSON.stringify(authInfo);
      expect(handedOn).not.toContain(person.accessToken);
      expect(handedOn).not.toContain(sha256(person.accessToken));
    });
  });

  it("neither the access token nor its hash reaches a log line or Sentry", async () => {
    await inRollback(async (tx) => {
      const repost = await publishedRepost(tx);
      const person = await connectPerson(tx);
      const grant = await grantOf(tx, person.userId);

      await runAsInNextJs(() => readRepost(person, repost));
      routeState.transaction = failingOn(tx, "select", schema.competitions);
      await runAsInNextJs(() => readRepost(person, repost));
      routeState.transaction = failingOn(tx, "insert", schema.connectedAppCalls);
      await runAsInNextJs(() => readRepost(person, repost));
      routeState.transaction = tx;

      const written = [logger.info, logger.warn, logger.error].flatMap(
        (log) => vi.mocked(log).mock.calls,
      );
      const reported = sentryCapture.mock.calls
        .flat()
        .map((entry) => (entry instanceof Error ? `${entry.message} ${entry.stack}` : entry));
      const everything = JSON.stringify([written, reported]);
      expect(grant.userId).toBe(person.userId);
      expect(sentryCapture).toHaveBeenCalled();
      expect(everything).not.toContain(person.accessToken);
      expect(everything).not.toContain(sha256(person.accessToken));
    });
  });
});

// A repost with one contact and a phone number in the description of its cabang, and a person who
// is connected.
const connectedToRepostWithContact = async (tx: Database) => {
  const name = `Zaki ${freshLetters()}`;
  const cabang = repostCabang("Rencana Bisnis", { description: "Telepon 0812-3456-7805" });
  const contacts = [{ name, phone: "081234567804", roleLabel: "Ketua" }];
  const repost = await publishedRepost(tx, plainRepostBody({ categories: [cabang], contacts }));
  const person = await connectPerson(tx);
  return { name, repost, person };
};

const readWithContacts = (person: Person, repost: Repost): Promise<ToolReply> =>
  runAsInNextJs(() => readRepost(person, repost, { includeContacts: true }));

const wholeCallRowsOf = async (tx: Database, userId: string) => {
  const grant = await grantOf(tx, userId);
  return tx
    .select()
    .from(schema.connectedAppCalls)
    .where(eq(schema.connectedAppCalls.grantId, grant.id));
};

const expectNoContactWritten = async (tx: Database, userId: string, name: string) => {
  const logged = [logger.debug, logger.info, logger.warn, logger.error].map(
    (log) => vi.mocked(log).mock.calls,
  );
  const rows = await wholeCallRowsOf(tx, userId);
  const written = inspect([logged, sentryCapture.mock.calls, rows], { depth: null });
  expect(written).not.toContain(name);
  expect(written).not.toContain("1234567804");
  expect(written).not.toContain("3456-7805");
};

describeDb("what is written down of a contact", () => {
  it("an answered call writes down no contact", async () => {
    await inRollback(async (tx) => {
      const { name, repost, person } = await connectedToRepostWithContact(tx);

      const answer = await readWithContacts(person, repost);

      expect(answer.isError, answer.content[0].text).toBe(false);
      expect(JSON.stringify(answer)).toContain(name);
      expect(JSON.stringify(answer)).toContain("81234567804");
      const rows = await wholeCallRowsOf(tx, person.userId);
      expect(rows.map((row) => row.outcome)).toEqual(["answered"]);
      await expectNoContactWritten(tx, person.userId, name);
    });
  });

  it("a call whose answer fails the output schema writes down no contact", async () => {
    await inRollback(async (tx) => {
      const { name, repost, person } = await connectedToRepostWithContact(tx);
      const realRun = readRepostDetailsTool.run;
      const run = vi.spyOn(readRepostDetailsTool, "run").mockImplementation(async (...given) => {
        const made = await realRun(...given);
        if ("error" in made) return made;
        const answer = made.answer as ReturnType<typeof JSON.parse>;
        const contacts = answer.contacts.map((contact: ReturnType<typeof JSON.parse>) => ({
          ...contact,
          [`${contact.name.listingText} ${contact.phone.listingText}`]: true,
        }));
        return { answer: { ...answer, contacts } };
      });

      const answer = await readWithContacts(person, repost);
      run.mockRestore();

      expect(errorCodeOf(answer)).toBe("temporarily_unavailable");
      const rows = await wholeCallRowsOf(tx, person.userId);
      expect(rows.map((row) => row.outcome)).toEqual(["failed"]);
      expect(sentryCapture).toHaveBeenCalledTimes(1);
      const reported = sentryCapture.mock.calls[0]![0] as Error;
      expect(reported.message).toContain("read_repost_details");
      expect(reported.message).toContain("contacts");
      await expectNoContactWritten(tx, person.userId, name);
    });
  });

  it("a call whose read throws a text with the contact writes down no contact", async () => {
    await inRollback(async (tx) => {
      const { name, repost, person } = await connectedToRepostWithContact(tx);
      const errorText = `Failed query: ${name} 081234567804 0812-3456-7805`;
      routeState.transaction = failingOn(tx, "select", schema.competitions, errorText);

      const answer = await readWithContacts(person, repost);
      routeState.transaction = tx;

      expect(errorCodeOf(answer)).toBe("temporarily_unavailable");
      const rows = await wholeCallRowsOf(tx, person.userId);
      expect(rows.map((row) => row.outcome)).toEqual(["failed"]);
      expect(sentryCapture).toHaveBeenCalledTimes(1);
      await expectNoContactWritten(tx, person.userId, name);
    });
  });
});
