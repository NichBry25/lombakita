// @vitest-environment node
//
// The constraints and cascades of the connected app tables, run against a real Postgres. Every test
// runs inside a transaction that is rolled back.

import { afterAll, describe, expect, it } from "vitest";
import { drizzle, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import { TransactionRollbackError, eq, sql } from "drizzle-orm";
import postgres from "postgres";
import {
  connectedAppCalls,
  connectedAppCodes,
  connectedAppGrants,
  connectedAppTokens,
  users,
} from "@/server/db/schema";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";

const client = TEST_DATABASE_URL ? postgres(TEST_DATABASE_URL, { max: 1 }) : null;
const db = client ? drizzle(client) : null;

afterAll(async () => {
  await client?.end();
});

type Tx = Parameters<Parameters<PostgresJsDatabase["transaction"]>[0]>[0];

const inRollback = async (body: (tx: Tx) => Promise<void>): Promise<void> => {
  if (!db) throw new Error("no database");
  try {
    await db.transaction(async (tx) => {
      await body(tx);
      tx.rollback();
    });
  } catch (error) {
    if (!(error instanceof TransactionRollbackError)) throw error;
  }
};

const expectRejection = async (
  tx: Tx,
  body: (tx: Tx) => Promise<unknown>,
): Promise<{ code: string; constraint: string }> => {
  try {
    await tx.transaction(async (nested) => {
      await body(nested);
    });
  } catch (error) {
    let current: unknown = error;
    for (let depth = 0; current && depth < 5; depth += 1) {
      const e = current as {
        code?: string;
        constraint_name?: string;
        constraint?: string;
        cause?: unknown;
      };
      if (typeof e.code === "string") {
        return { code: e.code, constraint: e.constraint_name ?? e.constraint ?? "" };
      }
      current = e.cause;
    }
    throw error;
  }
  throw new Error("expected the database to refuse this row, but it was accepted");
};

let seq = 0;
const uniqueSuffix = (): string => `${Date.now()}_${seq++}`;

const inOneHour = (): Date => new Date(Date.now() + 3_600_000);

const seedUser = async (tx: Tx): Promise<string> => {
  const suffix = uniqueSuffix();
  const [user] = await tx
    .insert(users)
    .values({
      email: `apps_${suffix}@example.test`,
      username: `apps_${suffix}`,
      candidateVerifiedAt: new Date(),
    })
    .returning({ id: users.id });
  return user!.id;
};

const grantValues = (userId: string): typeof connectedAppGrants.$inferInsert => ({
  userId,
  clientId: "https://app.example.test/client",
  scopes: ["repost_details"],
  sessionSignedInAt: new Date(),
});

const seedGrant = async (tx: Tx, userId: string): Promise<string> => {
  const [grant] = await tx
    .insert(connectedAppGrants)
    .values(grantValues(userId))
    .returning({ id: connectedAppGrants.id });
  return grant!.id;
};

const codeValues = (grantId: string, codeHash: string): typeof connectedAppCodes.$inferInsert => ({
  grantId,
  codeHash,
  codeChallenge: "challenge",
  redirectUri: "https://app.example.test/callback",
  expiresAt: inOneHour(),
});

const tokenValues = (
  grantId: string,
  kind: "access" | "refresh",
  tokenHash: string,
): typeof connectedAppTokens.$inferInsert => ({
  grantId,
  kind,
  tokenHash,
  expiresAt: inOneHour(),
});

/** A grant with one code, one token and one call. */
const seedGrantWithChildren = async (tx: Tx, userId: string): Promise<string> => {
  const grantId = await seedGrant(tx, userId);

  await tx.insert(connectedAppCodes).values(codeValues(grantId, `code_${grantId}`));
  await tx.insert(connectedAppTokens).values(tokenValues(grantId, "access", `token_${grantId}`));
  await tx.insert(connectedAppCalls).values({ grantId, tool: "test_tool", outcome: "answered" });

  return grantId;
};

/** How many rows a grant still has in the grant table and in each of its child tables. */
const rowsOfGrant = async (tx: Tx, grantId: string) => ({
  grants: await tx.$count(connectedAppGrants, eq(connectedAppGrants.id, grantId)),
  codes: await tx.$count(connectedAppCodes, eq(connectedAppCodes.grantId, grantId)),
  tokens: await tx.$count(connectedAppTokens, eq(connectedAppTokens.grantId, grantId)),
  calls: await tx.$count(connectedAppCalls, eq(connectedAppCalls.grantId, grantId)),
});

const NOTHING_LEFT = { grants: 0, codes: 0, tokens: 0, calls: 0 };
const ALL_LEFT = { grants: 1, codes: 1, tokens: 1, calls: 1 };

describe.skipIf(skipWithoutDatabase)("connected app tables (real database)", () => {
  it("a grant needs at least one scope", async () => {
    await inRollback(async (tx) => {
      const userId = await seedUser(tx);

      const refused = { code: "23514", constraint: "connected_app_grants_scopes_chk" };

      const noScope = await expectRejection(tx, (nested) =>
        nested.insert(connectedAppGrants).values({ ...grantValues(userId), scopes: [] }),
      );
      const onlyNull = await expectRejection(tx, (nested) =>
        nested
          .insert(connectedAppGrants)
          .values({ ...grantValues(userId), scopes: sql`ARRAY[NULL]::connected_app_scope[]` }),
      );

      expect(noScope).toEqual(refused);
      expect(onlyNull).toEqual(refused);
    });
  });

  it("an ended grant has a reason and a live one has none", async () => {
    await inRollback(async (tx) => {
      const userId = await seedUser(tx);
      const refused = { code: "23514", constraint: "connected_app_grants_ended_chk" };

      const endedWithoutReason = await expectRejection(tx, (nested) =>
        nested.insert(connectedAppGrants).values({ ...grantValues(userId), endedAt: new Date() }),
      );
      const reasonWithoutEnd = await expectRejection(tx, (nested) =>
        nested
          .insert(connectedAppGrants)
          .values({ ...grantValues(userId), endedReason: "disconnected" }),
      );
      expect(endedWithoutReason).toEqual(refused);
      expect(reasonWithoutEnd).toEqual(refused);

      const ended = await tx
        .insert(connectedAppGrants)
        .values({ ...grantValues(userId), endedAt: new Date(), endedReason: "disconnected" })
        .returning({ id: connectedAppGrants.id });
      expect(ended).toHaveLength(1);
    });
  });

  it("two codes never share a hash", async () => {
    await inRollback(async (tx) => {
      const grantId = await seedGrant(tx, await seedUser(tx));
      const otherPersonGrantId = await seedGrant(tx, await seedUser(tx));
      const codeHash = `code_${grantId}`;
      await tx.insert(connectedAppCodes).values(codeValues(grantId, codeHash));

      const rejection = await expectRejection(tx, (nested) =>
        nested.insert(connectedAppCodes).values(codeValues(otherPersonGrantId, codeHash)),
      );

      expect(rejection).toEqual({
        code: "23505",
        constraint: "connected_app_codes_code_hash_unique_idx",
      });
    });
  });

  it("two tokens never share a hash", async () => {
    await inRollback(async (tx) => {
      const grantId = await seedGrant(tx, await seedUser(tx));
      const otherPersonGrantId = await seedGrant(tx, await seedUser(tx));
      const tokenHash = `token_${grantId}`;
      await tx.insert(connectedAppTokens).values(tokenValues(grantId, "access", tokenHash));

      const rejection = await expectRejection(tx, (nested) =>
        nested
          .insert(connectedAppTokens)
          .values(tokenValues(otherPersonGrantId, "refresh", tokenHash)),
      );

      expect(rejection).toEqual({
        code: "23505",
        constraint: "connected_app_tokens_token_hash_unique_idx",
      });
    });
  });

  it("an access token is never marked used, given leeway or superseded", async () => {
    await inRollback(async (tx) => {
      const grantId = await seedGrant(tx, await seedUser(tx));
      // A leeway with no first use breaks two token checks, and Postgres names the one that sorts
      // first, the leeway check.
      const marks = [
        { mark: { consumedAt: new Date() }, refusedBy: "connected_app_tokens_refresh_only_chk" },
        { mark: { leewayUsedAt: new Date() }, refusedBy: "connected_app_tokens_leeway_chk" },
        { mark: { supersededAt: new Date() }, refusedBy: "connected_app_tokens_refresh_only_chk" },
      ];

      for (const [index, { mark, refusedBy }] of marks.entries()) {
        const rejection = await expectRejection(tx, (nested) =>
          nested
            .insert(connectedAppTokens)
            .values({ ...tokenValues(grantId, "access", `access_${grantId}_${index}`), ...mark }),
        );

        expect(rejection, Object.keys(mark).join()).toEqual({
          code: "23514",
          constraint: refusedBy,
        });
      }

      const marked = await tx
        .insert(connectedAppTokens)
        .values([
          { ...tokenValues(grantId, "refresh", `used_${grantId}`), consumedAt: new Date() },
          {
            ...tokenValues(grantId, "refresh", `leeway_${grantId}`),
            consumedAt: new Date(),
            leewayUsedAt: new Date(),
          },
          { ...tokenValues(grantId, "refresh", `old_${grantId}`), supersededAt: new Date() },
        ])
        .returning({ id: connectedAppTokens.id });
      expect(marked).toHaveLength(3);
    });
  });

  it("a refresh token has no leeway before its first use", async () => {
    await inRollback(async (tx) => {
      const grantId = await seedGrant(tx, await seedUser(tx));

      const rejection = await expectRejection(tx, (nested) =>
        nested.insert(connectedAppTokens).values({
          ...tokenValues(grantId, "refresh", `refresh_${grantId}`),
          leewayUsedAt: new Date(),
        }),
      );

      expect(rejection).toEqual({ code: "23514", constraint: "connected_app_tokens_leeway_chk" });
    });
  });

  it("a refresh token is never both used and superseded", async () => {
    await inRollback(async (tx) => {
      const grantId = await seedGrant(tx, await seedUser(tx));

      const rejection = await expectRejection(tx, (nested) =>
        nested.insert(connectedAppTokens).values({
          ...tokenValues(grantId, "refresh", `refresh_${grantId}`),
          consumedAt: new Date(),
          supersededAt: new Date(),
        }),
      );

      expect(rejection).toEqual({
        code: "23514",
        constraint: "connected_app_tokens_used_or_superseded_chk",
      });
    });
  });

  it("a token keeps the id of the token it was made from after that one is deleted", async () => {
    await inRollback(async (tx) => {
      const grantId = await seedGrant(tx, await seedUser(tx));
      const [first] = await tx
        .insert(connectedAppTokens)
        .values(tokenValues(grantId, "refresh", `first_${grantId}`))
        .returning({ id: connectedAppTokens.id });
      const [second] = await tx
        .insert(connectedAppTokens)
        .values({
          ...tokenValues(grantId, "refresh", `second_${grantId}`),
          rotatedFromId: first!.id,
        })
        .returning({ id: connectedAppTokens.id });

      await tx.delete(connectedAppTokens).where(eq(connectedAppTokens.id, first!.id));

      const [kept] = await tx
        .select({ rotatedFromId: connectedAppTokens.rotatedFromId })
        .from(connectedAppTokens)
        .where(eq(connectedAppTokens.id, second!.id));
      expect(kept).toEqual({ rotatedFromId: first!.id });
    });
  });

  it("deleting a grant deletes its codes, tokens and calls, and leaves another grant whole", async () => {
    await inRollback(async (tx) => {
      const userId = await seedUser(tx);
      const deleted = await seedGrantWithChildren(tx, userId);
      const kept = await seedGrantWithChildren(tx, userId);

      await tx.delete(connectedAppGrants).where(eq(connectedAppGrants.id, deleted));

      expect(await rowsOfGrant(tx, deleted)).toEqual(NOTHING_LEFT);
      expect(await rowsOfGrant(tx, kept)).toEqual(ALL_LEFT);
    });
  });

  it("deleting a person deletes the person's grants with all they hold, and leaves another person's", async () => {
    await inRollback(async (tx) => {
      const deletedUser = await seedUser(tx);
      const keptUser = await seedUser(tx);
      const deleted = await seedGrantWithChildren(tx, deletedUser);
      const kept = await seedGrantWithChildren(tx, keptUser);

      await tx.delete(users).where(eq(users.id, deletedUser));

      expect(await rowsOfGrant(tx, deleted)).toEqual(NOTHING_LEFT);
      expect(await rowsOfGrant(tx, kept)).toEqual(ALL_LEFT);
    });
  });
});
