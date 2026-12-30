// @vitest-environment node
//
// The list of an account's apps and the disconnect, against real rows. Every connection comes from
// allowConnectedApp and the code exchange. A row is written by hand only to move a time into the
// past or to change what an account is. Every test runs in a transaction that is rolled back.

import { createHash, randomUUID } from "node:crypto";
import { and, asc, eq, isNotNull } from "drizzle-orm";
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

vi.mock("@/server/db/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/db/client")>();
  return { ...actual, getDb: () => routeState.transaction ?? actual.getDb() };
});

import { logger } from "@/lib/logger";
import { CONNECTED_APP_CLIENTS } from "@/server/connected-apps/connected-app-clients";
import {
  allowConnectedApp,
  exchangeConnectedAppCode,
  findConnectedAppCode,
  findConnectedAppToken,
  refreshConnectedAppTokens,
} from "@/server/connected-apps/connected-app-grant-service";
import {
  disconnectConnectedApp,
  listAppsReadingCompetitions,
  listConnectedApps,
  readConnectionEndedByReuse,
} from "@/server/connected-apps/connected-app-list-service";
import { checkConnectedAppGrantLive } from "@/server/connected-apps/connected-app-live-check";
import {
  bindRouteState,
  closeFixtureDatabase,
  inRollback,
  seedUser,
} from "@/server/testing/open-competition-fixtures";

bindRouteState(routeState);
afterAll(closeFixtureDatabase);

beforeEach(() => {
  vi.spyOn(logger, "warn").mockImplementation(() => {});
});

const CLIENT = CONNECTED_APP_CLIENTS[0]!;
const VERIFIER = "v".repeat(43);
const CHALLENGE = createHash("sha256").update(VERIFIER).digest("base64url");
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

const ago = (milliseconds: number): Date => new Date(Date.now() - milliseconds);

type Scopes = Parameters<typeof allowConnectedApp>[0]["scopes"];

const allowFor = async (userId: string, scopes: Scopes = ["repost_details"]): Promise<string> => {
  const result = await allowConnectedApp({
    userId,
    client: CLIENT,
    scopes,
    codeChallenge: CHALLENGE,
    sessionSignedInAt: ago(HOUR_MS),
  });
  if (result.status !== "allowed") throw new Error("The account was not allowed");
  return result.code;
};

const connect = async (userId: string, scopes?: Scopes) => {
  const code = await allowFor(userId, scopes);
  const found = await findConnectedAppCode(code);
  const result = await exchangeConnectedAppCode(found!, {
    clientId: CLIENT.clientId,
    redirectUri: CLIENT.redirectUri,
    codeVerifier: VERIFIER,
  });
  if (result.status !== "issued") throw new Error("No tokens were issued");
  return { grantId: found!.grant.id, ...result.tokens };
};

const grantsOf = (tx: Database, userId: string) =>
  tx
    .select()
    .from(schema.connectedAppGrants)
    .where(eq(schema.connectedAppGrants.userId, userId))
    .orderBy(asc(schema.connectedAppGrants.createdAt));

const changeGrant = async (
  tx: Database,
  grantId: string,
  values: Partial<typeof schema.connectedAppGrants.$inferInsert>,
): Promise<void> => {
  await tx
    .update(schema.connectedAppGrants)
    .set(values)
    .where(eq(schema.connectedAppGrants.id, grantId));
};

const changeUser = async (
  tx: Database,
  userId: string,
  values: Partial<typeof schema.users.$inferInsert>,
): Promise<void> => {
  await tx.update(schema.users).set(values).where(eq(schema.users.id, userId));
};

describe.skipIf(skipWithoutDatabase)("the list of an account's apps", () => {
  it("shows one row for two live connections of one app, with both times", async () => {
    await inRollback(async (tx) => {
      const userId = await seedUser(tx, "list_two", "candidate");
      const older = await connect(userId);
      const newer = await connect(userId);
      const connectedAt = ago(5 * DAY_MS);
      const lastUsedAt = ago(DAY_MS);
      await changeGrant(tx, older.grantId, { createdAt: connectedAt, lastUsedAt: ago(3 * DAY_MS) });
      await changeGrant(tx, newer.grantId, { createdAt: ago(2 * DAY_MS), lastUsedAt });

      expect(await listConnectedApps(userId)).toEqual([
        {
          key: CLIENT.key,
          name: CLIENT.name,
          host: CLIENT.host,
          scopes: ["repost_details"],
          connectedAt,
          lastUsedAt,
        },
      ]);
    });
  });

  it("shows a connection that was never used", async () => {
    await inRollback(async (tx) => {
      const userId = await seedUser(tx, "list_unused", "recruiter");
      await connect(userId);

      const [app] = await listConnectedApps(userId);

      expect(app!.lastUsedAt).toBeNull();
    });
  });

  it("does not list a code that was never exchanged", async () => {
    await inRollback(async (tx) => {
      const userId = await seedUser(tx, "list_code", "candidate");
      await allowFor(userId);

      expect(await listConnectedApps(userId)).toEqual([]);
    });
  });

  it("does not list another account's connection", async () => {
    await inRollback(async (tx) => {
      const userId = await seedUser(tx, "list_mine", "candidate");
      const otherId = await seedUser(tx, "list_theirs", "candidate");
      await connect(otherId);

      expect(await listConnectedApps(userId)).toEqual([]);
    });
  });

  it.each([
    [
      "a password change",
      async (tx: Database, userId: string) =>
        changeUser(tx, userId, { sessionsInvalidBefore: new Date() }),
    ],
    [
      "30 unused days",
      async (tx: Database, userId: string) => {
        const [grant] = await grantsOf(tx, userId);
        await changeGrant(tx, grant!.id, { createdAt: ago(30 * DAY_MS) });
      },
    ],
    [
      "a role change",
      async (tx: Database, userId: string) => changeUser(tx, userId, { role: "platform_ops" }),
    ],
    [
      "a suspension",
      async (tx: Database, userId: string) => changeUser(tx, userId, { suspendedAt: new Date() }),
    ],
  ])("does not list a connection that has no access after %s", async (_case, endAccess) => {
    await inRollback(async (tx) => {
      const userId = await seedUser(tx, "list_ended", "candidate");
      await connect(userId);
      expect(await listConnectedApps(userId)).toHaveLength(1);

      await endAccess(tx, userId);

      expect(await listConnectedApps(userId)).toEqual([]);
    });
  });
});

describe.skipIf(skipWithoutDatabase)("the disconnect", () => {
  it("ends every open connection of this account with one call", async () => {
    await inRollback(async (tx) => {
      const userId = await seedUser(tx, "end_both", "candidate");
      await connect(userId);
      await connect(userId);
      await allowFor(userId);

      await disconnectConnectedApp(userId, CLIENT.clientId);

      const grants = await grantsOf(tx, userId);
      expect(grants.map((grant) => grant.endedReason)).toEqual([
        "disconnected",
        "disconnected",
        "disconnected",
      ]);
      expect(await listConnectedApps(userId)).toEqual([]);
    });
  });

  it("leaves another account's connection unchanged", async () => {
    await inRollback(async (tx) => {
      const userId = await seedUser(tx, "end_mine", "candidate");
      const otherId = await seedUser(tx, "end_theirs", "candidate");
      await connect(userId);
      await connect(otherId);
      const before = await grantsOf(tx, otherId);

      await disconnectConnectedApp(userId, CLIENT.clientId);

      expect(await grantsOf(tx, otherId)).toEqual(before);
      expect(await listConnectedApps(otherId)).toHaveLength(1);
    });
  });

  it("leaves this account's connection to another app unchanged", async () => {
    await inRollback(async (tx) => {
      const userId = await seedUser(tx, "end_app", "candidate");
      const other = await connect(userId);
      await changeGrant(tx, other.grantId, { clientId: `https://other.example/${randomUUID()}` });
      const before = await grantsOf(tx, userId);

      await disconnectConnectedApp(userId, CLIENT.clientId);

      expect(await grantsOf(tx, userId)).toEqual(before);
    });
  });

  it("keeps the reason of a connection that had ended before", async () => {
    await inRollback(async (tx) => {
      const userId = await seedUser(tx, "end_twice", "candidate");
      const { grantId } = await connect(userId);
      const endedAt = ago(DAY_MS);
      await changeGrant(tx, grantId, { endedAt, endedReason: "token_reused" });

      await disconnectConnectedApp(userId, CLIENT.clientId);

      const [grant] = await grantsOf(tx, userId);
      expect(grant!.endedReason).toBe("token_reused");
      expect(grant!.endedAt).toEqual(endedAt);
    });
  });

  it("leaves no live token when it runs while a refresh runs", async () => {
    await inRollback(async (tx) => {
      const userId = await seedUser(tx, "end_race", "candidate");
      const { refreshToken } = await connect(userId);
      const found = await findConnectedAppToken(refreshToken, "refresh");

      // The token was read before the disconnect, as a request in flight holds it.
      await disconnectConnectedApp(userId, CLIENT.clientId);
      const result = await refreshConnectedAppTokens(found!, { clientId: CLIENT.clientId });

      expect(result.status).toBe("refused");
      const [grant] = await grantsOf(tx, userId);
      expect(await checkConnectedAppGrantLive(grant!)).toBe("not_live");
    });
  });

  it("leaves no live token when the refresh is read and written first", async () => {
    await inRollback(async (tx) => {
      const userId = await seedUser(tx, "end_after", "candidate");
      const { refreshToken } = await connect(userId);
      const found = await findConnectedAppToken(refreshToken, "refresh");
      const rotated = await refreshConnectedAppTokens(found!, { clientId: CLIENT.clientId });
      if (rotated.status !== "issued") throw new Error("No tokens were issued");

      await disconnectConnectedApp(userId, CLIENT.clientId);

      const access = await findConnectedAppToken(rotated.tokens.accessToken, "access");
      expect(await checkConnectedAppGrantLive(access!.grant)).toBe("not_live");
    });
  });
});

const MINUTE_MS = 60 * 1000;

const codeExchange = async (code: string) => {
  const found = await findConnectedAppCode(code);
  return exchangeConnectedAppCode(found!, {
    clientId: CLIENT.clientId,
    redirectUri: CLIENT.redirectUri,
    codeVerifier: VERIFIER,
  });
};

const refreshWith = async (refreshToken: string) => {
  const found = await findConnectedAppToken(refreshToken, "refresh");
  return refreshConnectedAppTokens(found!, { clientId: CLIENT.clientId });
};

// One connection that ended because its code came back.
const connectEndedByReuse = async (userId: string): Promise<string> => {
  const code = await allowFor(userId);
  const found = await findConnectedAppCode(code);
  await codeExchange(code);
  await codeExchange(code);
  return found!.grant.id;
};

const grantWithId = async (tx: Database, grantId: string) => {
  const [grant] = await tx
    .select()
    .from(schema.connectedAppGrants)
    .where(eq(schema.connectedAppGrants.id, grantId));
  return grant!;
};

const read = (userId: string) => readConnectionEndedByReuse(userId, CLIENT.clientId);

describe.skipIf(skipWithoutDatabase)("a connection that ended by reuse", () => {
  it("gives the time for a refresh token that came back", async () => {
    await inRollback(async (tx) => {
      const userId = await seedUser(tx, "reuse_refresh", "candidate");
      const { grantId, refreshToken } = await connect(userId);
      await refreshWith(refreshToken);
      await tx
        .update(schema.connectedAppTokens)
        .set({ consumedAt: ago(61 * 1000) })
        .where(
          and(
            eq(schema.connectedAppTokens.grantId, grantId),
            isNotNull(schema.connectedAppTokens.consumedAt),
          ),
        );
      expect((await refreshWith(refreshToken)).status).toBe("refused");

      const grant = await grantWithId(tx, grantId);
      expect(grant.endedReason).toBe("token_reused");
      expect(await read(userId)).toEqual(grant.endedAt);
    });
  });

  it("gives the time for a code that came back", async () => {
    await inRollback(async (tx) => {
      const userId = await seedUser(tx, "reuse_code", "candidate");
      const grantId = await connectEndedByReuse(userId);

      const grant = await grantWithId(tx, grantId);
      expect(grant.endedReason).toBe("code_reused");
      expect(await read(userId)).toEqual(grant.endedAt);
    });
  });

  it("gives nothing after a disconnect by hand", async () => {
    await inRollback(async (tx) => {
      const userId = await seedUser(tx, "reuse_hand", "candidate");
      await connect(userId);
      await disconnectConnectedApp(userId, CLIENT.clientId);

      expect(await read(userId)).toBeNull();
    });
  });

  it.each([
    ["exchanged", async (userId: string) => (await connect(userId)).grantId],
    [
      "only allowed",
      async (userId: string) => {
        const found = await findConnectedAppCode(await allowFor(userId));
        return found!.grant.id;
      },
    ],
  ])("gives nothing when a newer connection exists: %s", async (_case, connectNewer) => {
    await inRollback(async (tx) => {
      const userId = await seedUser(tx, "reuse_newer", "candidate");
      const endedId = await connectEndedByReuse(userId);
      await changeGrant(tx, endedId, { createdAt: ago(2 * DAY_MS) });
      const newerId = await connectNewer(userId);
      await changeGrant(tx, newerId, { createdAt: ago(DAY_MS) });

      expect(await read(userId)).toBeNull();
    });
  });

  it("gives the time when an older connection is still open", async () => {
    await inRollback(async (tx) => {
      const userId = await seedUser(tx, "reuse_older", "candidate");
      const older = await connect(userId);
      await changeGrant(tx, older.grantId, { createdAt: ago(2 * DAY_MS) });
      const endedId = await connectEndedByReuse(userId);
      await changeGrant(tx, endedId, { createdAt: ago(DAY_MS) });

      const grant = await grantWithId(tx, endedId);
      expect(await read(userId)).toEqual(grant.endedAt);
    });
  });

  it("gives nothing when the person disconnected the older connection afterwards", async () => {
    await inRollback(async (tx) => {
      const userId = await seedUser(tx, "reuse_later", "candidate");
      const older = await connect(userId);
      await changeGrant(tx, older.grantId, { createdAt: ago(2 * DAY_MS) });
      const endedId = await connectEndedByReuse(userId);
      await changeGrant(tx, endedId, { createdAt: ago(DAY_MS), endedAt: ago(MINUTE_MS) });

      await disconnectConnectedApp(userId, CLIENT.clientId);

      expect(await read(userId)).toBeNull();
    });
  });

  it("gives nothing after 30 days", async () => {
    await inRollback(async (tx) => {
      const userId = await seedUser(tx, "reuse_age", "candidate");
      const grantId = await connectEndedByReuse(userId);

      await changeGrant(tx, grantId, { endedAt: ago(30 * DAY_MS) });
      expect(await read(userId)).toBeNull();

      const endedAt = ago(30 * DAY_MS - MINUTE_MS);
      await changeGrant(tx, grantId, { endedAt });
      expect(await read(userId)).toEqual(endedAt);
    });
  });

  it("gives nothing for another account and for another app", async () => {
    await inRollback(async (tx) => {
      const userId = await seedUser(tx, "reuse_mine", "candidate");
      const otherId = await seedUser(tx, "reuse_theirs", "candidate");
      await connectEndedByReuse(userId);

      expect(await read(userId)).not.toBeNull();
      expect(await read(otherId)).toBeNull();
      const otherClientId = `https://other.example/${randomUUID()}`;
      expect(await readConnectionEndedByReuse(userId, otherClientId)).toBeNull();
    });
  });
});

const VIEW: Scopes = ["competitions_view"];

const appsOf = (tx: Database, ...userIds: string[]) => listAppsReadingCompetitions(userIds, tx);

describe.skipIf(skipWithoutDatabase)("the apps that can read competitions", () => {
  it("lists a live connection that may see competitions", async () => {
    await inRollback(async (tx) => {
      const userId = await seedUser(tx, "view_live", "recruiter");
      await connect(userId, ["competitions_view", "repost_details"]);

      expect(await appsOf(tx, userId)).toEqual(new Map([[userId, [CLIENT.name]]]));
    });
  });

  it("does not list a connection that may read reposts only", async () => {
    await inRollback(async (tx) => {
      const userId = await seedUser(tx, "view_reposts", "candidate");
      await connect(userId, ["repost_details"]);

      expect(await appsOf(tx, userId)).toEqual(new Map());
    });
  });

  it("does not list a connection whose code was never exchanged", async () => {
    await inRollback(async (tx) => {
      const userId = await seedUser(tx, "view_code", "candidate");
      await allowFor(userId, VIEW);

      expect(await appsOf(tx, userId)).toEqual(new Map());
    });
  });

  it.each([
    [
      "it was disconnected",
      async (_tx: Database, userId: string) => disconnectConnectedApp(userId, CLIENT.clientId),
    ],
    [
      "30 unused days",
      async (tx: Database, userId: string) => {
        const [grant] = await grantsOf(tx, userId);
        await changeGrant(tx, grant!.id, { createdAt: ago(30 * DAY_MS) });
      },
    ],
    [
      "a suspension",
      async (tx: Database, userId: string) => changeUser(tx, userId, { suspendedAt: new Date() }),
    ],
    [
      "a deactivation",
      async (tx: Database, userId: string) => changeUser(tx, userId, { status: "deactivated" }),
    ],
    [
      "a password change",
      async (tx: Database, userId: string) =>
        changeUser(tx, userId, { sessionsInvalidBefore: new Date() }),
    ],
  ])("does not list a connection after %s", async (_case, endAccess) => {
    await inRollback(async (tx) => {
      const userId = await seedUser(tx, "view_ended", "candidate");
      await connect(userId, VIEW);
      expect(await appsOf(tx, userId)).toHaveProperty("size", 1);

      await endAccess(tx, userId);

      expect(await appsOf(tx, userId)).toEqual(new Map());
    });
  });

  it("answers for each person of one call", async () => {
    await inRollback(async (tx) => {
      const viewerId = await seedUser(tx, "view_one", "recruiter");
      const readerId = await seedUser(tx, "view_two", "candidate");
      const absentId = await seedUser(tx, "view_three", "candidate");
      await connect(viewerId, VIEW);
      await connect(readerId, ["repost_details"]);

      const apps = await appsOf(tx, viewerId, readerId, absentId);

      expect(apps).toEqual(new Map([[viewerId, [CLIENT.name]]]));
    });
  });

  it("gives one name for two live connections of one app", async () => {
    await inRollback(async (tx) => {
      const userId = await seedUser(tx, "view_twice", "candidate");
      await connect(userId, VIEW);
      await connect(userId, VIEW);

      expect(await appsOf(tx, userId)).toEqual(new Map([[userId, [CLIENT.name]]]));
    });
  });

  it("makes no query for an empty list of people", async () => {
    const noDatabase = {} as Database;

    expect(await listAppsReadingCompetitions([], noDatabase)).toEqual(new Map());
  });
});
