// @vitest-environment node

// Deleting a hosted draft through the real DELETE handler and the real service, against real rows.
// The posters are written through the hosted image routes. The account, the workspace, the draft and
// the contact are planted directly, because no route in this file writes them. Every test runs in a
// transaction that is rolled back.

import { randomUUID } from "node:crypto";
import { TransactionRollbackError, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/server/db/schema";
import type { Database } from "@/server/db/client";
import { assertSessionRole, type AuthenticatedSession } from "@/server/auth/access-core";
import type { AppRole } from "@/lib/access/roles";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";

const routeState = vi.hoisted(() => ({
  transaction: null as Database | null,
  actorUserId: null as string | null,
  storedObjects: new Map<string, { sizeBytes: number; contentType: string | null }>(),
  // Each stored key that was deleted, with how many rows still named it at that moment.
  deletions: [] as Array<{ key: string; rowsStillNamingIt: number }>,
  windowCounts: new Map<string, number>(),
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

vi.mock("@/server/storage/r2.client", async () => {
  const { eq: equals } = await import("drizzle-orm");
  const { competitionImages } = await import("@/server/db/schema");
  return {
    isR2Available: () => true,
    generatePresignedPutUrl: async (fileKey: string) => `https://r2.test/${fileKey}?signed=1`,
    generatePresignedGetUrl: async (fileKey: string) => `https://r2.test/get/${fileKey}?signed=1`,
    headObject: async (fileKey: string) => routeState.storedObjects.get(fileKey) ?? null,
    deleteObject: async (fileKey: string) => {
      const rows = await routeState
        .transaction!.select({ id: competitionImages.id })
        .from(competitionImages)
        .where(equals(competitionImages.r2Key, fileKey));
      routeState.deletions.push({ key: fileKey, rowsStillNamingIt: rows.length });
    },
  };
});

vi.mock("@/server/db/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/db/client")>();
  return { ...actual, getDb: () => routeState.transaction ?? actual.getDb() };
});

const stagedSession = () => {
  if (!routeState.actorUserId) throw new Error("a route ran with no session staged");
  return {
    user: {
      id: routeState.actorUserId,
      role: "candidate",
      verifiedRoles: [],
      mfaStatus: "satisfied",
    },
  } as unknown as AuthenticatedSession;
};

vi.mock("@/server/auth/session", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/auth/session")>()),
  requireSessionRole: async (allowedRoles: readonly AppRole[]) =>
    assertSessionRole(stagedSession(), allowedRoles),
  requireAuthenticatedSession: async () => stagedSession(),
}));

// A fixed window kept in memory: the first `limit` calls of a key are allowed and the rest refused.
vi.mock("@/server/redis/rate-limit", () => ({
  checkFixedWindowLimit: async (input: { key: string; limit: number; windowSeconds: number }) => {
    const count = (routeState.windowCounts.get(input.key) ?? 0) + 1;
    routeState.windowCounts.set(input.key, count);
    return count <= input.limit
      ? { allowed: true, retryAfterSeconds: 0 }
      : { allowed: false, retryAfterSeconds: input.windowSeconds };
  },
}));

import { DELETE as deleteCompetitionRoute } from "@/app/api/v1/competitions/[competitionId]/route";
import { POST as imageUploadRoute } from "@/app/api/v1/competitions/[competitionId]/image-upload-url/route";
import { POST as attachImageRoute } from "@/app/api/v1/competitions/[competitionId]/images/route";

const client = TEST_DATABASE_URL ? postgres(TEST_DATABASE_URL, { max: 1 }) : null;
const db = client ? drizzle(client, { schema }) : null;
afterAll(async () => {
  await client?.end();
});

type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];

const inRollback = async (test: (tx: Database) => Promise<void>): Promise<void> => {
  if (!db) throw new Error("No test database");
  try {
    await db.transaction(async (tx) => {
      routeState.transaction = tx as unknown as Database;
      await test(tx as unknown as Database);
      (tx as Tx).rollback();
    });
  } catch (error) {
    if (!(error instanceof TransactionRollbackError)) throw error;
  } finally {
    routeState.transaction = null;
  }
};

beforeEach(() => {
  vi.clearAllMocks();
  routeState.transaction = null;
  routeState.actorUserId = null;
  routeState.storedObjects.clear();
  routeState.deletions.length = 0;
  routeState.windowCounts.clear();
});

const freshPart = (): string => randomUUID().slice(0, 8);

// Planted directly: an owner, the workspace they run and a hosted draft in it.
const seedOwnerWithDraft = async (
  tx: Database,
): Promise<{ ownerId: string; competitionId: string }> => {
  const suffix = freshPart();
  const now = new Date();
  const [owner] = await tx
    .insert(schema.users)
    .values({
      email: `pemilik_${suffix}@example.test`,
      username: `pemilik_${suffix}`,
      role: "candidate",
      emailVerified: now,
      candidateVerifiedAt: now,
    })
    .returning({ id: schema.users.id });
  const [institution] = await tx
    .insert(schema.institutions)
    .values({
      displayName: `Ruang Uji ${suffix}`,
      slug: `ruang-${suffix}`,
      institutionType: "company",
    })
    .returning({ id: schema.institutions.id });
  if (!owner || !institution) throw new Error("No owner or workspace row");
  await tx.insert(schema.institutionMemberships).values({
    institutionId: institution.id,
    userId: owner.id,
    membershipRole: "institution_owner",
  });
  const [draft] = await tx
    .insert(schema.competitions)
    .values({
      institutionId: institution.id,
      slug: `lomba-${suffix}`,
      title: `Lomba Uji ${suffix}`,
      status: "draft",
    })
    .returning({ id: schema.competitions.id });
  if (!draft) throw new Error("No draft row");
  return { ownerId: owner.id, competitionId: draft.id };
};

const requestOf = (method: string, body?: unknown): Request =>
  new Request("http://localhost/api/v1/competitions", {
    method,
    headers: {
      "content-type": "application/json",
      "x-expected-user-id": routeState.actorUserId!,
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

const paramsOf = (competitionId: string) => ({ params: Promise.resolve({ competitionId }) });

// Grants, stores and attaches one image through the hosted routes, and returns its key.
const uploadAndAttachImage = async (competitionId: string): Promise<string> => {
  const grantResponse = await imageUploadRoute(
    requestOf("POST", { mimeType: "image/png", sizeBytes: 2000 }),
    paramsOf(competitionId),
  );
  expect(grantResponse.status).toBe(201);
  const { fileKey } = (await grantResponse.json()) as { fileKey: string };
  routeState.storedObjects.set(fileKey, { sizeBytes: 2000, contentType: "image/png" });
  const attached = await attachImageRoute(requestOf("POST", { fileKey }), paramsOf(competitionId));
  expect(attached.status).toBe(201);
  return fileKey;
};

const describeDb = describe.skipIf(skipWithoutDatabase);

describeDb("deleting a hosted draft", () => {
  it("deleting a hosted draft removes its posters and contacts", async () => {
    await inRollback(async (tx) => {
      const { ownerId, competitionId } = await seedOwnerWithDraft(tx);
      routeState.actorUserId = ownerId;
      const firstKey = await uploadAndAttachImage(competitionId);
      const secondKey = await uploadAndAttachImage(competitionId);
      // Planted directly: no route in this file writes a contact.
      await tx.insert(schema.competitionContacts).values({
        competitionId,
        name: "Panitia Uji",
        phone: "6281234567890",
        roleLabel: "Ketua",
      });

      const deleted = await deleteCompetitionRoute(requestOf("DELETE"), paramsOf(competitionId));

      expect(deleted.status).toBe(204);
      const images = await tx
        .select()
        .from(schema.competitionImages)
        .where(eq(schema.competitionImages.competitionId, competitionId));
      const contacts = await tx
        .select()
        .from(schema.competitionContacts)
        .where(eq(schema.competitionContacts.competitionId, competitionId));
      expect(images).toHaveLength(0);
      expect(contacts).toHaveLength(0);
      expect([...routeState.deletions].sort((a, b) => a.key.localeCompare(b.key))).toEqual(
        [
          { key: firstKey, rowsStillNamingIt: 0 },
          { key: secondKey, rowsStillNamingIt: 0 },
        ].sort((a, b) => a.key.localeCompare(b.key)),
      );
    });
  });
});
