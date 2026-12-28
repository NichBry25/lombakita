// @vitest-environment node
//
// What the purge deletes, one row on each side of each limit. The permission comes from
// allowConnectedApp and every token from the token endpoint, and the times are then moved into the
// past. A call is inserted directly, because nothing writes one yet. Every test runs in a
// transaction that is rolled back.

import { createHash } from "node:crypto";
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

vi.mock("@/server/db/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/db/client")>();
  return { ...actual, getDb: () => routeState.transaction ?? actual.getDb() };
});

vi.mock("@/server/redis/rate-limit", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/redis/rate-limit")>()),
  checkFixedWindowLimit: async () => ({ allowed: true, retryAfterSeconds: 0 }),
}));

import { POST as tokenPOST } from "@/app/oauth/token/route";
import { hashVerificationToken } from "@/server/auth/password";
import { CONNECTED_APP_CLIENTS } from "@/server/connected-apps/connected-app-clients";
import { allowConnectedApp } from "@/server/connected-apps/connected-app-grant-service";
import { purgeExpiredConnectedAppRecords } from "@/server/connected-apps/connected-app-purge";
import {
  bindRouteState,
  closeFixtureDatabase,
  inRollback,
  seedUser,
} from "@/server/testing/open-competition-fixtures";

bindRouteState(routeState);
afterAll(closeFixtureDatabase);

const CLIENT = CONNECTED_APP_CLIENTS[0]!;
const VERIFIER = "v".repeat(43);
const DAY_MS = 24 * 60 * 60 * 1000;
const NOW = new Date();

const before = (milliseconds: number): Date => new Date(NOW.getTime() - milliseconds);
const justPast = (days: number): Date => before(days * DAY_MS + 1000);
const justShortOf = (days: number): Date => before(days * DAY_MS - 1000);

type Connected = { grantId: string; code: string; access: string; refresh: string };

const connect = async (tx: Database): Promise<Connected> => {
  const userId = await seedUser(tx, "purge", "candidate");
  const allowed = await allowConnectedApp({
    userId,
    client: CLIENT,
    redirectUri: CLIENT.redirectUri,
    scopes: ["repost_details"],
    codeChallenge: createHash("sha256").update(VERIFIER).digest("base64url"),
    sessionSignedInAt: new Date(),
  });
  if (allowed.status !== "allowed") throw new Error("The account was not allowed");
  const request = new Request("http://localhost/oauth/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      client_id: CLIENT.clientId,
      code: allowed.code,
      redirect_uri: CLIENT.redirectUri,
      code_verifier: VERIFIER,
    }).toString(),
  });
  const response = await tokenPOST(request);
  const body = (await response.json()) as { access_token: string; refresh_token: string };
  const [grant] = await tx
    .select({ id: schema.connectedAppGrants.id })
    .from(schema.connectedAppGrants)
    .where(eq(schema.connectedAppGrants.userId, userId));
  return {
    grantId: grant!.id,
    code: allowed.code,
    access: body.access_token,
    refresh: body.refresh_token,
  };
};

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

const isGrantKept = async (tx: Database, grantId: string): Promise<boolean> => {
  const count = await tx.$count(
    schema.connectedAppGrants,
    eq(schema.connectedAppGrants.id, grantId),
  );
  return count === 1;
};

const isTokenKept = async (tx: Database, token: string): Promise<boolean> => {
  const count = await tx.$count(
    schema.connectedAppTokens,
    eq(schema.connectedAppTokens.tokenHash, hashVerificationToken(token)),
  );
  return count === 1;
};

const setTokenExpiry = async (tx: Database, token: string, expiresAt: Date): Promise<void> => {
  await tx
    .update(schema.connectedAppTokens)
    .set({ expiresAt })
    .where(eq(schema.connectedAppTokens.tokenHash, hashVerificationToken(token)));
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe.skipIf(skipWithoutDatabase)("the purge of connected app records", () => {
  it("deletes a call older than 90 days and keeps a younger one", async () => {
    await inRollback(async (tx) => {
      const { grantId } = await connect(tx);
      await tx.insert(schema.connectedAppCalls).values([
        { grantId, tool: "old_call", outcome: "answered", createdAt: justPast(90) },
        { grantId, tool: "young_call", outcome: "answered", createdAt: justShortOf(90) },
      ]);

      await purgeExpiredConnectedAppRecords(tx, NOW);

      const calls = await tx
        .select({ tool: schema.connectedAppCalls.tool })
        .from(schema.connectedAppCalls)
        .where(eq(schema.connectedAppCalls.grantId, grantId));
      expect(calls).toEqual([{ tool: "young_call" }]);
    });
  });

  it.each([
    {
      kind: "ended more than 90 days ago",
      values: { endedAt: justPast(90), endedReason: "disconnected" as const },
      isKept: false,
    },
    {
      kind: "ended less than 90 days ago",
      values: { endedAt: justShortOf(90), endedReason: "disconnected" as const },
      isKept: true,
    },
    {
      kind: "last used more than 120 days ago",
      values: { createdAt: before(200 * DAY_MS), lastUsedAt: justPast(120) },
      isKept: false,
    },
    {
      kind: "last used less than 120 days ago",
      values: { createdAt: before(200 * DAY_MS), lastUsedAt: justShortOf(120) },
      isKept: true,
    },
    {
      kind: "never used and made more than 120 days ago",
      values: { createdAt: justPast(120) },
      isKept: false,
    },
    {
      kind: "never used and made less than 120 days ago",
      values: { createdAt: justShortOf(120) },
      isKept: true,
    },
  ])("treats a grant $kind as its keeping time says", async ({ values, isKept }) => {
    await inRollback(async (tx) => {
      const { grantId } = await connect(tx);
      await changeGrant(tx, grantId, values);

      await purgeExpiredConnectedAppRecords(tx, NOW);

      expect(await isGrantKept(tx, grantId)).toBe(isKept);
    });
  });

  it("deletes codes and tokens past their own expiry and keeps the others", async () => {
    await inRollback(async (tx) => {
      const expired = await connect(tx);
      const current = await connect(tx);
      await tx
        .update(schema.connectedAppCodes)
        .set({ expiresAt: before(1000) })
        .where(eq(schema.connectedAppCodes.grantId, expired.grantId));
      await tx
        .update(schema.connectedAppCodes)
        .set({ expiresAt: new Date(NOW.getTime() + 1000) })
        .where(eq(schema.connectedAppCodes.grantId, current.grantId));
      await setTokenExpiry(tx, expired.access, before(1000));
      await setTokenExpiry(tx, expired.refresh, before(1000));
      await setTokenExpiry(tx, current.access, new Date(NOW.getTime() + 1000));

      await purgeExpiredConnectedAppRecords(tx, NOW);

      const codeCountOf = (grantId: string) =>
        tx.$count(schema.connectedAppCodes, eq(schema.connectedAppCodes.grantId, grantId));
      expect(await codeCountOf(expired.grantId)).toBe(0);
      expect(await codeCountOf(current.grantId)).toBe(1);
      expect(await isTokenKept(tx, expired.access)).toBe(false);
      expect(await isTokenKept(tx, expired.refresh)).toBe(false);
      expect(await isTokenKept(tx, current.access)).toBe(true);
    });
  });

  it("keeps a used refresh token until it expires", async () => {
    await inRollback(async (tx) => {
      const connected = await connect(tx);
      await tx
        .update(schema.connectedAppTokens)
        .set({ consumedAt: before(10 * DAY_MS) })
        .where(eq(schema.connectedAppTokens.tokenHash, hashVerificationToken(connected.refresh)));

      await purgeExpiredConnectedAppRecords(tx, NOW);

      expect(await isTokenKept(tx, connected.refresh)).toBe(true);
    });
  });
});
