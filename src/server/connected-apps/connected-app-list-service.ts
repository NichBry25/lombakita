import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/connected-apps/connected-app-list-service");

import { and, desc, eq, exists, isNull } from "drizzle-orm";
import type { ConnectedAppScope } from "@/server/connected-apps/connected-app-authorize-request";
import { CONNECTED_APP_CLIENTS } from "@/server/connected-apps/connected-app-clients";
import { lockAccount } from "@/server/connected-apps/connected-app-grant-service";
import { checkConnectedAppGrantLive } from "@/server/connected-apps/connected-app-live-check";
import { getDb } from "@/server/db/client";
import { connectedAppGrants, connectedAppTokens } from "@/server/db/schema";

export type ConnectedApp = {
  key: string;
  name: string;
  host: string;
  scopes: ConnectedAppScope[];
  connectedAt: Date;
  lastUsedAt: Date | null;
};

// A grant whose code was never exchanged holds no token, and the app has no access through it.
const readGrantsWithToken = (userId: string) => {
  const tokenOfGrant = getDb()
    .select({ id: connectedAppTokens.id })
    .from(connectedAppTokens)
    .where(eq(connectedAppTokens.grantId, connectedAppGrants.id));

  return getDb()
    .select()
    .from(connectedAppGrants)
    .where(
      and(
        eq(connectedAppGrants.userId, userId),
        isNull(connectedAppGrants.endedAt),
        exists(tokenOfGrant),
      ),
    );
};

type Grant = Awaited<ReturnType<typeof readGrantsWithToken>>[number];

const keepLiveGrants = async (grants: Grant[]): Promise<Grant[]> => {
  const verdicts = await Promise.all(grants.map(checkConnectedAppGrantLive));
  if (verdicts.includes("unavailable")) {
    throw new Error("The connected apps of an account could not be checked");
  }
  return grants.filter((_, index) => verdicts[index] === "live");
};

// The oldest connection and the newest use of the grants of one app.
const summarizeGrants = (grants: Grant[]) => {
  const connectedTimes = grants.map((grant) => grant.createdAt.getTime());
  const useTimes = grants.flatMap((grant) => grant.lastUsedAt?.getTime() ?? []);
  return {
    scopes: [...new Set(grants.flatMap((grant) => grant.scopes))],
    connectedAt: new Date(Math.min(...connectedTimes)),
    lastUsedAt: useTimes.length === 0 ? null : new Date(Math.max(...useTimes)),
  };
};

/** One entry for each app that can act for this account now. */
export const listConnectedApps = async (userId: string): Promise<ConnectedApp[]> => {
  const grants = await readGrantsWithToken(userId);
  const liveGrants = await keepLiveGrants(grants);

  return CONNECTED_APP_CLIENTS.flatMap((client) => {
    const ofClient = liveGrants.filter((grant) => grant.clientId === client.clientId);
    if (ofClient.length === 0) return [];
    const { key, name, host } = client;
    return [{ key, name, host, ...summarizeGrants(ofClient) }];
  });
};

// How long the pages say that we ended a connection.
const ENDED_BY_REUSE_NOTICE_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * When we ended the connection of this account for one app because an old code or token came back.
 * Null when the newest connection did not end so, when it ended 30 days ago or more, or when the
 * person disconnected the app afterwards.
 */
export const readConnectionEndedByReuse = async (
  userId: string,
  clientId: string,
): Promise<Date | null> => {
  const grants = await getDb()
    .select()
    .from(connectedAppGrants)
    .where(and(eq(connectedAppGrants.userId, userId), eq(connectedAppGrants.clientId, clientId)))
    .orderBy(desc(connectedAppGrants.createdAt));

  const [newest] = grants;
  if (!newest?.endedAt) return null;
  const { endedAt, endedReason } = newest;
  if (endedReason !== "token_reused" && endedReason !== "code_reused") return null;
  if (Date.now() - endedAt.getTime() >= ENDED_BY_REUSE_NOTICE_MS) return null;

  const isDisconnectedSince = grants.some(
    (grant) => grant.endedReason === "disconnected" && grant.endedAt! > endedAt,
  );
  return isDisconnectedSince ? null : endedAt;
};

/**
 * Ends every open grant of this account for one app. A grant that had ended keeps its own reason.
 */
export const disconnectConnectedApp = async (userId: string, clientId: string): Promise<void> => {
  await getDb().transaction(async (tx) => {
    const account = await lockAccount(tx, userId);
    if (!account) return;

    await tx
      .update(connectedAppGrants)
      .set({ endedAt: new Date(), endedReason: "disconnected" })
      .where(
        and(
          eq(connectedAppGrants.userId, userId),
          eq(connectedAppGrants.clientId, clientId),
          isNull(connectedAppGrants.endedAt),
        ),
      );
  });
};
