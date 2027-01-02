// @vitest-environment node
//
// The poster tool through the POST of the MCP address against real rows. Every person is connected
// through the allow route and the token endpoint, every repost and its posters are made through the
// production routes, storage is replaced at its own module and holds real images built with sharp,
// and the Redis client is a stand-in that keeps real counts. Every test runs in a transaction that
// is rolled back.

import { createHash } from "node:crypto";
import { eq } from "drizzle-orm";
import sharp from "sharp";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/server/db/schema";
import type { Database } from "@/server/db/client";
import { skipWithoutDatabase } from "@/server/testing/database-url";

const routeState = vi.hoisted(() => ({
  transaction: null as Database | null,
  actorUserId: null as string | null,
  actorRole: "candidate" as string,
  storedObjects: new Map<string, { sizeBytes: number; contentType: string | null }>(),
  objectBytes: new Map<string, Uint8Array>(),
  storageReads: [] as string[],
  r2Available: true,
  // Whether storage throws when a stored object is asked about.
  storageFails: false,
  scheduled: [] as Array<() => unknown>,
}));

const { redisState, sentryCapture } = vi.hoisted(() => ({
  redisState: {
    counts: new Map<string, number>(),
    texts: new Map<string, string>(),
    // The start of the keys that cannot be counted. Null when every key can.
    uncountedKeyPrefix: null as string | null,
  },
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
  isR2Available: () => routeState.r2Available,
  generatePresignedPutUrl: async (fileKey: string) => `https://r2.test/${fileKey}?signed=1`,
  generatePresignedGetUrl: async (fileKey: string) => `https://r2.test/get/${fileKey}?signed=1`,
  headObject: async (fileKey: string) => {
    routeState.storageReads.push(fileKey);
    if (routeState.storageFails) throw new Error(`Storage did not answer for ${fileKey}`);
    return routeState.storedObjects.get(fileKey) ?? null;
  },
  readObjectHead: async (fileKey: string) => {
    routeState.storageReads.push(fileKey);
    return routeState.objectBytes.get(fileKey) ?? new Uint8Array(16);
  },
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
      const prefix = redisState.uncountedKeyPrefix;
      if (prefix !== null && key.startsWith(prefix)) throw new Error("Redis does not answer");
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
import { POST as hostedImageUploadRoute } from "@/app/api/v1/competitions/[competitionId]/image-upload-url/route";
import { POST as hostedAttachImageRoute } from "@/app/api/v1/competitions/[competitionId]/images/route";
import { DELETE as disconnectDELETE } from "@/app/api/v1/me/connected-apps/[appKey]/route";
import { POST as allowPOST } from "@/app/api/v1/me/connected-apps/route";
import { POST as mcpPOST } from "@/app/mcp/route";
import { POST as tokenPOST } from "@/app/oauth/token/route";
import { absoluteSiteUrl } from "@/config/site-url";
import { logger } from "@/lib/logger";
import { CONNECTED_APP_CLIENTS } from "@/server/connected-apps/connected-app-clients";
import {
  actAs,
  attachPoster,
  bindRouteState,
  closeFixtureDatabase,
  competitionRowOf,
  createStaffRepostDraft,
  inRollback,
  institutionSlugOf,
  jsonRequest,
  paramsOf,
  publishedHosted,
  publishStaffRepost,
  reply,
  repostFields,
  seedUser,
  stageStaff,
  type Body,
  type ImageRoutes,
} from "@/server/testing/open-competition-fixtures";

bindRouteState(routeState);
afterAll(closeFixtureDatabase);

beforeEach(() => {
  vi.clearAllMocks();
  routeState.actorUserId = null;
  routeState.storedObjects.clear();
  routeState.objectBytes.clear();
  routeState.storageReads.length = 0;
  routeState.r2Available = true;
  routeState.storageFails = false;
  routeState.scheduled.length = 0;
  redisState.counts.clear();
  redisState.texts.clear();
  redisState.uncountedKeyPrefix = null;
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
const TOOL = "show_repost_poster";

const NOTES = {
  noPoster: "This repost holds no poster.",
  placeTooHigh:
    "This repost holds no poster at this position. posterCount says how many there are.",
  limit:
    "The limit of 50 posters a day for this account is reached. The page at url shows the posters.",
  unavailable: "The poster cannot be given right now. The page at url shows it.",
};

const postersKeyOf = (userId: string): string => `rl:connected-app-posters:${userId}`;
const contactsKeyOf = (userId: string): string => `rl:connected-app-contacts:${userId}`;

type Person = { userId: string; accessToken: string };

const allowRequest = (userId: string, scopes: string[]): Request => {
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
    body: JSON.stringify({ query: query.toString(), scopes }),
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
const connectAccount = async (userId: string, scopes = ["repost_details"]): Promise<Person> => {
  actAs(userId, "candidate");
  const allowed = await allowPOST(allowRequest(userId, scopes));
  expect(allowed.status).toBe(200);
  const { redirectTo } = (await allowed.json()) as { redirectTo: string };
  const exchanged = await exchange(new URL(redirectTo).searchParams.get("code")!);
  expect(exchanged.status).toBe(200);
  const tokens = (await exchanged.json()) as { access_token: string };
  routeState.actorUserId = null;
  return { userId, accessToken: tokens.access_token };
};

const connectPerson = async (tx: Database, scopes?: string[]): Promise<Person> =>
  connectAccount(await seedUser(tx, "person", "candidate"), scopes);

const disconnect = async (userId: string): Promise<void> => {
  actAs(userId, "candidate");
  const response = await disconnectDELETE(
    new Request(`http://localhost/api/v1/me/connected-apps/${CLIENT.key}`, {
      method: "DELETE",
      headers: { "x-expected-user-id": userId },
    }),
    { params: Promise.resolve({ appKey: CLIENT.key }) },
  );
  expect(response.status).toBe(204);
  routeState.actorUserId = null;
};

const postCall = (name: string, input: Body, token?: string): Promise<Response> => {
  const meta = {
    "io.modelcontextprotocol/protocolVersion": "2026-07-28",
    "io.modelcontextprotocol/clientInfo": { name: "test", version: "1" },
    "io.modelcontextprotocol/clientCapabilities": {},
  };
  const params = { name, arguments: input, _meta: meta };
  return mcpPOST(
    new Request("http://localhost/mcp", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        "x-forwarded-for": CLAUDE_ADDRESS,
        "MCP-Protocol-Version": "2026-07-28",
        "Mcp-Method": "tools/call",
        "Mcp-Name": name,
        ...(token === undefined ? {} : { authorization: `Bearer ${token}` }),
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params }),
    }),
  );
};

type ContentBlock = { type: string; text?: string; data?: string; mimeType?: string };

type ToolReply = {
  isError: boolean;
  content: ContentBlock[];
  structuredContent: Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
};

const callAs = async (person: Person, name: string, input: Body): Promise<ToolReply> => {
  const response = await postCall(name, input, person.accessToken);
  expect(response.status).toBe(200);
  const body = (await response.json()) as { result: ToolReply };
  return body.result;
};

type Repost = {
  competitionId: string;
  institutionSlug: string;
  slug: string;
  fileKeys: string[];
};

const STAFF_ROUTES: ImageRoutes = { upload: staffImageUploadRoute, attach: staffAttachImageRoute };
const HOSTED_ROUTES: ImageRoutes = {
  upload: hostedImageUploadRoute,
  attach: hostedAttachImageRoute,
};

const pictureBytes = async (width: number, height: number): Promise<Uint8Array> => {
  const png = await sharp({
    create: { width, height, channels: 3, background: { r: 30, g: 120, b: 200 } },
  })
    .png()
    .toBuffer();
  return new Uint8Array(png);
};

// Puts the bytes under a stored key, as the upload to storage would.
const storeBytes = (fileKey: string, bytes: Uint8Array): void => {
  routeState.storedObjects.set(fileKey, { sizeBytes: bytes.length, contentType: "image/png" });
  routeState.objectBytes.set(fileKey, bytes);
};

// Each poster is narrower than the one before it, so that an answer shows which one it holds.
const posterSizeAt = (index: number) => ({ width: 300 - index * 50, height: 400 });

const addPosters = async (
  competitionId: string,
  routes: ImageRoutes,
  count: number,
): Promise<string[]> => {
  const fileKeys: string[] = [];
  for (let index = 0; index < count; index += 1) {
    const fileKey = await attachPoster(competitionId, routes);
    const { width, height } = posterSizeAt(index);
    storeBytes(fileKey, await pictureBytes(width, height));
    fileKeys.push(fileKey);
  }
  return fileKeys;
};

const repostOf = async (
  tx: Database,
  competitionId: string,
  fileKeys: string[],
): Promise<Repost> => {
  const institutionSlug = await institutionSlugOf(tx, competitionId);
  const { slug } = await competitionRowOf(tx, competitionId);
  return { competitionId, institutionSlug, slug, fileKeys };
};

const draftRepost = async (tx: Database, posters: number, body: Body = repostFields()) => {
  const competitionId = await createStaffRepostDraft(tx, body);
  const fileKeys = await addPosters(competitionId, STAFF_ROUTES, posters);
  return repostOf(tx, competitionId, fileKeys);
};

const publishedRepost = async (
  tx: Database,
  posters: number,
  body: Body = repostFields(),
): Promise<Repost> => {
  const repost = await draftRepost(tx, posters, body);
  await publishStaffRepost(repost.competitionId);
  routeState.actorUserId = null;
  routeState.storageReads.length = 0;
  return repost;
};

const inputOf = ({ institutionSlug, slug }: Repost, asked: Body = {}): Body => ({
  institutionSlug,
  slug,
  ...asked,
});

const showPoster = (person: Person, repost: Repost, asked: Body = {}): Promise<ToolReply> =>
  callAs(person, TOOL, inputOf(repost, asked));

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

const pageUrlOf = ({ institutionSlug, slug }: Repost): string =>
  absoluteSiteUrl(`/competitions/${institutionSlug}/${slug}`);

const imageIdAt = async (tx: Database, competitionId: string, position: number) => {
  const rows = await tx
    .select({ id: schema.competitionImages.id, position: schema.competitionImages.position })
    .from(schema.competitionImages)
    .where(eq(schema.competitionImages.competitionId, competitionId));
  return rows.find((row) => row.position === position)!.id;
};

const previewUrlOf = async (tx: Database, { competitionId }: Repost): Promise<string> => {
  const imageId = await imageIdAt(tx, competitionId, 0);
  return absoluteSiteUrl(`/api/v1/competitions/${competitionId}/share-image/${imageId}`);
};

const imageBlocksOf = (answer: ToolReply): ContentBlock[] =>
  answer.content.filter((block) => block.type === "image");

const pictureSizeOf = async (answer: ToolReply) => {
  const [block] = imageBlocksOf(answer);
  const { width, height, format } = await sharp(Buffer.from(block!.data!, "base64")).metadata();
  return { width, height, format };
};

const errorCodeOf = (answer: ToolReply): string | undefined =>
  answer.isError ? JSON.parse(answer.content[0]!.text!).error.code : undefined;

const callRowsOf = async (tx: Database, userId: string) =>
  tx
    .select({ tool: schema.connectedAppCalls.tool, outcome: schema.connectedAppCalls.outcome })
    .from(schema.connectedAppCalls)
    .innerJoin(
      schema.connectedAppGrants,
      eq(schema.connectedAppGrants.id, schema.connectedAppCalls.grantId),
    )
    .where(eq(schema.connectedAppGrants.userId, userId));

const describeDb = describe.skipIf(skipWithoutDatabase);

describeDb("who gets a poster", () => {
  it("gives the first poster as a picture and its preview address", async () => {
    await inRollback(async (tx) => {
      const body = repostFields({ title: "Lomba Poster Contoh" });
      const repost = await publishedRepost(tx, 2, body);
      const person = await connectPerson(tx);

      const answer = await showPoster(person, repost);

      expect(answer.isError).toBe(false);
      expect(answer.structuredContent).toEqual({
        url: pageUrlOf(repost),
        title: { listingText: "Lomba Poster Contoh" },
        position: 1,
        posterCount: 2,
        previewUrl: await previewUrlOf(tx, repost),
      });
      expect(answer.content.map((block) => block.type)).toEqual(["text", "image"]);
      expect(JSON.parse(answer.content[0]!.text!)).toEqual(answer.structuredContent);
      expect(answer.content[1]!.mimeType).toBe("image/jpeg");
      expect(await pictureSizeOf(answer)).toEqual({ ...posterSizeAt(0), format: "jpeg" });
    });
  });

  it("gives the second poster without a preview address", async () => {
    await inRollback(async (tx) => {
      const repost = await publishedRepost(tx, 2);
      const person = await connectPerson(tx);

      const answer = await showPoster(person, repost, { position: 2 });

      expect(answer.structuredContent).toMatchObject({
        position: 2,
        posterCount: 2,
        previewUrl: null,
      });
      expect(await pictureSizeOf(answer)).toEqual({ ...posterSizeAt(1), format: "jpeg" });
    });
  });

  it("a call without a token is asked to sign in and reads no stored file", async () => {
    await inRollback(async (tx) => {
      const repost = await publishedRepost(tx, 1);

      const response = await postCall(TOOL, inputOf(repost));

      expect(response.status).toBe(401);
      expect(await response.text()).toBe("");
      expect(routeState.storageReads).toEqual([]);
    });
  });

  it("a connection without repost_details gets 403 and reads no stored file", async () => {
    await inRollback(async (tx) => {
      const repost = await publishedRepost(tx, 1);
      const person = await connectPerson(tx, ["candidate_view"]);

      const response = await postCall(TOOL, inputOf(repost), person.accessToken);

      expect(response.status).toBe(403);
      expect(routeState.storageReads).toEqual([]);
      expect(redisState.counts.has(postersKeyOf(person.userId))).toBe(false);
    });
  });

  it("a hosted one, a draft, a taken-down one and an unknown one are not found", async () => {
    await inRollback(async (tx) => {
      const { host, competitionId } = await publishedHosted(tx);
      actAs(host.ownerId, "recruiter");
      await addPosters(competitionId, HOSTED_ROUTES, 1);
      const hosted = await repostOf(tx, competitionId, []);
      const draft = await draftRepost(tx, 1);
      const takenDown = await publishedRepost(tx, 1);
      await stageStaff(tx);
      const taken = await reply(
        await takedownStaffRepostRoute(
          jsonRequest("POST", { reason: "Lomba dibatalkan." }),
          paramsOf(takenDown.competitionId),
        ),
      );
      expect(taken.status).toBe(200);
      const unknown = { ...takenDown, institutionSlug: "tidak-ada", slug: "tidak-ada" };
      const person = await connectPerson(tx);
      routeState.storageReads.length = 0;

      const answers: ToolReply[] = [];
      for (const repost of [hosted, draft, takenDown, unknown]) {
        answers.push(await showPoster(person, repost));
      }

      expect(answers.map(errorCodeOf)).toEqual(Array(4).fill("competition_not_found"));
      const distinct = new Set(answers.map((answer) => JSON.stringify(answer)));
      expect(distinct.size).toBe(1);
      expect(routeState.storageReads).toEqual([]);
      expect(redisState.counts.has(postersKeyOf(person.userId))).toBe(false);
    });
  });
});

describeDb("how many posters an account gets", () => {
  it("gives the 50th poster and not the 51st, which still names the page", async () => {
    await inRollback(async (tx) => {
      const repost = await publishedRepost(tx, 1);
      const person = await connectPerson(tx);
      redisState.counts.set(postersKeyOf(person.userId), 49);

      const fiftieth = await showPoster(person, repost);
      routeState.storageReads.length = 0;
      const refused = await showPoster(person, repost);

      expect(imageBlocksOf(fiftieth)).toHaveLength(1);
      expect(fiftieth.structuredContent.previewUrl).toBe(await previewUrlOf(tx, repost));
      expect(refused.isError).toBe(false);
      expect(imageBlocksOf(refused)).toEqual([]);
      expect(refused.structuredContent).toMatchObject({
        url: pageUrlOf(repost),
        position: 1,
        posterCount: 1,
        previewUrl: null,
        posterNote: NOTES.limit,
      });
      expect(routeState.storageReads).toEqual([]);
    });
  });

  it("counts two connections of one person together, another person apart, and contact lists apart", async () => {
    await inRollback(async (tx) => {
      const contacts = [{ name: "Kontak Uji", phone: "081234567804", roleLabel: "Ketua" }];
      const repost = await publishedRepost(tx, 1, repostFields({ contacts }));
      const first = await connectPerson(tx);
      const other = await connectPerson(tx);

      await showPoster(first, repost);
      await disconnect(first.userId);
      const reconnected = await connectAccount(first.userId);
      await showPoster(reconnected, repost);
      await showPoster(other, repost);

      expect(redisState.counts.get(postersKeyOf(first.userId))).toBe(2);
      expect(redisState.counts.get(postersKeyOf(other.userId))).toBe(1);
      expect(redisState.counts.has(contactsKeyOf(first.userId))).toBe(false);
      const asked = inputOf(repost, { includeContacts: true });
      redisState.counts.set(postersKeyOf(first.userId), 50);
      const list = await callAs(reconnected, "read_repost_details", asked);
      expect(list.structuredContent.contacts).toHaveLength(1);
      expect(redisState.counts.get(contactsKeyOf(first.userId))).toBe(1);
      expect(redisState.counts.get(postersKeyOf(first.userId))).toBe(50);
      redisState.counts.set(postersKeyOf(first.userId), 2);
      redisState.counts.set(contactsKeyOf(first.userId), 50);
      expect(imageBlocksOf(await showPoster(reconnected, repost))).toHaveLength(1);
    });
  });

  it("takes no place for a poster that does not exist and while storage is off", async () => {
    await inRollback(async (tx) => {
      const repost = await publishedRepost(tx, 2);
      const bare = await publishedRepost(tx, 0);
      const person = await connectPerson(tx);

      const tooHigh = await showPoster(person, repost, { position: 3 });
      const none = await showPoster(person, bare);
      routeState.r2Available = false;
      const storageOff = await showPoster(person, repost);

      expect(tooHigh.structuredContent).toMatchObject({
        posterCount: 2,
        previewUrl: null,
        posterNote: NOTES.placeTooHigh,
      });
      expect(none.structuredContent).toMatchObject({
        url: pageUrlOf(bare),
        posterCount: 0,
        previewUrl: null,
        posterNote: NOTES.noPoster,
      });
      expect(storageOff.structuredContent.posterNote).toBe(NOTES.unavailable);
      for (const answer of [tooHigh, none, storageOff]) {
        expect(answer.isError).toBe(false);
        expect(imageBlocksOf(answer)).toEqual([]);
      }
      expect(redisState.counts.has(postersKeyOf(person.userId))).toBe(false);
      expect(routeState.storageReads).toEqual([]);
    });
  });

  it("gives no poster when the limit cannot be counted", async () => {
    await inRollback(async (tx) => {
      const repost = await publishedRepost(tx, 1);
      const person = await connectPerson(tx);
      redisState.uncountedKeyPrefix = "rl:connected-app-posters:";

      const answer = await showPoster(person, repost);

      expect(answer.structuredContent).toMatchObject({
        url: pageUrlOf(repost),
        previewUrl: null,
        posterNote: NOTES.unavailable,
      });
      expect(imageBlocksOf(answer)).toEqual([]);
      expect(routeState.storageReads).toEqual([]);
    });
  });
});

describeDb("what a stored file and a call leave behind", () => {
  it("a stored file that is no picture gives the note and the page", async () => {
    await inRollback(async (tx) => {
      const repost = await publishedRepost(tx, 1);
      const person = await connectPerson(tx);
      const fileKey = repost.fileKeys[0]!;
      // The PNG signature and then nothing a decoder can read.
      const broken = new Uint8Array(2000);
      broken.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
      storeBytes(fileKey, broken);
      const undecodable = await showPoster(person, repost);
      storeBytes(fileKey, new TextEncoder().encode("bukan gambar sama sekali"));
      const notAPicture = await showPoster(person, repost);
      routeState.storedObjects.delete(fileKey);
      const missing = await showPoster(person, repost);

      for (const answer of [undecodable, notAPicture, missing]) {
        expect(answer.isError).toBe(false);
        expect(imageBlocksOf(answer)).toEqual([]);
        expect(answer.structuredContent).toMatchObject({
          url: pageUrlOf(repost),
          previewUrl: null,
          posterNote: NOTES.unavailable,
        });
      }
    });
  });

  it("a storage that fails gives the note and the page", async () => {
    await inRollback(async (tx) => {
      const repost = await publishedRepost(tx, 1);
      const person = await connectPerson(tx);
      const fileKey = repost.fileKeys[0]!;
      routeState.storageFails = true;
      vi.mocked(logger.error).mockClear();

      const answer = await runAsInNextJs(() => showPoster(person, repost));

      expect(answer.isError).toBe(false);
      expect(imageBlocksOf(answer)).toEqual([]);
      expect(answer.structuredContent).toMatchObject({
        url: pageUrlOf(repost),
        posterCount: 1,
        previewUrl: null,
        posterNote: NOTES.unavailable,
      });
      expect(redisState.counts.get(postersKeyOf(person.userId))).toBe(1);
      expect(logger.error).toHaveBeenCalledOnce();
      expect(sentryCapture).toHaveBeenCalledOnce();
      const [reported] = sentryCapture.mock.calls[0]! as [Error];
      const logged = JSON.stringify([
        vi.mocked(logger.debug).mock.calls,
        vi.mocked(logger.info).mock.calls,
        vi.mocked(logger.warn).mock.calls,
        vi.mocked(logger.error).mock.calls,
      ]);
      expect(`${reported.message}\n${reported.stack}\n${reported.cause}`).not.toContain(fileKey);
      expect(logged).not.toContain(fileKey);
    });
  });

  it("writes one call row, and no title, address or picture reaches a log line", async () => {
    await inRollback(async (tx) => {
      const title = "Lomba Rahasia Pencatatan";
      const repost = await publishedRepost(tx, 1, repostFields({ title }));
      const person = await connectPerson(tx);
      vi.mocked(logger.info).mockClear();

      const answer = await showPoster(person, repost);

      expect(await callRowsOf(tx, person.userId)).toEqual([{ tool: TOOL, outcome: "answered" }]);
      const picture = imageBlocksOf(answer)[0]!.data!;
      const logged = JSON.stringify([
        vi.mocked(logger.debug).mock.calls,
        vi.mocked(logger.info).mock.calls,
        vi.mocked(logger.warn).mock.calls,
        vi.mocked(logger.error).mock.calls,
        sentryCapture.mock.calls,
      ]);
      expect(logged).toContain(TOOL);
      const secrets = [
        title,
        repost.slug,
        "share-image",
        "/competitions/",
        repost.fileKeys[0]!,
        picture.slice(0, 40),
      ];
      for (const secret of secrets) expect(logged).not.toContain(secret);
    });
  });
});
