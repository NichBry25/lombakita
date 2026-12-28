// @vitest-environment node

// Linking a Google account to an existing user, through the exported authOptions adapter against
// real rows in a rolled-back transaction.

import { randomUUID } from "node:crypto";
import { eq, TransactionRollbackError } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, describe, expect, it, vi } from "vitest";
import * as schema from "@/server/db/schema";
import type { Database } from "@/server/db/client";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";

const state = vi.hoisted(() => ({ db: null as Database | null }));

vi.mock("@/server/db/client", () => ({
  getDb: () => {
    if (!state.db) throw new Error("No test transaction staged");
    return state.db;
  },
}));

vi.mock("@/config/env.server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/config/env.server")>();
  return {
    ...actual,
    assertRuntimeEnv: vi.fn(),
    serverEnv: { ...actual.serverEnv, databaseUrl: "postgresql://staged-by-the-test" },
  };
});

const client = TEST_DATABASE_URL ? postgres(TEST_DATABASE_URL, { max: 1 }) : null;
const db = client ? drizzle(client, { schema }) : null;
afterAll(async () => {
  await client?.end();
});

const inRollback = async (test: (tx: Database) => Promise<void>): Promise<void> => {
  if (!db) throw new Error("No test database");
  try {
    await db.transaction(async (tx) => {
      state.db = tx as unknown as Database;
      try {
        await test(state.db);
      } finally {
        state.db = null;
      }
      tx.rollback();
    });
  } catch (error) {
    if (!(error instanceof TransactionRollbackError)) throw error;
  }
};

describe.skipIf(skipWithoutDatabase)("linking Google to an existing account", () => {
  it("stores the identity of the link and none of the tokens Google handed over", async () =>
    inRollback(async (tx) => {
      const suffix = randomUUID();
      const [user] = await tx
        .insert(schema.users)
        .values({
          email: `sari.${suffix}@example.test`,
          username: `sari-${suffix}`,
          role: "candidate",
          candidateVerifiedAt: new Date(),
        })
        .returning({ id: schema.users.id });
      if (!user) throw new Error("Account fixture was not inserted");
      const providerAccountId = `google-sub-${suffix}`;
      const { authOptions } = await import("@/server/auth/auth.config");

      await authOptions.adapter?.linkAccount?.({
        type: "oauth",
        provider: "google",
        providerAccountId,
        userId: user.id,
        access_token: "access-token-from-google",
        refresh_token: "refresh-token-from-google",
        id_token: "id-token-from-google",
        expires_at: 1_900_000_000,
        token_type: "bearer",
        scope: "openid email profile",
        session_state: "session-state-from-google",
      });

      const rows = await tx
        .select()
        .from(schema.accounts)
        .where(eq(schema.accounts.userId, user.id));
      expect(rows).toEqual([
        {
          userId: user.id,
          type: "oauth",
          provider: "google",
          providerAccountId,
          access_token: null,
          refresh_token: null,
          id_token: null,
          expires_at: null,
          token_type: null,
          scope: null,
          session_state: null,
        },
      ]);
    }));
});
