import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/connected-apps/connected-app-purge");

import { and, isNull, lt, or } from "drizzle-orm";
import { CONNECTED_APP_UNUSED_LAPSE_MS } from "@/server/connected-apps/connected-app-live-check";
import type { Database } from "@/server/db/client";
import {
  connectedAppCalls,
  connectedAppCodes,
  connectedAppGrants,
  connectedAppTokens,
} from "@/server/db/schema";

const CONNECTED_APP_RETENTION_MS = 90 * 24 * 60 * 60 * 1000;

/**
 * Deletes what is past its keeping time: calls and ended or lapsed grants after 90 days, codes and
 * tokens after their own expiry. A used refresh token stays until then, because a second use of it
 * is recognised by its row.
 */
export const purgeExpiredConnectedAppRecords = async (db: Database, now: Date) => {
  const keptSince = new Date(now.getTime() - CONNECTED_APP_RETENTION_MS);
  // A grant lapses after a time without use, and is kept from the day it lapsed.
  const lastUseKeptSince = new Date(keptSince.getTime() - CONNECTED_APP_UNUSED_LAPSE_MS);

  const calls = await db
    .delete(connectedAppCalls)
    .where(lt(connectedAppCalls.createdAt, keptSince))
    .returning({ id: connectedAppCalls.id });
  const grants = await db
    .delete(connectedAppGrants)
    .where(
      or(
        lt(connectedAppGrants.endedAt, keptSince),
        lt(connectedAppGrants.lastUsedAt, lastUseKeptSince),
        and(
          isNull(connectedAppGrants.lastUsedAt),
          lt(connectedAppGrants.createdAt, lastUseKeptSince),
        ),
      ),
    )
    .returning({ id: connectedAppGrants.id });
  const codes = await db
    .delete(connectedAppCodes)
    .where(lt(connectedAppCodes.expiresAt, now))
    .returning({ id: connectedAppCodes.id });
  const tokens = await db
    .delete(connectedAppTokens)
    .where(lt(connectedAppTokens.expiresAt, now))
    .returning({ id: connectedAppTokens.id });

  return {
    callsDeleted: calls.length,
    grantsDeleted: grants.length,
    codesDeleted: codes.length,
    tokensDeleted: tokens.length,
  };
};
