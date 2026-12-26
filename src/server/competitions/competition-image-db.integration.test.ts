// @vitest-environment node

// The posters of a hosted competition through the real route handlers, against real rows. The
// session and the connection are staged per request (this process has neither a cookie nor a pooled
// client), and the role gate is the real assertSessionRole. Every test runs in a transaction that is
// rolled back. Accounts, workspaces, memberships, competitions, a freeze and an open host check are
// planted directly, because no route in this file writes them. Every image is written through the
// hosted routes.

import { randomUUID } from "node:crypto";
import { TransactionRollbackError, asc, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/server/db/schema";
import type { Database } from "@/server/db/client";
import { assertSessionRole, type AuthenticatedSession } from "@/server/auth/access-core";
import type { AppRole } from "@/lib/access/roles";
import { MAX_REPOST_IMAGES } from "@/lib/reposts/repost-limits";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";

const routeState = vi.hoisted(() => ({
  transaction: null as Database | null,
  actorUserId: null as string | null,
  // Undefined sends the acting user's id in X-Expected-User-Id, as the form does. A string sends
  // that id instead, and null sends no header.
  expectedUserIdOverride: undefined as string | null | undefined,
  storedObjects: new Map<
    string,
    { sizeBytes: number; contentType: string | null; lastModified?: Date }
  >(),
  presignedKeys: [] as string[],
  signedSizes: new Map<string, number | undefined>(),
  deletedKeys: [] as string[],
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

vi.mock("@/server/storage/r2.client", () => ({
  isR2Available: () => true,
  generatePresignedPutUrl: async (
    fileKey: string,
    _contentType: string,
    _expirySeconds: number,
    declaredByteLength?: number,
  ) => {
    routeState.presignedKeys.push(fileKey);
    routeState.signedSizes.set(fileKey, declaredByteLength);
    return `https://r2.test/${fileKey}?signed=1`;
  },
  generatePresignedGetUrl: async (fileKey: string) => `https://r2.test/get/${fileKey}?signed=1`,
  headObject: async (fileKey: string) => routeState.storedObjects.get(fileKey) ?? null,
  deleteObject: async (fileKey: string) => {
    routeState.deletedKeys.push(fileKey);
  },
}));

vi.mock("@/server/db/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/db/client")>();
  return { ...actual, getDb: () => routeState.transaction ?? actual.getDb() };
});

vi.mock("@/server/auth/session", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/auth/session")>()),
  requireSessionRole: async (allowedRoles: readonly AppRole[]) => {
    if (!routeState.actorUserId) throw new Error("a route ran with no session staged");
    const session = {
      user: {
        id: routeState.actorUserId,
        role: "candidate",
        verifiedRoles: [],
        mfaStatus: "satisfied",
      },
    } as unknown as AuthenticatedSession;
    return assertSessionRole(session, allowedRoles);
  },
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

import { POST as imageUploadRoute } from "@/app/api/v1/competitions/[competitionId]/image-upload-url/route";
import { POST as attachImageRoute } from "@/app/api/v1/competitions/[competitionId]/images/route";
import { PUT as reorderImagesRoute } from "@/app/api/v1/competitions/[competitionId]/images/order/route";
import { DELETE as removeImageRoute } from "@/app/api/v1/competitions/[competitionId]/images/[imageId]/route";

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
  routeState.expectedUserIdOverride = undefined;
  routeState.storedObjects.clear();
  routeState.presignedKeys.length = 0;
  routeState.signedSizes.clear();
  routeState.deletedKeys.length = 0;
  routeState.windowCounts.clear();
});

const freshPart = (): string => randomUUID().slice(0, 8);

// ── Planted rows ─────────────────────────────────────────────────────────────────────────────

type SeededUser = { id: string };

// Planted directly: an account.
const seedUser = async (tx: Database, label: string): Promise<SeededUser> => {
  const suffix = freshPart();
  const now = new Date();
  const [row] = await tx
    .insert(schema.users)
    .values({
      email: `${label}_${suffix}@example.test`,
      username: `${label}_${suffix}`,
      role: "candidate",
      emailVerified: now,
      candidateVerifiedAt: now,
    })
    .returning({ id: schema.users.id });
  if (!row) throw new Error("No user row");
  return { id: row.id };
};

type HostWorkspace = { institutionId: string; owner: SeededUser };

// Planted directly: a workspace and the owner who runs it.
const seedHostWorkspace = async (tx: Database): Promise<HostWorkspace> => {
  const owner = await seedUser(tx, "pemilik");
  const [institution] = await tx
    .insert(schema.institutions)
    .values({
      displayName: `Ruang Uji ${freshPart()}`,
      slug: `ruang-${freshPart()}`,
      institutionType: "company",
    })
    .returning({ id: schema.institutions.id });
  if (!institution) throw new Error("No workspace row");
  await tx.insert(schema.institutionMemberships).values({
    institutionId: institution.id,
    userId: owner.id,
    membershipRole: "institution_owner",
  });
  return { institutionId: institution.id, owner };
};

type PlantedCompetition = {
  institutionId: string;
  status: "draft" | "published";
  channel?: "hosted" | "manual_repost";
  createdByUserId?: string;
  isFrozen?: boolean;
};

// Planted directly: a competition row, hosted unless the test says otherwise.
const plantCompetition = async (tx: Database, plant: PlantedCompetition): Promise<string> => {
  const suffix = freshPart();
  const [row] = await tx
    .insert(schema.competitions)
    .values({
      institutionId: plant.institutionId,
      slug: `lomba-${suffix}`,
      title: `Lomba Uji ${suffix}`,
      status: plant.status,
      ...(plant.channel ? { channel: plant.channel } : {}),
      ...(plant.createdByUserId ? { createdByUserId: plant.createdByUserId } : {}),
      ...(plant.status === "published" ? { publishedAt: new Date() } : {}),
      ...(plant.isFrozen ? { frozenAt: new Date(), frozenReason: "Diperiksa staf." } : {}),
    })
    .returning({ id: schema.competitions.id });
  if (!row) throw new Error("No competition row");
  return row.id;
};

// Planted directly: an open host check on a draft, which no route in this file opens.
const plantPendingHostCheck = async (
  tx: Database,
  userId: string,
  competitionId: string,
): Promise<void> => {
  await tx.insert(schema.recruiterVerificationSubmissions).values({
    userId,
    fullName: "Rina Pratama",
    mobileNumber: "0812345678",
    status: "pending_review",
    competitionId,
  });
};

// Planted directly: a stored poster row on a competition, for the one test that needs a poster on
// a repost, which the hosted routes must never touch.
const plantImageRow = async (tx: Database, competitionId: string): Promise<void> => {
  await tx.insert(schema.competitionImages).values({
    competitionId,
    r2Key: `repost-posters/${competitionId}/${randomUUID()}.png`,
    position: 0,
  });
};

// Planted directly: staff remove host trust through a screen this file does not touch.
const plantHostTrustRemoval = async (tx: Database, userId: string): Promise<void> => {
  await tx
    .update(schema.users)
    .set({ hostTrustRemovedAt: new Date() })
    .where(eq(schema.users.id, userId));
};

const imageRowsOf = (tx: Database, competitionId: string) =>
  tx
    .select()
    .from(schema.competitionImages)
    .where(eq(schema.competitionImages.competitionId, competitionId))
    .orderBy(asc(schema.competitionImages.position));

// ── Calls through the real handlers ──────────────────────────────────────────────────────────

type ReplyBody = {
  error: { code: string; message: string };
  uploadUrl: string;
  fileKey: string;
  image: { id: string; position: number; previewUrl: string | null };
  images: { id: string; position: number }[];
  ok: boolean;
};

type Reply = { status: number; body: ReplyBody };

const reply = async (response: Response): Promise<Reply> => ({
  status: response.status,
  body: (await response.json()) as ReplyBody,
});

const expectedUserHeaderValue = (): string | null => {
  if (routeState.expectedUserIdOverride !== undefined) return routeState.expectedUserIdOverride;
  return routeState.actorUserId;
};

const jsonRequest = (method: string, body?: unknown): Request => {
  const expectedUserId = expectedUserHeaderValue();
  return new Request("http://localhost/api/v1/competitions", {
    method,
    headers: {
      "content-type": "application/json",
      ...(expectedUserId === null ? {} : { "x-expected-user-id": expectedUserId }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
};

const paramsOf = (competitionId: string) => ({ params: Promise.resolve({ competitionId }) });

const requestImageUrl = async (competitionId: string): Promise<Reply> =>
  reply(
    await imageUploadRoute(
      jsonRequest("POST", { mimeType: "image/png", sizeBytes: 2000 }),
      paramsOf(competitionId),
    ),
  );

const attachImage = async (competitionId: string, fileKey: unknown): Promise<Reply> =>
  reply(await attachImageRoute(jsonRequest("POST", { fileKey }), paramsOf(competitionId)));

const reorderImages = async (competitionId: string, imageIds: unknown): Promise<Reply> =>
  reply(await reorderImagesRoute(jsonRequest("PUT", { imageIds }), paramsOf(competitionId)));

const removeImage = async (competitionId: string, imageId: string): Promise<Reply> =>
  reply(
    await removeImageRoute(jsonRequest("DELETE"), {
      params: Promise.resolve({ competitionId, imageId }),
    }),
  );

// Puts a stored object where the attach route will find it and returns its key.
const storeImageObject = (competitionId: string): string => {
  const fileKey = `repost-posters/${competitionId}/${randomUUID()}.png`;
  routeState.storedObjects.set(fileKey, { sizeBytes: 2000, contentType: "image/png" });
  return fileKey;
};

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;

const storeImageObjectOfAge = (competitionId: string, ageMs: number): string => {
  const fileKey = storeImageObject(competitionId);
  routeState.storedObjects.set(fileKey, {
    sizeBytes: 2000,
    contentType: "image/png",
    lastModified: new Date(Date.now() - ageMs),
  });
  return fileKey;
};

// Grants, stores and attaches one image through the routes, the way the form does.
const uploadAndAttachImage = async (competitionId: string): Promise<string> => {
  const grant = await requestImageUrl(competitionId);
  expect(grant.status).toBe(201);
  routeState.storedObjects.set(grant.body.fileKey, { sizeBytes: 2000, contentType: "image/png" });
  const attached = await attachImage(competitionId, grant.body.fileKey);
  expect(attached.status).toBe(201);
  return attached.body.image.id;
};

const actAs = (user: SeededUser): void => {
  routeState.actorUserId = user.id;
};

const describeDb = describe.skipIf(skipWithoutDatabase);

describeDb("the posters of a hosted competition", () => {
  it("a member of the hosting institution attaches, reorders and removes posters", async () => {
    await inRollback(async (tx) => {
      const { institutionId, owner } = await seedHostWorkspace(tx);
      const competitionId = await plantCompetition(tx, { institutionId, status: "draft" });
      actAs(owner);

      const firstId = await uploadAndAttachImage(competitionId);
      const secondId = await uploadAndAttachImage(competitionId);
      const reordered = await reorderImages(competitionId, [secondId, firstId]);
      const removed = await removeImage(competitionId, secondId);

      expect(reordered.status).toBe(200);
      expect(reordered.body.images.map((image) => image.id)).toEqual([secondId, firstId]);
      expect(removed.status).toBe(200);
      const rows = await imageRowsOf(tx, competitionId);
      expect(rows.map((row) => [row.id, row.position])).toEqual([[firstId, 0]]);
    });
  });

  it("the upload address of a poster is signed with the declared size", async () => {
    await inRollback(async (tx) => {
      const { institutionId, owner } = await seedHostWorkspace(tx);
      const competitionId = await plantCompetition(tx, { institutionId, status: "draft" });
      actAs(owner);

      const grant = await requestImageUrl(competitionId);

      expect(grant.status).toBe(201);
      expect(routeState.signedSizes.get(grant.body.fileKey)).toBe(2000);
    });
  });

  it("the attach refuses a file stored more than 23 hours ago and takes a younger one", async () => {
    await inRollback(async (tx) => {
      const { institutionId, owner } = await seedHostWorkspace(tx);
      const competitionId = await plantCompetition(tx, { institutionId, status: "draft" });
      actAs(owner);
      const oldKey = storeImageObjectOfAge(competitionId, 23 * HOUR_MS + MINUTE_MS);
      const youngKey = storeImageObjectOfAge(competitionId, 23 * HOUR_MS - MINUTE_MS);

      const refused = await attachImage(competitionId, oldKey);

      expect(refused.status).toBe(400);
      expect(refused.body.error.code).toBe("repost_invalid_value");
      expect(refused.body.error.message).toBe(
        "Gambar ini sudah terlalu lama diunggah. Unggah gambarnya lagi.",
      );
      expect(await imageRowsOf(tx, competitionId)).toEqual([]);

      const taken = await attachImage(competitionId, youngKey);

      expect(taken.status).toBe(201);
      const rows = await imageRowsOf(tx, competitionId);
      expect(rows.map((row) => row.r2Key)).toEqual([youngKey]);
    });
  });

  it("an account outside the institution is refused on every hosted image route", async () => {
    await inRollback(async (tx) => {
      const { institutionId, owner } = await seedHostWorkspace(tx);
      const competitionId = await plantCompetition(tx, { institutionId, status: "draft" });
      const outsider = await seedUser(tx, "orang_luar");
      actAs(outsider);

      const grant = await requestImageUrl(competitionId);
      const attach = await attachImage(competitionId, storeImageObject(competitionId));

      expect(grant.status).toBe(403);
      expect(grant.body.error.code).toBe("forbidden");
      expect(attach.status).toBe(403);
      expect(attach.body.error.code).toBe("forbidden");
      expect(await imageRowsOf(tx, competitionId)).toHaveLength(0);

      actAs(owner);
      const imageId = await uploadAndAttachImage(competitionId);
      actAs(outsider);
      const reorder = await reorderImages(competitionId, [imageId]);
      const remove = await removeImage(competitionId, imageId);

      expect(reorder.status).toBe(403);
      expect(remove.status).toBe(403);
      const rows = await imageRowsOf(tx, competitionId);
      expect(rows.map((row) => [row.id, row.position])).toEqual([[imageId, 0]]);
    });
  });

  it("a frozen hosted competition refuses a poster", async () => {
    await inRollback(async (tx) => {
      const { institutionId, owner } = await seedHostWorkspace(tx);
      const competitionId = await plantCompetition(tx, {
        institutionId,
        status: "published",
        isFrozen: true,
      });
      actAs(owner);

      const attach = await attachImage(competitionId, storeImageObject(competitionId));

      expect(attach.status).toBe(409);
      expect(attach.body.error.code).toBe("competition_frozen");
      expect(await imageRowsOf(tx, competitionId)).toHaveLength(0);
    });
  });

  it("a draft with a pending host check refuses a poster", async () => {
    await inRollback(async (tx) => {
      const { institutionId, owner } = await seedHostWorkspace(tx);
      const competitionId = await plantCompetition(tx, { institutionId, status: "draft" });
      await plantPendingHostCheck(tx, owner.id, competitionId);
      actAs(owner);

      const attach = await attachImage(competitionId, storeImageObject(competitionId));

      expect(attach.status).toBe(409);
      expect(attach.body.error.code).toBe("competition_host_check_pending");
      expect(await imageRowsOf(tx, competitionId)).toHaveLength(0);
    });
  });

  it("the hosted routes refuse a repost", async () => {
    await inRollback(async (tx) => {
      const { institutionId, owner } = await seedHostWorkspace(tx);
      const repostId = await plantCompetition(tx, {
        institutionId,
        status: "draft",
        channel: "manual_repost",
        createdByUserId: owner.id,
      });
      await plantImageRow(tx, repostId);
      actAs(owner);

      const attach = await attachImage(repostId, storeImageObject(repostId));

      expect(attach.status).toBe(409);
      expect(attach.body.error.code).toBe("competition_not_hosted");
      expect(await imageRowsOf(tx, repostId)).toHaveLength(1);
    });
  });

  it("a hosted route refuses a request for another account", async () => {
    await inRollback(async (tx) => {
      const { institutionId, owner } = await seedHostWorkspace(tx);
      const competitionId = await plantCompetition(tx, { institutionId, status: "draft" });
      const other = await seedUser(tx, "akun_lain");
      actAs(owner);
      routeState.expectedUserIdOverride = other.id;

      const attach = await attachImage(competitionId, storeImageObject(competitionId));

      expect(attach.status).toBe(409);
      expect(attach.body.error.code).toBe("session_user_mismatch");
      expect(await imageRowsOf(tx, competitionId)).toHaveLength(0);
    });
  });

  it("an eleventh poster is refused", async () => {
    await inRollback(async (tx) => {
      const { institutionId, owner } = await seedHostWorkspace(tx);
      const competitionId = await plantCompetition(tx, { institutionId, status: "draft" });
      actAs(owner);
      for (let count = 0; count < MAX_REPOST_IMAGES; count += 1) {
        await uploadAndAttachImage(competitionId);
      }

      const grant = await requestImageUrl(competitionId);

      expect(grant.status).toBe(409);
      expect(grant.body.error.code).toBe("repost_image_limit");
    });
  });

  it("a published hosted competition takes a poster", async () => {
    await inRollback(async (tx) => {
      const { institutionId, owner } = await seedHostWorkspace(tx);
      const competitionId = await plantCompetition(tx, { institutionId, status: "published" });
      actAs(owner);

      const imageId = await uploadAndAttachImage(competitionId);

      const rows = await imageRowsOf(tx, competitionId);
      expect(rows.map((row) => [row.id, row.position])).toEqual([[imageId, 0]]);
    });
  });

  it("a host whose trust was removed cannot change a published competition's posters", async () => {
    await inRollback(async (tx) => {
      const { institutionId, owner } = await seedHostWorkspace(tx);
      const competitionId = await plantCompetition(tx, { institutionId, status: "published" });
      actAs(owner);
      const firstId = await uploadAndAttachImage(competitionId);
      const secondId = await uploadAndAttachImage(competitionId);
      const rowsBefore = await imageRowsOf(tx, competitionId);
      await plantHostTrustRemoval(tx, owner.id);

      const grant = await requestImageUrl(competitionId);
      const attach = await attachImage(competitionId, storeImageObject(competitionId));
      const reorder = await reorderImages(competitionId, [secondId, firstId]);
      const remove = await removeImage(competitionId, firstId);

      for (const refused of [grant, attach, reorder, remove]) {
        expect(refused.status).toBe(403);
        expect(refused.body.error.code).toBe("competition_public_edit_blocked_trust_removed");
      }
      expect(await imageRowsOf(tx, competitionId)).toEqual(rowsBefore);

      const draftId = await plantCompetition(tx, { institutionId, status: "draft" });
      const draftImageId = await uploadAndAttachImage(draftId);
      const draftRows = await imageRowsOf(tx, draftId);
      expect(draftRows.map((row) => [row.id, row.position])).toEqual([[draftImageId, 0]]);
    });
  });

  it("the order route refuses a request for another account and keeps the order", async () => {
    await inRollback(async (tx) => {
      const { institutionId, owner } = await seedHostWorkspace(tx);
      const competitionId = await plantCompetition(tx, { institutionId, status: "draft" });
      const other = await seedUser(tx, "akun_lain");
      actAs(owner);
      const firstId = await uploadAndAttachImage(competitionId);
      const secondId = await uploadAndAttachImage(competitionId);
      routeState.expectedUserIdOverride = other.id;

      const reorder = await reorderImages(competitionId, [secondId, firstId]);

      expect(reorder.status).toBe(409);
      expect(reorder.body.error.code).toBe("session_user_mismatch");
      const rows = await imageRowsOf(tx, competitionId);
      expect(rows.map((row) => [row.id, row.position])).toEqual([
        [firstId, 0],
        [secondId, 1],
      ]);
    });
  });

  it("the delete route refuses a request for another account and keeps the image", async () => {
    await inRollback(async (tx) => {
      const { institutionId, owner } = await seedHostWorkspace(tx);
      const competitionId = await plantCompetition(tx, { institutionId, status: "draft" });
      const other = await seedUser(tx, "akun_lain");
      actAs(owner);
      const imageId = await uploadAndAttachImage(competitionId);
      routeState.expectedUserIdOverride = other.id;

      const remove = await removeImage(competitionId, imageId);

      expect(remove.status).toBe(409);
      expect(remove.body.error.code).toBe("session_user_mismatch");
      const rows = await imageRowsOf(tx, competitionId);
      expect(rows.map((row) => [row.id, row.position])).toEqual([[imageId, 0]]);
      expect(routeState.deletedKeys).toEqual([]);
    });
  });

  it("the upload grant route refuses a request for another account and issues no grant", async () => {
    await inRollback(async (tx) => {
      const { institutionId, owner } = await seedHostWorkspace(tx);
      const competitionId = await plantCompetition(tx, { institutionId, status: "draft" });
      const other = await seedUser(tx, "akun_lain");
      actAs(owner);
      routeState.expectedUserIdOverride = other.id;

      const grant = await requestImageUrl(competitionId);

      expect(grant.status).toBe(409);
      expect(grant.body.error.code).toBe("session_user_mismatch");
      expect(routeState.presignedKeys).toEqual([]);
    });
  });
});
