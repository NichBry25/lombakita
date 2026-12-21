// @vitest-environment node

import type { Session } from "next-auth";
import { NextRequest } from "next/server";
import { eq, TransactionRollbackError } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, describe, expect, it, vi } from "vitest";
import * as schema from "@/server/db/schema";
import type { Database } from "@/server/db/client";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";

const state = vi.hoisted(() => ({
  db: null as Database | null,
  token: {} as Record<string, unknown>,
}));
vi.mock("@/server/db/client", () => ({
  getDb: () => {
    if (!state.db) throw new Error("No test transaction staged");
    return state.db;
  },
}));
vi.mock("@auth/drizzle-adapter", () => ({ DrizzleAdapter: vi.fn(() => ({})) }));
// Disable adapter initialization only; the real session callback still reads the real rows.
vi.mock("@/config/env.server", () => ({ assertRuntimeEnv: vi.fn(), serverEnv: {} }));
vi.mock("next-auth", () => ({
  getServerSession: async (options: {
    callbacks: {
      jwt: (args: unknown) => Promise<Record<string, unknown>>;
      session: (args: unknown) => Promise<Session>;
    };
  }) => {
    const token = await options.callbacks.jwt({ token: { ...state.token } });
    return options.callbacks.session({ session: { user: {}, expires: "2099-01-01" }, token });
  },
}));
vi.mock("@/server/redis/rate-limit", () => ({
  clearFailedAttempts: vi.fn(),
  isFailedAttemptLimited: vi.fn(),
  recordFailedAttempt: vi.fn(),
  checkFixedWindowLimitFailClosed: async () => ({ decision: "allowed" }),
}));
// This file builds no repost and holds no storage, so the poster read and the signer are doubled.
// The chain from the row through the session callback to the poster route's viewer rule is real.
vi.mock("@/server/competitions/competition-poster-view", () => ({
  findPublicPoster: async () => ({
    r2Key: "poster-test-key",
    position: 0,
    channel: "staff_repost",
  }),
  signPosterViewAddress: async () => "https://r2.test/signed-poster",
}));

import { getCurrentSession, requireAuthenticatedSession, requireSessionRole } from "./session";
import { fullRepostViewerOf } from "@/server/reposts/repost-viewer";
import { withMfaRouteAuth } from "./mfa/mfa-route-guard";
import { GET } from "@/app/api/v1/competitions/[competitionId]/route";
import { GET as getPoster } from "@/app/api/v1/competitions/[competitionId]/poster/[imageId]/route";

const client = TEST_DATABASE_URL ? postgres(TEST_DATABASE_URL, { max: 1 }) : null;
const db = client ? drizzle(client, { schema }) : null;
afterAll(async () => {
  await client?.end();
});
type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];
const inRollback = async (test: (tx: Tx) => Promise<void>): Promise<void> => {
  if (!db) throw new Error("No test database");
  try {
    await db.transaction(async (tx) => {
      state.db = tx as unknown as Database;
      try {
        await test(tx);
      } finally {
        state.db = null;
      }
      tx.rollback();
    });
  } catch (error) {
    if (!(error instanceof TransactionRollbackError)) throw error;
  }
};

describe.skipIf(skipWithoutDatabase)(
  "MFA default from persisted account to competition request",
  () => {
    const cases = ["platform_ops", "finance_ops"] as const;
    for (const role of cases) {
      it.each(["enrolment_required", "challenge_required"] as const)(
        `${role} with %s is refused before cross-institution competition data`,
        async (status) =>
          inRollback(async (tx) => {
            const suffix = crypto.randomUUID();
            const [account] = await tx
              .insert(schema.users)
              .values({
                email: `${suffix}@example.test`,
                username: `mfa-${suffix}`,
                role,
                candidateVerifiedAt: new Date(),
              })
              .returning({ id: schema.users.id });
            if (!account) throw new Error("Account fixture was not inserted");
            if (status === "challenge_required")
              await tx.insert(schema.mfaFactors).values({
                userId: account.id,
                encryptedSecret: "unused-test-ciphertext",
                secretIv: "unused-test-iv",
                secretAuthTag: "unused-test-tag",
                verifiedAt: new Date(),
              });
            state.token = { sub: account.id, role, verifiedRoles: [] };
            await expect(requireAuthenticatedSession()).rejects.toMatchObject({
              status: 403,
              code: `mfa_${status}`,
            });
            await expect(requireSessionRole(["candidate"])).rejects.toMatchObject({
              status: 403,
              code: "forbidden",
            });
            const handler = vi.fn(() => new Response(null, { status: 204 }));
            const request = new NextRequest("http://localhost/api/v1/competitions/missing");
            expect((await withMfaRouteAuth(handler)(request)).status).toBe(204);
            expect(handler).toHaveBeenCalledOnce();
            const response = await GET(request, {
              params: Promise.resolve({ competitionId: "missing" }),
            });
            expect(response.status).toBe(403);
            await expect(response.json()).resolves.toMatchObject({
              error: { code: `mfa_${status}` },
            });
          }),
      );
    }
  },
);

describe.skipIf(skipWithoutDatabase)("the Instagram worker account", () => {
  const WORKER = "8d3f6a2e-5b1c-4e7a-9f20-6c4b1a7e9d35";

  it("gets no session through the real session callback, while another platform_ops account without MFA does", async () =>
    inRollback(async (tx) => {
      state.token = { sub: WORKER, role: "platform_ops", verifiedRoles: ["candidate"] };
      expect((await getCurrentSession())?.user).toBeUndefined();
      await expect(requireSessionRole(["platform_ops"])).rejects.toMatchObject({
        status: 401,
        code: "unauthenticated",
      });

      const suffix = crypto.randomUUID();
      const [account] = await tx
        .insert(schema.users)
        .values({
          email: `${suffix}@example.test`,
          username: `ops-${suffix}`,
          role: "platform_ops",
          candidateVerifiedAt: new Date(),
        })
        .returning({ id: schema.users.id });
      if (!account) throw new Error("Account fixture was not inserted");
      state.token = { sub: account.id, role: "platform_ops", verifiedRoles: ["candidate"] };

      expect((await getCurrentSession())?.user?.id).toBe(account.id);
      await expect(requireSessionRole(["platform_ops"])).rejects.toMatchObject({
        status: 403,
        code: "mfa_enrolment_required",
      });
    }));
});

describe.skipIf(skipWithoutDatabase)("the full repost viewer from a persisted account", () => {
  it("is the active account, and no one for its deactivated row or for a token whose row is gone", async () =>
    inRollback(async (tx) => {
      const suffix = crypto.randomUUID();
      const [account] = await tx
        .insert(schema.users)
        .values({
          email: `${suffix}@example.test`,
          username: `viewer-${suffix}`,
          role: "candidate",
          candidateVerifiedAt: new Date(),
        })
        .returning({ id: schema.users.id });
      if (!account) throw new Error("Account fixture was not inserted");

      state.token = { sub: account.id, role: "candidate", verifiedRoles: ["candidate"] };
      const activeViewer = fullRepostViewerOf(await getCurrentSession());
      expect(activeViewer?.id).toBe(account.id);

      await tx
        .update(schema.users)
        .set({ status: "deactivated" })
        .where(eq(schema.users.id, account.id));
      expect(fullRepostViewerOf(await getCurrentSession())).toBeNull();

      state.token = { sub: crypto.randomUUID(), role: "candidate", verifiedRoles: ["candidate"] };
      expect(fullRepostViewerOf(await getCurrentSession())).toBeNull();
    }));

  it("answers the poster route with 302 for the active row and 404 for its deactivated row", async () =>
    inRollback(async (tx) => {
      const suffix = crypto.randomUUID();
      const [account] = await tx
        .insert(schema.users)
        .values({
          email: `${suffix}@example.test`,
          username: `poster-viewer-${suffix}`,
          role: "candidate",
          candidateVerifiedAt: new Date(),
        })
        .returning({ id: schema.users.id });
      if (!account) throw new Error("Account fixture was not inserted");
      state.token = { sub: account.id, role: "candidate", verifiedRoles: ["candidate"] };
      const posterOf = () =>
        getPoster(
          new Request("http://localhost/api/v1/competitions/competition-1/poster/image-1"),
          {
            params: Promise.resolve({ competitionId: "competition-1", imageId: "image-1" }),
          },
        );

      const activeAnswer = await posterOf();
      expect(activeAnswer.status).toBe(302);
      expect(activeAnswer.headers.get("Location")).toBe("https://r2.test/signed-poster");

      await tx
        .update(schema.users)
        .set({ status: "deactivated" })
        .where(eq(schema.users.id, account.id));
      const deactivatedAnswer = await posterOf();
      expect(deactivatedAnswer.status).toBe(404);
      expect(await deactivatedAnswer.text()).toBe("Poster tidak ditemukan.");
    }));
});
