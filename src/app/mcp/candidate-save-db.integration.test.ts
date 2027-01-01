// @vitest-environment node
//
// The tools that save and remove a lomba, through the POST of the MCP address against real rows.
// Every person is connected through the allow route and the token endpoint, and the Redis client is
// a stand-in that keeps real counts and real texts. Every test runs in a transaction that is rolled
// back.

import { createHash } from "node:crypto";
import { and, eq } from "drizzle-orm";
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

// Storage is not reachable in this run.
vi.mock("@/server/storage/r2.client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/storage/r2.client")>()),
  readObjectHead: async () => new Uint8Array([0xff, 0xd8, 0xff]),
  headObject: async () => ({
    sizeBytes: 2048,
    contentType: "image/jpeg",
    lastModified: new Date(),
  }),
  deleteObject: async () => undefined,
  isR2Available: () => true,
  generatePresignedGetUrl: async () => "https://storage.example.test/a-signed-address",
}));

// The write of a call row and the lock of a write, passed through to the real functions so that a
// test can make one fail or end a connection just before the other.
vi.mock("@/server/connected-apps/connected-app-call-record", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/server/connected-apps/connected-app-call-record")>();
  return { ...actual, writeConnectedAppCall: vi.fn(actual.writeConnectedAppCall) };
});

vi.mock("@/server/connected-apps/connected-app-grant-service", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/server/connected-apps/connected-app-grant-service")>();
  return { ...actual, holdAccountAndGrant: vi.fn(actual.holdAccountAndGrant) };
});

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

import { POST as takedownStaffRepostRoute } from "@/app/api/platform-ops/reposts/[competitionId]/takedown/route";
import { POST as allowPOST } from "@/app/api/v1/me/connected-apps/route";
import { POST as mcpPOST } from "@/app/mcp/route";
import { POST as tokenPOST } from "@/app/oauth/token/route";
import { absoluteSiteUrl } from "@/config/site-url";
import type { AppRole } from "@/lib/access/roles";
import { logger } from "@/lib/logger";
import { unpublishCompetition } from "@/server/competitions/competition-service";
import { writeConnectedAppCall } from "@/server/connected-apps/connected-app-call-record";
import { CONNECTED_APP_CLIENTS } from "@/server/connected-apps/connected-app-clients";
import { holdAccountAndGrant } from "@/server/connected-apps/connected-app-grant-service";
import {
  isSavedCompetition,
  listSavedCompetitions,
} from "@/server/saved-competitions/saved-competition-service";
import { selectDueSavedListingReminders } from "@/server/saved-competitions/saved-listing-reminder-service";
import { plantCabangFromCompetition } from "@/server/testing/hosted-cabang-seed";
import {
  actAs,
  bindRouteState,
  closeFixtureDatabase,
  competitionRowOf,
  DAY_MS,
  freshLetters,
  inRollback,
  institutionSlugOf,
  jsonRequest,
  paramsOf,
  publishedStaffRepost,
  seedHost,
  seedUser,
  type Body,
  type Host,
} from "@/server/testing/open-competition-fixtures";

bindRouteState(routeState);
afterAll(closeFixtureDatabase);

beforeEach(() => {
  vi.clearAllMocks();
  routeState.actorUserId = null;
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
const SAVE_TOOL = "save_competition";
const UNSAVE_TOOL = "unsave_competition";
const SAVED_LIST_TOOL = "list_my_saved_competitions";
const SAVE_SCOPES = ["candidate_view", "candidate_saves"];
const SAVED_NOTE =
  "Saved. Reminders can go out by email and in the inbox before the deadlines that are still " +
  "ahead. A lomba that is cancelled or under review, or one without such a deadline, gets none. " +
  "This is not a registration.";

type Person = { userId: string; accessToken: string };

// One connection of the app to an account with the permissions named, and the access token the app
// got for it.
const connect = async (
  userId: string,
  scopes: string[] = SAVE_SCOPES,
  role: AppRole = "candidate",
): Promise<Person> => {
  const query = new URLSearchParams({
    response_type: "code",
    client_id: CLIENT.clientId,
    redirect_uri: CLIENT.redirectUri,
    code_challenge: CHALLENGE,
    code_challenge_method: "S256",
    state: "state",
    scope: scopes.join(" "),
  });
  actAs(userId, role);
  const allowed = await allowPOST(
    new Request("http://localhost/api/v1/me/connected-apps", {
      method: "POST",
      headers: { "content-type": "application/json", "x-expected-user-id": userId },
      body: JSON.stringify({ query: query.toString(), scopes }),
    }),
  );
  expect(allowed.status).toBe(200);
  const { redirectTo } = (await allowed.json()) as { redirectTo: string };
  routeState.actorUserId = null;
  const params = {
    grant_type: "authorization_code",
    client_id: CLIENT.clientId,
    code: new URL(redirectTo).searchParams.get("code")!,
    redirect_uri: CLIENT.redirectUri,
    code_verifier: VERIFIER,
  };
  const exchanged = await tokenPOST(
    new Request("http://localhost/oauth/token", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(params).toString(),
    }),
  );
  expect(exchanged.status).toBe(200);
  const tokens = (await exchanged.json()) as { access_token: string };
  return { userId, accessToken: tokens.access_token };
};

const connectedCandidate = async (tx: Database): Promise<Person> =>
  connect(await seedUser(tx, "saver", "candidate"));

const postCall = (name: string, input: Body, person: Person): Promise<Response> => {
  const meta = {
    "io.modelcontextprotocol/protocolVersion": "2026-07-28",
    "io.modelcontextprotocol/clientInfo": { name: "test", version: "1" },
    "io.modelcontextprotocol/clientCapabilities": {},
  };
  const message = {
    jsonrpc: "2.0",
    id: 1,
    method: "tools/call",
    params: { name, arguments: input, _meta: meta },
  };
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
        authorization: `Bearer ${person.accessToken}`,
      },
      body: JSON.stringify(message),
    }),
  );
};

type ToolReply = {
  isError: boolean;
  content: [{ type: "text"; text: string }];
  structuredContent: Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
};

const call = async (person: Person, name: string, input: Body = {}): Promise<ToolReply> => {
  const response = await postCall(name, input, person);
  expect(response.status).toBe(200);
  const body = (await response.json()) as { result: ToolReply };
  return body.result;
};

const errorOf = (answer: ToolReply) =>
  answer.isError ? JSON.parse(answer.content[0].text).error : undefined;

const answerOf = (answer: ToolReply) => {
  expect(answer.isError, answer.content[0].text).toBe(false);
  return answer.structuredContent;
};

type Listed = { institutionSlug: string; slug: string; id: string; title: string };

type CompetitionValues = Partial<typeof schema.competitions.$inferInsert>;

// Planted directly: a published competition, unless `values` says otherwise.
const plantCompetition = async (
  tx: Database,
  host: Host,
  values: CompetitionValues = {},
): Promise<Listed> => {
  const [row] = await tx
    .insert(schema.competitions)
    .values({
      institutionId: host.institutionId,
      slug: `simpan-${freshLetters()}${freshLetters()}`,
      title: `Lomba Simpan ${freshLetters()}`,
      status: "published",
      publishedAt: new Date(),
      registrationEndAt: new Date("2030-03-01T03:00:00Z"),
      eventStartAt: new Date("2030-04-01T03:00:00Z"),
      eventEndAt: new Date("2030-04-02T03:00:00Z"),
      ...values,
    })
    .returning({
      id: schema.competitions.id,
      slug: schema.competitions.slug,
      title: schema.competitions.title,
    });
  return { ...row!, institutionSlug: host.institutionSlug };
};

const addressOf = ({ institutionSlug, slug }: { institutionSlug: string; slug: string }) => ({
  institutionSlug,
  slug,
});

const savesOfCompetition = (tx: Database, competitionId: string) =>
  tx
    .select()
    .from(schema.competitionSaves)
    .where(eq(schema.competitionSaves.competitionId, competitionId));

const savesOfUser = (tx: Database, userId: string) =>
  tx.select().from(schema.competitionSaves).where(eq(schema.competitionSaves.userId, userId));

const plantSave = (tx: Database, userId: string, competitionId: string) =>
  tx.insert(schema.competitionSaves).values({ userId, competitionId });

const grantIdOf = async (tx: Database, userId: string): Promise<string> => {
  const [grant] = await tx
    .select({ id: schema.connectedAppGrants.id })
    .from(schema.connectedAppGrants)
    .where(eq(schema.connectedAppGrants.userId, userId));
  return grant!.id;
};

const callRowsOf = async (tx: Database, userId: string) =>
  tx
    .select({
      tool: schema.connectedAppCalls.tool,
      outcome: schema.connectedAppCalls.outcome,
      competitionId: schema.connectedAppCalls.competitionId,
    })
    .from(schema.connectedAppCalls)
    .innerJoin(
      schema.connectedAppGrants,
      eq(schema.connectedAppGrants.id, schema.connectedAppCalls.grantId),
    )
    .where(eq(schema.connectedAppGrants.userId, userId));

// A repost that platform staff published and then took down, both through their routes.
const removedRepost = async (tx: Database): Promise<Listed> => {
  const competitionId = await publishedStaffRepost(tx);
  const takedown = await takedownStaffRepostRoute(
    jsonRequest("POST", { reason: "Lomba dibatalkan." }),
    paramsOf(competitionId),
  );
  expect(takedown.status).toBe(200);
  routeState.actorUserId = null;
  const institutionSlug = await institutionSlugOf(tx, competitionId);
  const { slug, title } = await competitionRowOf(tx, competitionId);
  return { id: competitionId, institutionSlug, slug, title };
};

const describeDb = describe.skipIf(skipWithoutDatabase);

describeDb("save_competition", () => {
  it("saves a public lomba, and the site and list_my_saved_competitions show it", async () => {
    await inRollback(async (tx) => {
      const competition = await plantCompetition(tx, await seedHost(tx));
      const person = await connectedCandidate(tx);

      const answer = await call(person, SAVE_TOOL, addressOf(competition));

      const { institutionSlug, slug, title } = competition;
      expect(answerOf(answer)).toEqual({
        institutionSlug,
        slug,
        title: { listingText: title },
        url: absoluteSiteUrl(`/competitions/${institutionSlug}/${slug}`),
        isSaved: true,
        wasAlreadySaved: false,
        note: SAVED_NOTE,
      });
      expect(JSON.stringify(answer)).not.toContain(competition.id);
      expect(await isSavedCompetition(person.userId, competition.id, tx)).toBe(true);
      const onTheSite = await listSavedCompetitions(person.userId, {}, tx);
      expect(onTheSite.data.map((item) => item.competitionId)).toEqual([competition.id]);
      const listed = answerOf(await call(person, SAVED_LIST_TOOL));
      expect(listed.competitions.map((item: Listed) => item.slug)).toEqual([slug]);
    });
  });

  it("says so on a second save and keeps the first time", async () => {
    await inRollback(async (tx) => {
      const competition = await plantCompetition(tx, await seedHost(tx));
      const person = await connectedCandidate(tx);
      answerOf(await call(person, SAVE_TOOL, addressOf(competition)));
      const firstSavedAt = new Date("2026-01-01T00:00:00Z");
      await tx
        .update(schema.competitionSaves)
        .set({ savedAt: firstSavedAt })
        .where(eq(schema.competitionSaves.userId, person.userId));

      const again = answerOf(await call(person, SAVE_TOOL, addressOf(competition)));

      expect(again.wasAlreadySaved).toBe(true);
      expect(again.isSaved).toBe(true);
      const rows = await savesOfUser(tx, person.userId);
      expect(rows.map((row) => row.savedAt)).toEqual([firstSavedAt]);
    });
  });

  it("cannot save what is not public", async () => {
    await inRollback(async (tx) => {
      const host = await seedHost(tx);
      const suspendedHost = await seedHost(tx);
      await tx
        .update(schema.institutions)
        .set({ suspendedAt: new Date() })
        .where(eq(schema.institutions.id, suspendedHost.institutionId));
      const unpublished = await plantCompetition(tx, host);
      await unpublishCompetition(host.ownerId, unpublished.id, tx);
      const hidden = {
        draft: await plantCompetition(tx, host, { status: "draft", publishedAt: null }),
        unpublished,
        deleted: await plantCompetition(tx, host, { deletedAt: new Date() }),
        removedRepost: await removedRepost(tx),
        suspended: await plantCompetition(tx, suspendedHost),
        unknown: { institutionSlug: host.institutionSlug, slug: "tidak-ada", id: "", title: "" },
      };
      const person = await connectedCandidate(tx);

      const refusals = [];
      for (const competition of Object.values(hidden)) {
        refusals.push(await call(person, SAVE_TOOL, addressOf(competition)));
      }

      expect(await savesOfUser(tx, person.userId)).toEqual([]);
      expect(refusals[0]!.isError).toBe(true);
      expect(errorOf(refusals[0]!)).toEqual({
        code: "competition_not_found",
        message: "No public competition is at this address.",
        retryable: false,
        nextStep: "Search again and use the institutionSlug and slug of a result.",
      });
      const bytes = refusals.map((refusal) => JSON.stringify(refusal));
      expect(new Set(bytes)).toEqual(new Set([bytes[0]]));
    });
  });

  it("writes one call row with the save, and none of either when the row fails", async () => {
    await inRollback(async (tx) => {
      const competition = await plantCompetition(tx, await seedHost(tx));
      const person = await connectedCandidate(tx);
      const failing = await connectedCandidate(tx);

      answerOf(await call(person, SAVE_TOOL, addressOf(competition)));
      vi.mocked(writeConnectedAppCall).mockRejectedValueOnce(new Error("No row"));
      const refused = await call(failing, SAVE_TOOL, addressOf(competition));

      const row = { tool: SAVE_TOOL, outcome: "answered", competitionId: competition.id };
      expect(await callRowsOf(tx, person.userId)).toEqual([row]);
      expect(errorOf(refused)?.code).toBe("temporarily_unavailable");
      expect(await savesOfUser(tx, failing.userId)).toEqual([]);
      // The refused call still leaves the row every call of a person leaves.
      expect(await callRowsOf(tx, failing.userId)).toEqual([
        { tool: SAVE_TOOL, outcome: "failed", competitionId: null },
      ]);
    });
  });

  it("a grant without candidate_saves gets 403 and nothing is saved", async () => {
    await inRollback(async (tx) => {
      const host = await seedHost(tx);
      const competition = await plantCompetition(tx, host);
      const everyOther = [
        "repost_details",
        "competitions_view",
        "competitions_draft",
        "candidate_view",
      ];
      const viewer = await connect(await seedUser(tx, "viewer", "candidate"), ["candidate_view"]);
      const organizer = await connect(host.ownerId, everyOther, "recruiter");

      // The app is told to ask again for what it holds and the permission to save.
      const askedAgain = [
        { person: viewer, scope: "candidate_view candidate_saves" },
        {
          person: organizer,
          scope:
            "repost_details competitions_view competitions_draft candidate_view candidate_saves",
        },
      ];
      for (const { person, scope } of askedAgain) {
        for (const tool of [SAVE_TOOL, UNSAVE_TOOL]) {
          const response = await postCall(tool, addressOf(competition), person);

          expect(response.status).toBe(403);
          const challenge = response.headers.get("www-authenticate")!;
          expect(/ scope="([^"]*)"/.exec(challenge)?.[1]).toBe(scope);
        }
      }
      expect(await savesOfCompetition(tx, competition.id)).toEqual([]);
    });
  });

  it("a connection that ended between the check and the write saves nothing", async () => {
    const { holdAccountAndGrant: asItIs } = await vi.importActual<
      typeof import("@/server/connected-apps/connected-app-grant-service")
    >("@/server/connected-apps/connected-app-grant-service");
    type Ending = (tx: Database, userId: string) => Promise<unknown>;
    const onGrant =
      (values: Partial<typeof schema.connectedAppGrants.$inferInsert>): Ending =>
      (tx, userId) =>
        tx
          .update(schema.connectedAppGrants)
          .set(values)
          .where(eq(schema.connectedAppGrants.userId, userId));
    const suspend: Ending = (tx, userId) =>
      tx.update(schema.users).set({ suspendedAt: new Date() }).where(eq(schema.users.id, userId));
    const endings: [string, Ending][] = [
      ["the grant ended", onGrant({ endedAt: new Date(), endedReason: "disconnected" })],
      ["the account suspended", suspend],
      ["the scope not held", onGrant({ scopes: ["candidate_view"] })],
    ];

    for (const [ending, end] of endings) {
      await inRollback(async (tx) => {
        const competition = await plantCompetition(tx, await seedHost(tx));
        const person = await connectedCandidate(tx);
        vi.mocked(holdAccountAndGrant).mockImplementationOnce(async (lockTx, holder) => {
          await end(tx, holder.userId);
          await asItIs(lockTx, holder);
        });

        const refused = await call(person, SAVE_TOOL, addressOf(competition));

        expect(errorOf(refused), ending).toEqual({
          code: "connection_ended",
          message: "This connection to Lombakita has ended, so nothing was changed.",
          retryable: false,
          nextStep: "The person can connect Lombakita again in Claude.",
        });
        expect(await savesOfUser(tx, person.userId), ending).toEqual([]);
      });
    }
  });

  it("the reminders take a save of Claude like one of the site", async () => {
    await inRollback(async (tx) => {
      const closeAt = new Date("2030-03-01T03:00:00Z");
      const competition = await plantCompetition(tx, await seedHost(tx), {
        registrationEndAt: closeAt,
      });
      await plantCabangFromCompetition(tx, competition.id);
      const person = await connectedCandidate(tx);

      answerOf(await call(person, SAVE_TOOL, addressOf(competition)));

      // One hour after the reminder of three days before the close is due.
      const now = new Date(closeAt.getTime() - 3 * DAY_MS + 60 * 60 * 1000);
      const due = await selectDueSavedListingReminders(now, tx);
      expect(due.filter((reminder) => reminder.userId === person.userId)).toMatchObject([
        { competitionId: competition.id, deadlineKind: "registration_close" },
      ]);
    });
  });

  it("saves a cancelled public lomba, says it gets no reminder and sends none", async () => {
    await inRollback(async (tx) => {
      const closeAt = new Date("2030-03-01T03:00:00Z");
      const competition = await plantCompetition(tx, await seedHost(tx), {
        registrationEndAt: closeAt,
        cancelledAt: new Date(),
      });
      await plantCabangFromCompetition(tx, competition.id);
      const person = await connectedCandidate(tx);

      const answer = answerOf(await call(person, SAVE_TOOL, addressOf(competition)));

      expect(answer.note).toBe(SAVED_NOTE);
      expect(await savesOfUser(tx, person.userId)).toHaveLength(1);
      // One hour after the reminder of three days before the close would be due.
      const now = new Date(closeAt.getTime() - 3 * DAY_MS + 60 * 60 * 1000);
      const due = await selectDueSavedListingReminders(now, tx);
      expect(due.filter((reminder) => reminder.userId === person.userId)).toEqual([]);
    });
  });

  it("log lines hold no title and no user id", async () => {
    await inRollback(async (tx) => {
      const competition = await plantCompetition(tx, await seedHost(tx));
      const person = await connectedCandidate(tx);
      const grantId = await grantIdOf(tx, person.userId);
      vi.mocked(logger.info).mockClear();

      answerOf(await call(person, SAVE_TOOL, addressOf(competition)));
      answerOf(await call(person, SAVE_TOOL, addressOf(competition)));
      answerOf(await call(person, UNSAVE_TOOL, addressOf(competition)));
      answerOf(await call(person, UNSAVE_TOOL, addressOf(competition)));

      const logged = JSON.stringify([
        vi.mocked(logger.info).mock.calls,
        vi.mocked(logger.warn).mock.calls,
        vi.mocked(logger.error).mock.calls,
      ]);
      expect(logged).not.toContain(competition.title);
      expect(logged).not.toContain(person.userId);
      const written = vi
        .mocked(logger.info)
        .mock.calls.filter(([event]) => event === "mcp.save_written");
      const line = (tool: string) => [
        "mcp.save_written",
        { grantId, competitionId: competition.id, tool },
      ];
      expect(written).toEqual([line(SAVE_TOOL), line(UNSAVE_TOOL)]);
    });
  });
});

describeDb("the daily limit of saves", () => {
  // Planted directly: the rows of answered calls of one connection, made just now unless `madeAt`
  // says otherwise.
  const plantCallRows = async (
    tx: Database,
    userId: string,
    { tool = SAVE_TOOL, count, madeAt }: { tool?: string; count: number; madeAt?: Date },
  ) => {
    const row = {
      grantId: await grantIdOf(tx, userId),
      tool,
      outcome: "answered" as const,
      createdAt: madeAt,
    };
    await tx.insert(schema.connectedAppCalls).values(Array.from({ length: count }, () => row));
  };

  it("refuses a save after 100 answered saves and saves nothing", async () => {
    await inRollback(async (tx) => {
      const competition = await plantCompetition(tx, await seedHost(tx));
      const person = await connectedCandidate(tx);
      await plantCallRows(tx, person.userId, { count: 100 });

      const refused = await call(person, SAVE_TOOL, addressOf(competition));

      expect(errorOf(refused)).toEqual({
        code: "save_limit_reached",
        message:
          "Connected apps have saved 100 times for this account in the last 24 hours, which is " +
          "the limit.",
        retryable: false,
        nextStep:
          "Removing saved lomba does not make room. " +
          `The person can save more lomba on the site at ${absoluteSiteUrl("/competitions")}.`,
      });
      expect(await savesOfUser(tx, person.userId)).toEqual([]);
    });
  });

  it("saves after 99 answered saves", async () => {
    await inRollback(async (tx) => {
      const competition = await plantCompetition(tx, await seedHost(tx));
      const person = await connectedCandidate(tx);
      await plantCallRows(tx, person.userId, { count: 99 });

      const answer = answerOf(await call(person, SAVE_TOOL, addressOf(competition)));

      expect(answer.wasAlreadySaved).toBe(false);
      expect(await savesOfUser(tx, person.userId)).toHaveLength(1);
    });
  });

  it("at the limit, says that a saved lomba was already saved", async () => {
    await inRollback(async (tx) => {
      const competition = await plantCompetition(tx, await seedHost(tx));
      const person = await connectedCandidate(tx);
      await plantSave(tx, person.userId, competition.id);
      await plantCallRows(tx, person.userId, { count: 100 });

      const answer = answerOf(await call(person, SAVE_TOOL, addressOf(competition)));

      expect(answer.wasAlreadySaved).toBe(true);
      expect(await savesOfUser(tx, person.userId)).toHaveLength(1);
    });
  });

  it("does not count older saves, saves of another person or removals", async () => {
    await inRollback(async (tx) => {
      const competition = await plantCompetition(tx, await seedHost(tx));
      const person = await connectedCandidate(tx);
      const other = await connectedCandidate(tx);
      const beforeTheLastDay = new Date(Date.now() - DAY_MS - 60 * 60 * 1000);
      await plantCallRows(tx, person.userId, { count: 100, madeAt: beforeTheLastDay });
      await plantCallRows(tx, other.userId, { count: 100 });
      await plantCallRows(tx, person.userId, { tool: UNSAVE_TOOL, count: 100 });

      const answer = answerOf(await call(person, SAVE_TOOL, addressOf(competition)));

      expect(answer.wasAlreadySaved).toBe(false);
      expect(await savesOfUser(tx, person.userId)).toHaveLength(1);
    });
  });

  it("still removes a save at the limit", async () => {
    await inRollback(async (tx) => {
      const competition = await plantCompetition(tx, await seedHost(tx));
      const person = await connectedCandidate(tx);
      await plantSave(tx, person.userId, competition.id);
      await plantCallRows(tx, person.userId, { count: 100 });

      const answer = answerOf(await call(person, UNSAVE_TOOL, addressOf(competition)));

      expect(answer.wasSaved).toBe(true);
      expect(await savesOfUser(tx, person.userId)).toEqual([]);
    });
  });
});

describeDb("unsave_competition", () => {
  it("removes a save, also of a lomba that is no longer public", async () => {
    await inRollback(async (tx) => {
      const host = await seedHost(tx);
      const open = await plantCompetition(tx, host);
      const unpublished = await plantCompetition(tx, host, { status: "draft" });
      const removed = await removedRepost(tx);
      const person = await connectedCandidate(tx);
      for (const competition of [open, unpublished, removed]) {
        await plantSave(tx, person.userId, competition.id);
      }

      for (const competition of [open, unpublished, removed]) {
        const answer = await call(person, UNSAVE_TOOL, addressOf(competition));

        expect(answerOf(answer)).toEqual({
          ...addressOf(competition),
          isSaved: false,
          wasSaved: true,
        });
      }

      expect(await savesOfUser(tx, person.userId)).toEqual([]);
      const rows = await callRowsOf(tx, person.userId);
      expect(new Set(rows.map((row) => row.competitionId))).toEqual(
        new Set([open.id, unpublished.id, removed.id]),
      );
    });
  });

  it("removes only the own save", async () => {
    await inRollback(async (tx) => {
      const competition = await plantCompetition(tx, await seedHost(tx));
      const person = await connectedCandidate(tx);
      const other = await seedUser(tx, "other_saver", "candidate");
      await plantSave(tx, person.userId, competition.id);
      await plantSave(tx, other, competition.id);

      answerOf(await call(person, UNSAVE_TOOL, addressOf(competition)));

      const rows = await savesOfCompetition(tx, competition.id);
      expect(rows.map((row) => row.userId)).toEqual([other]);
    });
  });

  it("says the same for never saved, saved by another and unknown", async () => {
    await inRollback(async (tx) => {
      const host = await seedHost(tx);
      const neverSaved = await plantCompetition(tx, host);
      const ofAnother = await plantCompetition(tx, host);
      const other = await seedUser(tx, "other_saver", "candidate");
      await plantSave(tx, other, ofAnother.id);
      const person = await connectedCandidate(tx);
      const unknown = { institutionSlug: host.institutionSlug, slug: "tidak-ada" };

      for (const address of [addressOf(neverSaved), addressOf(ofAnother), unknown]) {
        const answer = await call(person, UNSAVE_TOOL, address);

        expect(answerOf(answer)).toEqual({ ...address, isSaved: false, wasSaved: false });
      }

      expect(await savesOfCompetition(tx, ofAnother.id)).toHaveLength(1);
      const rows = await callRowsOf(tx, person.userId);
      const unnamed = { tool: UNSAVE_TOOL, outcome: "answered", competitionId: null };
      expect(rows).toEqual([unnamed, unnamed, unnamed]);
    });
  });
});

describeDb("a recruiter account", () => {
  it("a recruiter account saves and removes", async () => {
    await inRollback(async (tx) => {
      const host = await seedHost(tx);
      const competition = await plantCompetition(tx, host);
      const recruiter = await connect(host.ownerId, SAVE_SCOPES, "recruiter");
      const savedRows = () =>
        tx
          .select()
          .from(schema.competitionSaves)
          .where(
            and(
              eq(schema.competitionSaves.userId, host.ownerId),
              eq(schema.competitionSaves.competitionId, competition.id),
            ),
          );

      expect(
        answerOf(await call(recruiter, SAVE_TOOL, addressOf(competition))).wasAlreadySaved,
      ).toBe(false);
      expect(await savedRows()).toHaveLength(1);
      expect(answerOf(await call(recruiter, UNSAVE_TOOL, addressOf(competition))).wasSaved).toBe(
        true,
      );
      expect(await savedRows()).toEqual([]);
    });
  });
});
