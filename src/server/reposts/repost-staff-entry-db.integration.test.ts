// @vitest-environment node

// The staff entry of a repost through the real route handlers, against real rows. The session and
// the connection are staged per request (this process has neither a cookie nor a pooled client), and
// the role gate is the real assertSessionRole, so a refused role is the production refusal. Every test
// runs in a transaction that is rolled back. A row is planted directly only where no production
// path reaches it yet, and each such place says so. The deferred check of the database on a
// published repost's cabang fires at commit, so it is proved in
// `repost-incomplete-commit-db.integration.test.ts`, which commits.

import { randomUUID } from "node:crypto";
import { TransactionRollbackError, and, asc, eq, inArray, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/server/db/schema";
import type { Database } from "@/server/db/client";
import { assertSessionRole, type AuthenticatedSession } from "@/server/auth/access-core";
import type { AppRole } from "@/lib/access/roles";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";

type StoredObject = { sizeBytes: number; contentType: string | null };

const routeState = vi.hoisted(() => ({
  transaction: null as Database | null,
  actorUserId: null as string | null,
  actorRole: "platform_ops" as string,
  getDbCalls: 0,
  storedObjects: new Map<string, { sizeBytes: number; contentType: string | null }>(),
  deletedKeys: [] as string[],
  windowCounts: new Map<string, number>(),
  scheduled: [] as Array<() => unknown>,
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
  generatePresignedPutUrl: async (fileKey: string) => `https://r2.test/${fileKey}?signed=1`,
  generatePresignedGetUrl: async (fileKey: string) => `https://r2.test/get/${fileKey}?signed=1`,
  headObject: async (fileKey: string) => routeState.storedObjects.get(fileKey) ?? null,
  deleteObject: async (fileKey: string) => {
    routeState.deletedKeys.push(fileKey);
  },
}));

// after() needs the request scope of the framework. Its tasks are held here and run once the route
// has answered, as the framework runs them.
vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  after: (task: () => unknown) => {
    routeState.scheduled.push(task);
  },
}));

vi.mock("@/server/db/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/db/client")>();
  return {
    ...actual,
    getDb: () => {
      routeState.getDbCalls += 1;
      return routeState.transaction ?? actual.getDb();
    },
  };
});

vi.mock("@/server/auth/session", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/auth/session")>()),
  requireSessionRole: async (allowedRoles: readonly AppRole[]) => {
    if (!routeState.actorUserId) throw new Error("a route ran with no session staged");
    const session = {
      user: {
        id: routeState.actorUserId,
        role: routeState.actorRole,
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

import { enqueueCompetitionSearchSync } from "@/server/async/enqueue";
import { POST as requestTakedownRoute } from "@/app/api/v1/reposts/[competitionId]/takedown-requests/route";
import { POST as createRoute } from "@/app/api/platform-ops/reposts/route";
import {
  DELETE as deleteRoute,
  PATCH as patchRoute,
} from "@/app/api/platform-ops/reposts/[competitionId]/route";
import { POST as publishRoute } from "@/app/api/platform-ops/reposts/[competitionId]/publish/route";
import { POST as takedownRoute } from "@/app/api/platform-ops/reposts/[competitionId]/takedown/route";
import { POST as restoreRoute } from "@/app/api/platform-ops/reposts/[competitionId]/restore/route";
import { POST as claimRoute } from "@/app/api/v1/reposts/[competitionId]/claims/route";
import { POST as imageUploadRoute } from "@/app/api/platform-ops/reposts/[competitionId]/image-upload-url/route";
import { POST as attachImageRoute } from "@/app/api/platform-ops/reposts/[competitionId]/images/route";
import { PUT as reorderImagesRoute } from "@/app/api/platform-ops/reposts/[competitionId]/images/order/route";
import { DELETE as removeImageRoute } from "@/app/api/platform-ops/reposts/[competitionId]/images/[imageId]/route";
import {
  REPOST_AUDIT_EVENTS,
  getTakedownActorName,
  listStaffReposts,
} from "@/server/reposts/repost-staff-service";
import { purgeAbandonedUnnamedRepostDrafts } from "@/server/reposts/repost-unnamed-draft-purge";
import { loadRepostCategories } from "@/server/reposts/repost-category-store";
import { isRepostLinkUniqueViolation } from "@/server/reposts/repost-link-guard";

const DAY_MS = 24 * 60 * 60 * 1000;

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
  routeState.actorRole = "platform_ops";
  routeState.getDbCalls = 0;
  routeState.storedObjects.clear();
  routeState.deletedKeys.length = 0;
  routeState.windowCounts.clear();
  routeState.scheduled.length = 0;
});

const freshPart = (): string => randomUUID().slice(0, 8);

// ── Planted rows ─────────────────────────────────────────────────────────────────────────────

// Planted directly: no sign-up path creates a platform_ops account.
const seedUser = async (tx: Database, label: string, role: AppRole): Promise<string> => {
  const suffix = freshPart();
  const [row] = await tx
    .insert(schema.users)
    .values({
      email: `${label}_${suffix}@example.test`,
      username: `${label}_${suffix}`,
      role,
      candidateVerifiedAt: new Date(),
    })
    .returning({ id: schema.users.id });
  if (!row) throw new Error("No user row");
  return row.id;
};

const houseWorkspaceIdOf = async (tx: Database): Promise<string> => {
  const [row] = await tx
    .select({ id: schema.institutions.id })
    .from(schema.institutions)
    .where(eq(schema.institutions.isHouseWorkspace, true));
  if (!row) throw new Error("No house workspace row");
  return row.id;
};

const rowOf = async (tx: Database, competitionId: string) => {
  const [row] = await tx
    .select()
    .from(schema.competitions)
    .where(eq(schema.competitions.id, competitionId));
  if (!row) throw new Error("No competition row");
  return row;
};

const auditRowsOf = (tx: Database, competitionId: string, eventType: string) =>
  tx
    .select()
    .from(schema.platformOpsAuditLogs)
    .where(
      and(
        eq(schema.platformOpsAuditLogs.eventType, eventType),
        sql`${schema.platformOpsAuditLogs.metadata}->>'competitionId' = ${competitionId}`,
      ),
    );

const contactCountOf = async (tx: Database, competitionId: string): Promise<number> => {
  const rows = await tx
    .select()
    .from(schema.competitionContacts)
    .where(eq(schema.competitionContacts.competitionId, competitionId));
  return rows.length;
};

const categoryRowsOf = (tx: Database, competitionId: string) =>
  tx
    .select()
    .from(schema.competitionCategories)
    .where(eq(schema.competitionCategories.competitionId, competitionId))
    .orderBy(asc(schema.competitionCategories.position));

const imageRowsOf = (tx: Database, competitionId: string) =>
  tx
    .select()
    .from(schema.competitionImages)
    .where(eq(schema.competitionImages.competitionId, competitionId))
    .orderBy(asc(schema.competitionImages.position));

// ── Calls through the real handlers ──────────────────────────────────────────────────────────

// Every key a route can answer with. A test reads only the keys its route returns.
type ReplyBody = {
  repost: { id: string; slug: string; status: string; publishedAt: string; takenDownAt: string };
  error: {
    code: string;
    message: string;
    details: { fields: string[]; listingPath: string };
  };
  uploadUrl: string;
  fileKey: string;
  expiresAt: string;
  image: { id: string; position: number; previewUrl: string | null };
  images: { id: string; position: number }[];
};

type Reply = { status: number; body: ReplyBody };

const runScheduled = async (): Promise<void> => {
  for (const task of routeState.scheduled.splice(0)) await task();
};

const reply = async (response: Response): Promise<Reply> => {
  await runScheduled();
  return { status: response.status, body: (await response.json()) as ReplyBody };
};

const jsonRequest = (method: string, body?: unknown): Request =>
  new Request("http://localhost/api/platform-ops/reposts", {
    method,
    headers: { "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

const paramsOf = (competitionId: string) => ({ params: Promise.resolve({ competitionId }) });

const imageParamsOf = (competitionId: string, imageId: string) => ({
  params: Promise.resolve({ competitionId, imageId }),
});

// A repost is kept only under a name, so a draft a test makes carries one unless the test names it.
const postDraft = async (body: Record<string, unknown> = {}): Promise<Reply> =>
  reply(await createRoute(jsonRequest("POST", { title: `Draf uji ${freshPart()}`, ...body })));

const patchRepost = async (competitionId: string, body: unknown): Promise<Reply> =>
  reply(await patchRoute(jsonRequest("PATCH", body), paramsOf(competitionId)));

const publishRepost = async (competitionId: string): Promise<Reply> =>
  reply(await publishRoute(jsonRequest("POST"), paramsOf(competitionId)));

const takedownRepost = async (competitionId: string, body: unknown): Promise<Reply> =>
  reply(await takedownRoute(jsonRequest("POST", body), paramsOf(competitionId)));

const deleteRepost = async (competitionId: string): Promise<Reply> =>
  reply(await deleteRoute(jsonRequest("DELETE"), paramsOf(competitionId)));

const requestImageUrl = async (competitionId: string, body: unknown): Promise<Reply> =>
  reply(await imageUploadRoute(jsonRequest("POST", body), paramsOf(competitionId)));

const attachImage = async (competitionId: string, fileKey: unknown): Promise<Reply> =>
  reply(await attachImageRoute(jsonRequest("POST", { fileKey }), paramsOf(competitionId)));

const reorderImages = async (competitionId: string, imageIds: unknown): Promise<Reply> =>
  reply(await reorderImagesRoute(jsonRequest("PUT", { imageIds }), paramsOf(competitionId)));

const removeImage = async (competitionId: string, imageId: string): Promise<Reply> =>
  reply(await removeImageRoute(jsonRequest("DELETE"), imageParamsOf(competitionId, imageId)));

// ── A complete repost, written through the create and save routes ────────────────────────────

const futureDate = (days: number): string =>
  new Date(Date.now() + days * DAY_MS).toISOString().slice(0, 10);

type CabangBody = Record<string, unknown>;

const completeCabang = (overrides: CabangBody = {}): CabangBody => ({
  title: "Cabang Poster",
  registrationEnd: { date: futureDate(20), time: null },
  audience: ["umum"],
  mode: "individual",
  feeState: "free",
  topics: ["design", "digital_art"],
  ...overrides,
});

const completeFields = (suffix: string, overrides: Record<string, unknown> = {}) => ({
  title: `Lomba Desain Poster ${suffix}`,
  organizerDisplayName: "Himpunan Contoh",
  sourcePlatform: "instagram",
  sourceAccount: "@himpunancontoh",
  originalPostUrl: `https://instagram.com/p/${suffix}`,
  registrationUrl: `https://lomba.example/daftar/${suffix}`,
  location: "online",
  categories: [completeCabang()],
  ...overrides,
});

// The staff session is staged by the caller. Returns the id of a draft that passes every check.
const createCompleteDraft = async (
  tx: Database,
  overrides: Record<string, unknown> = {},
): Promise<string> => {
  const created = await postDraft(completeFields(freshPart(), overrides));
  expect(created.status).toBe(201);
  const competitionId = created.body.repost.id as string;
  expect((await rowOf(tx, competitionId)).status).toBe("draft");
  return competitionId;
};

const stageStaff = async (tx: Database): Promise<string> => {
  const staffId = await seedUser(tx, "ops_repost", "platform_ops");
  routeState.actorUserId = staffId;
  routeState.actorRole = "platform_ops";
  return staffId;
};

const CLAIMANT_DOMAIN = "himpunan.example";

// Planted directly: an account with a confirmed organisation email and a workspace it owns, because
// no route in this file writes either.
const seedClaimantWithWorkspace = async (
  tx: Database,
): Promise<{ userId: string; workspaceId: string }> => {
  const suffix = freshPart();
  const [user] = await tx
    .insert(schema.users)
    .values({
      email: `penyelenggara_${suffix}@example.test`,
      username: `penyelenggara_${suffix}`,
      role: "candidate",
      emailVerified: new Date(),
      candidateVerifiedAt: new Date(),
    })
    .returning({ id: schema.users.id });
  if (!user) throw new Error("No user row");
  await tx.insert(schema.hostOrganizationEmails).values({
    userId: user.id,
    email: `pengurus_${suffix}@${CLAIMANT_DOMAIN}`,
    domain: CLAIMANT_DOMAIN,
    confirmedAt: new Date(),
  });
  const [workspace] = await tx
    .insert(schema.institutions)
    .values({
      displayName: `Himpunan Resmi ${suffix}`,
      slug: `ruang-${suffix}`,
      institutionType: "company",
    })
    .returning({ id: schema.institutions.id });
  if (!workspace) throw new Error("No workspace row");
  await tx.insert(schema.institutionMemberships).values({
    institutionId: workspace.id,
    userId: user.id,
    membershipRole: "institution_owner",
  });
  return { userId: user.id, workspaceId: workspace.id };
};

// Planted directly: the poster of a manual repost and its claim have no service yet. The row is a
// published listing in the house workspace, with the one complete cabang its check constraints need.
const plantPublishedRepost = async (
  tx: Database,
  fields: {
    channel?: "staff_repost" | "manual_repost";
    posterId?: string;
    originalKey?: string;
    registrationKey: string;
  },
): Promise<string> => {
  const suffix = freshPart();
  const closeAt = new Date(Date.now() + 14 * DAY_MS);
  const [row] = await tx
    .insert(schema.competitions)
    .values({
      institutionId: await houseWorkspaceIdOf(tx),
      createdByUserId: fields.posterId ?? null,
      slug: `ditanam-${suffix}`,
      title: `Repost Ditanam ${suffix}`,
      channel: fields.channel ?? "staff_repost",
      status: "published",
      publishedAt: new Date(),
      location: "online",
      organizerDisplayName: "Penyelenggara Ditanam",
      sourcePlatform: "instagram",
      sourceAccount: "@ditanam",
      sourceTakenOn: "2026-12-01",
      ...(fields.originalKey
        ? {
            originalPostUrl: `https://${fields.originalKey}`,
            originalPostUrlKey: fields.originalKey,
          }
        : { sourcePlatform: "whatsapp" as const }),
      registrationUrl: `https://${fields.registrationKey}`,
      registrationUrlKey: fields.registrationKey,
      registrationEndAt: closeAt,
      registrationEndHasTime: true,
    })
    .returning({ id: schema.competitions.id });
  if (!row) throw new Error("No repost row");
  const [category] = await tx
    .insert(schema.competitionCategories)
    .values({
      competitionId: row.id,
      position: 0,
      title: "Cabang utama",
      mode: "individual",
      registrationEndAt: closeAt,
      registrationEndHasTime: true,
      audience: ["umum"],
      feeState: "free",
    })
    .returning({ id: schema.competitionCategories.id });
  if (!category) throw new Error("No cabang row");
  await tx
    .insert(schema.competitionCategoryTopics)
    .values({ categoryId: category.id, topic: "design", position: 0 });
  return row.id;
};

// Puts a stored object where the image routes will find it and returns its key.
const storeImageObject = (competitionId: string, object?: Partial<StoredObject>): string => {
  const fileKey = `repost-posters/${competitionId}/${randomUUID()}.png`;
  routeState.storedObjects.set(fileKey, { sizeBytes: 2000, contentType: "image/png", ...object });
  return fileKey;
};

// Grants, stores and attaches one image through the routes, the way the form does.
const uploadAndAttachImage = async (competitionId: string): Promise<string> => {
  const grant = await requestImageUrl(competitionId, { mimeType: "image/png", sizeBytes: 2000 });
  expect(grant.status).toBe(201);
  routeState.storedObjects.set(grant.body.fileKey, { sizeBytes: 2000, contentType: "image/png" });
  const attached = await attachImage(competitionId, grant.body.fileKey);
  expect(attached.status).toBe(201);
  return attached.body.image.id;
};

// ── The role gate ────────────────────────────────────────────────────────────────────────────

describe.skipIf(skipWithoutDatabase)("who may reach the repost routes (real database)", () => {
  const REFUSED_ROLES: AppRole[] = ["candidate", "recruiter", "finance_ops"];

  it.each(REFUSED_ROLES)("answers 403 on every route to a %s session", async (role) => {
    await inRollback(async (tx) => {
      const staffId = await stageStaff(tx);
      const competitionId = await createCompleteDraft(tx);
      const imageId = await uploadAndAttachImage(competitionId);
      const house = await houseWorkspaceIdOf(tx);
      const countBefore = (
        await tx
          .select()
          .from(schema.competitions)
          .where(eq(schema.competitions.institutionId, house))
      ).length;
      const cabangBefore = await loadRepostCategories(tx, competitionId);
      const objectKey = storeImageObject(competitionId);

      routeState.actorUserId = await seedUser(tx, "not_staff", "candidate");
      routeState.actorRole = role;

      const replies = [
        await postDraft({}),
        await patchRepost(competitionId, { title: "Diubah oleh orang lain", categories: [] }),
        await publishRepost(competitionId),
        await takedownRepost(competitionId, { reason: "Tidak berhak" }),
        await deleteRepost(competitionId),
        await requestImageUrl(competitionId, { mimeType: "image/png", sizeBytes: 1000 }),
        await attachImage(competitionId, objectKey),
        await reorderImages(competitionId, [imageId]),
        await removeImage(competitionId, imageId),
      ];

      for (const refused of replies) {
        expect(refused.status).toBe(403);
        expect(refused.body.error.code).toBe("forbidden");
      }
      const countAfter = (
        await tx
          .select()
          .from(schema.competitions)
          .where(eq(schema.competitions.institutionId, house))
      ).length;
      expect(countAfter).toBe(countBefore);
      expect((await rowOf(tx, competitionId)).title).not.toBe("Diubah oleh orang lain");
      expect(await loadRepostCategories(tx, competitionId)).toEqual(cabangBefore);
      expect(await imageRowsOf(tx, competitionId)).toHaveLength(1);
      expect(routeState.deletedKeys).toEqual([]);
      expect(staffId).not.toBe(routeState.actorUserId);
    });
  });

  it("refuses a hosted competition and a manual repost of someone else to staff", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const posterId = await seedUser(tx, "poster", "candidate");
      const manualId = await plantPublishedRepost(tx, {
        channel: "manual_repost",
        posterId,
        originalKey: `instagram.com/p/${freshPart()}`,
        registrationKey: `lomba.example/${freshPart()}`,
      });

      const onManual = await patchRepost(manualId, { title: "Judul baru dari staf" });
      const imageOnManual = await requestImageUrl(manualId, {
        mimeType: "image/png",
        sizeBytes: 1000,
      });
      const onMissing = await patchRepost(randomUUID(), { title: "Judul baru dari staf" });

      expect(onManual.status).toBe(404);
      expect(onManual.body.error.code).toBe("repost_not_found");
      expect(imageOnManual.status).toBe(404);
      expect(onMissing.status).toBe(404);
      expect(onMissing.body.error.code).toBe("repost_not_found");
    });
  });

  it("refuses a staff edit of a claimed repost with repost_claimed on every route that writes", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const competitionId = await createCompleteDraft(tx);
      const imageId = await uploadAndAttachImage(competitionId);
      const objectKey = storeImageObject(competitionId);
      // Planted directly: no claim service exists yet. Claimed in place, still in the house workspace.
      await tx
        .update(schema.competitions)
        .set({ claimedAt: new Date() })
        .where(eq(schema.competitions.id, competitionId));

      const replies = [
        await patchRepost(competitionId, { title: "Judul setelah klaim" }),
        await publishRepost(competitionId),
        await takedownRepost(competitionId, { reason: "Setelah klaim" }),
        await deleteRepost(competitionId),
        await requestImageUrl(competitionId, { mimeType: "image/png", sizeBytes: 1000 }),
        await attachImage(competitionId, objectKey),
        await reorderImages(competitionId, [imageId]),
        await removeImage(competitionId, imageId),
      ];

      for (const refused of replies) {
        expect(refused.status).toBe(409);
        expect(refused.body.error.code).toBe("repost_claimed");
        expect(refused.body.error.message).toBe("Repost ini sudah diklaim penyelenggara.");
      }
      expect((await rowOf(tx, competitionId)).title).not.toBe("Judul setelah klaim");
      expect(await imageRowsOf(tx, competitionId)).toHaveLength(1);
      expect(routeState.deletedKeys).toEqual([]);
    });
  });
});

// ── An id that is not shaped as an id ────────────────────────────────────────────────────────

describe("an address whose id is not shaped as an id (no database call)", () => {
  const SHAPED = randomUUID();
  const MALFORMED = "abc";
  const ROUTES: Array<[string, () => Promise<Reply>, string]> = [
    ["PATCH", () => patchRepost(MALFORMED, { title: "x" }), "repost_not_found"],
    ["DELETE", () => deleteRepost(MALFORMED), "repost_not_found"],
    ["publish", () => publishRepost(MALFORMED), "repost_not_found"],
    ["takedown", () => takedownRepost(MALFORMED, { reason: "x" }), "repost_not_found"],
    [
      "image upload url",
      () => requestImageUrl(MALFORMED, { mimeType: "image/png", sizeBytes: 1 }),
      "repost_not_found",
    ],
    ["attach image", () => attachImage(MALFORMED, "k"), "repost_not_found"],
    ["reorder images", () => reorderImages(MALFORMED, []), "repost_not_found"],
    ["remove image, bad repost id", () => removeImage(MALFORMED, SHAPED), "repost_not_found"],
    ["remove image, bad image id", () => removeImage(SHAPED, MALFORMED), "repost_image_not_found"],
  ];

  it.each(ROUTES)("answers 404 on %s and never reaches the database", async (_name, call, code) => {
    routeState.actorUserId = randomUUID();
    routeState.actorRole = "platform_ops";

    const refused = await call();

    expect(refused.status).toBe(404);
    expect(refused.body.error.code).toBe(code);
    expect(routeState.getDbCalls).toBe(0);
  });
});

// ── Draft, save and audit ────────────────────────────────────────────────────────────────────

describe.skipIf(skipWithoutDatabase)("staff drafts and saves (real database)", () => {
  it("keeps a draft made before its Judul out of the staff list, and lets no named draft lose its Judul", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const unnamed = await reply(await createRoute(jsonRequest("POST", {})));
      const named = await postDraft({ title: `Lomba Bernama ${freshPart()}` });

      expect(unnamed.status).toBe(201);
      const listed = (await listStaffReposts(tx)).map((item) => item.id);
      expect(listed).not.toContain(unnamed.body.repost.id);
      expect(listed).toContain(named.body.repost.id);

      const named2 = await patchRepost(unnamed.body.repost.id, { title: "Lomba Kini Bernama" });
      const cleared = await patchRepost(named.body.repost.id, { title: "" });

      expect(named2.status).toBe(200);
      expect((await listStaffReposts(tx)).map((item) => item.id)).toContain(unnamed.body.repost.id);
      expect(cleared.status).toBe(400);
      expect(cleared.body.error.details.fields).toEqual(["title"]);
    });
  });

  it("deletes an unnamed draft left for more than a day, and no named or recent one", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const old = await reply(await createRoute(jsonRequest("POST", {})));
      const recent = await reply(await createRoute(jsonRequest("POST", {})));
      const named = await postDraft({});
      const twoDaysAgo = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000);
      // Planted directly: no route sets when a row last changed.
      await tx
        .update(schema.competitions)
        .set({ updatedAt: twoDaysAgo })
        .where(inArray(schema.competitions.id, [old.body.repost.id, named.body.repost.id]));

      const deleted = await purgeAbandonedUnnamedRepostDrafts(tx, new Date());

      expect(deleted).toBe(1);
      expect((await rowOf(tx, old.body.repost.id)).deletedAt).not.toBeNull();
      expect((await rowOf(tx, recent.body.repost.id)).deletedAt).toBeNull();
      expect((await rowOf(tx, named.body.repost.id)).deletedAt).toBeNull();
    });
  });

  it("saves a draft with only a Judul, in the house workspace, as the staff member", async () => {
    await inRollback(async (tx) => {
      const staffId = await stageStaff(tx);

      const created = await postDraft({});

      expect(created.status).toBe(201);
      const row = await rowOf(tx, created.body.repost.id);
      expect(row.channel).toBe("staff_repost");
      expect(row.status).toBe("draft");
      expect(row.institutionId).toBe(await houseWorkspaceIdOf(tx));
      expect(row.createdByUserId).toBe(staffId);
      expect(row.slug.length).toBeGreaterThan(2);
      const saved = await patchRepost(row.id, {});
      expect(saved.status).toBe(200);
      expect(await categoryRowsOf(tx, row.id)).toHaveLength(0);
    });
  });

  it("gives two drafts with the same title two different addresses", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const title = `Lomba Sama ${freshPart()}`;

      const first = await postDraft({ title });
      const second = await postDraft({ title });

      expect(first.status).toBe(201);
      expect(second.status).toBe(201);
      expect(first.body.repost.slug).not.toBe(second.body.repost.slug);
    });
  });

  it("defaults the source date to today in WIB", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const created = await postDraft({});

      const row = await rowOf(tx, created.body.repost.id);

      const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(
        new Date(),
      );
      expect(row.sourceTakenOn).toBe(today);
    });
  });

  it("replaces the contacts as a list, normalises the phone and refuses an eleventh contact", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const competitionId = (await postDraft({})).body.repost.id as string;

      const two = await patchRepost(competitionId, {
        contacts: [
          { name: "Sari", phone: "0812-3456-7890", roleLabel: "Panitia" },
          { name: "Budi", phone: null, roleLabel: null },
        ],
      });
      const phones = await tx
        .select({ phone: schema.competitionContacts.phone })
        .from(schema.competitionContacts)
        .where(eq(schema.competitionContacts.competitionId, competitionId));
      const one = await patchRepost(competitionId, { contacts: [{ name: "Sari" }] });
      const eleven = await patchRepost(competitionId, {
        contacts: Array.from({ length: 11 }, (_, index) => ({ name: `Kontak ${index}` })),
      });

      expect(two.status).toBe(200);
      expect(phones.map((row) => row.phone)).toHaveLength(2);
      expect(phones.map((row) => row.phone)).toContain("6281234567890");
      expect(phones.map((row) => row.phone)).toContain(null);
      expect(one.status).toBe(200);
      expect(await contactCountOf(tx, competitionId)).toBe(1);
      expect(eleven.status).toBe(400);
      expect(eleven.body.error.code).toBe("repost_invalid_value");
      expect(await contactCountOf(tx, competitionId)).toBe(1);
    });
  });

  it("writes one audit row for each create, edit, publish, takedown and draft delete", async () => {
    await inRollback(async (tx) => {
      const staffId = await stageStaff(tx);
      const house = await houseWorkspaceIdOf(tx);

      const publishedId = await createCompleteDraft(tx);
      await patchRepost(publishedId, { description: "Deskripsi singkat." });
      await publishRepost(publishedId);
      await takedownRepost(publishedId, { reason: "Penyelenggara minta turun lewat surel." });
      const draftId = (await postDraft({})).body.repost.id as string;
      await deleteRepost(draftId);

      const created = await auditRowsOf(tx, publishedId, REPOST_AUDIT_EVENTS.created);
      const updated = await auditRowsOf(tx, publishedId, REPOST_AUDIT_EVENTS.updated);
      const published = await auditRowsOf(tx, publishedId, REPOST_AUDIT_EVENTS.published);
      const takenDown = await auditRowsOf(tx, publishedId, REPOST_AUDIT_EVENTS.takenDown);
      const deleted = await auditRowsOf(tx, draftId, REPOST_AUDIT_EVENTS.draftDeleted);

      expect(created).toHaveLength(1);
      expect(updated.length).toBeGreaterThanOrEqual(1);
      expect(published).toHaveLength(1);
      expect(takenDown).toHaveLength(1);
      expect(deleted).toHaveLength(1);
      for (const audit of [...created, ...updated, ...published, ...takenDown, ...deleted]) {
        expect(audit.actorUserId).toBe(staffId);
        expect(audit.targetInstitutionId).toBe(house);
      }
      expect(takenDown[0]?.reason).toBe("Penyelenggara minta turun lewat surel.");
    });
  });

  it("records the cabang count change in the audit row only when the list changed", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const competitionId = await createCompleteDraft(tx);

      await patchRepost(competitionId, { categories: [completeCabang(), completeCabang()] });
      await patchRepost(competitionId, { categories: [completeCabang(), completeCabang()] });

      const updates = await auditRowsOf(tx, competitionId, REPOST_AUDIT_EVENTS.updated);
      const metadata = updates.map((audit) => audit.metadata as Record<string, unknown>);
      expect(metadata.filter((entry) => "cabang" in entry)).toEqual([
        expect.objectContaining({ cabang: { before: 1, after: 2 } }),
      ]);
    });
  });
});

// ── Cabang ───────────────────────────────────────────────────────────────────────────────────

describe.skipIf(skipWithoutDatabase)("the cabang of a repost (real database)", () => {
  it.each([0, 1, 3, 20])("keeps %i cabang in the order they were sent", async (count) => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const competitionId = (await postDraft({})).body.repost.id as string;
      const sent = Array.from({ length: count }, (_, index) =>
        completeCabang({ title: `Cabang ${index}` }),
      );

      const saved = await patchRepost(competitionId, { categories: sent });

      expect(saved.status).toBe(200);
      const stored = await loadRepostCategories(tx, competitionId);
      expect(stored.map((cabang) => cabang.title)).toEqual(sent.map((cabang) => cabang.title));
    });
  });

  it("refuses 21 cabang and keeps the cabang it had", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const competitionId = await createCompleteDraft(tx);

      const refused = await patchRepost(competitionId, {
        categories: Array.from({ length: 21 }, () => completeCabang()),
      });

      expect(refused.status).toBe(400);
      expect(refused.body.error.details.fields).toEqual(["categories"]);
      expect(await categoryRowsOf(tx, competitionId)).toHaveLength(1);
    });
  });

  it("a repost save never writes a group link row", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);

      const competitionId = await createCompleteDraft(tx, {
        categories: [
          completeCabang({
            groupLinks: [{ url: "https://chat.whatsapp.com/RepostUji", description: "Grup" }],
          }),
        ],
      });

      const categoryIds = (await categoryRowsOf(tx, competitionId)).map((cabang) => cabang.id);
      const linkRows = await tx
        .select()
        .from(schema.competitionCategoryGroupLinks)
        .where(inArray(schema.competitionCategoryGroupLinks.categoryId, categoryIds));
      expect(categoryIds).toHaveLength(1);
      expect(linkRows).toHaveLength(0);
    });
  });

  it("publishes with 1, 3 and 20 cabang and refuses to publish with none", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      for (const count of [1, 3, 20]) {
        const competitionId = await createCompleteDraft(tx, {
          categories: Array.from({ length: count }, (_, index) =>
            completeCabang({ title: `Cabang ${index}` }),
          ),
        });
        expect((await publishRepost(competitionId)).status).toBe(200);
        expect(await categoryRowsOf(tx, competitionId)).toHaveLength(count);
      }
      const empty = await createCompleteDraft(tx, { categories: [] });

      const refused = await publishRepost(empty);

      expect(refused.status).toBe(400);
      expect(refused.body.error.code).toBe("repost_publish_incomplete");
      expect(refused.body.error.details.fields).toEqual(["categories"]);
      expect((await rowOf(tx, empty)).status).toBe("draft");
    });
  });

  const BLANKED_CABANG_FIELDS: Array<[string, CabangBody]> = [
    ["title", { title: "" }],
    ["registrationEnd", { registrationEnd: null }],
    ["audience", { audience: [] }],
    ["feeState", { feeState: null }],
    ["topics", { topics: [] }],
  ];

  it.each(BLANKED_CABANG_FIELDS)(
    "refuses to publish when the first or the last cabang lacks %s",
    async (field, blanking) => {
      await inRollback(async (tx) => {
        await stageStaff(tx);
        for (const position of [0, 2]) {
          const categories = [completeCabang(), completeCabang(), completeCabang()];
          categories[position] = completeCabang(blanking);
          const competitionId = await createCompleteDraft(tx, { categories });

          const refused = await publishRepost(competitionId);

          expect(refused.status).toBe(400);
          expect(refused.body.error.code).toBe("repost_publish_incomplete");
          expect(refused.body.error.details.fields).toEqual([`categories.${position}.${field}`]);
          expect((await rowOf(tx, competitionId)).status).toBe("draft");
        }
      });
    },
  );

  it("refuses a sixth topic on save and keeps a draft with no topic", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const competitionId = (await postDraft({})).body.repost.id as string;

      const six = await patchRepost(competitionId, {
        categories: [
          completeCabang({ topics: ["design", "digital_art", "film", "essay", "debate", "quiz"] }),
        ],
      });
      const none = await patchRepost(competitionId, {
        categories: [completeCabang({ topics: [] })],
      });

      expect(six.status).toBe(400);
      expect(six.body.error.details.fields).toEqual(["categories.0.topics"]);
      expect(none.status).toBe(200);
    });
  });

  it("stores a date-only close as 23:59 WIB and a close with a time as that time", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const competitionId = (await postDraft({})).body.repost.id as string;

      await patchRepost(competitionId, {
        categories: [completeCabang({ registrationEnd: { date: "2027-03-10", time: null } })],
      });
      const [dateOnly] = await categoryRowsOf(tx, competitionId);
      await patchRepost(competitionId, {
        categories: [completeCabang({ registrationEnd: { date: "2027-03-10", time: "09:30" } })],
      });
      const [withTime] = await categoryRowsOf(tx, competitionId);

      expect(dateOnly?.registrationEndAt?.toISOString()).toBe("2027-03-10T16:59:00.000Z");
      expect(dateOnly?.registrationEndHasTime).toBe(false);
      expect(withTime?.registrationEndAt?.toISOString()).toBe("2027-03-10T02:30:00.000Z");
      expect(withTime?.registrationEndHasTime).toBe(true);
    });
  });

  it("stores a date-only submission deadline as 23:59 WIB", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const competitionId = (await postDraft({})).body.repost.id as string;

      await patchRepost(competitionId, {
        categories: [
          completeCabang({ submissionDeadline: { date: "2027-04-02", time: null } }),
          completeCabang({ submissionDeadline: { date: "2027-04-02", time: "18:00" } }),
        ],
      });

      const [dateOnly, withTime] = await categoryRowsOf(tx, competitionId);
      expect(dateOnly?.submissionDeadlineAt?.toISOString()).toBe("2027-04-02T16:59:00.000Z");
      expect(dateOnly?.submissionDeadlineHasTime).toBe(false);
      expect(withTime?.submissionDeadlineAt?.toISOString()).toBe("2027-04-02T11:00:00.000Z");
      expect(withTime?.submissionDeadlineHasTime).toBe(true);
    });
  });

  it("keeps the Lomba close equal to the latest cabang close, date-only", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const competitionId = await createCompleteDraft(tx, {
        categories: [
          completeCabang({ registrationEnd: { date: futureDate(20), time: null } }),
          completeCabang({ registrationEnd: { date: futureDate(30), time: null } }),
          completeCabang({ registrationEnd: { date: futureDate(10), time: null } }),
        ],
      });

      const stored = await rowOf(tx, competitionId);
      await publishRepost(competitionId);
      const afterPublish = await rowOf(tx, competitionId);
      await patchRepost(competitionId, {
        categories: [completeCabang({ registrationEnd: { date: futureDate(12), time: null } })],
      });
      const afterEdit = await rowOf(tx, competitionId);

      expect(stored.registrationEndAt?.toISOString()).toBe(`${futureDate(30)}T16:59:00.000Z`);
      expect(stored.registrationEndHasTime).toBe(false);
      expect(afterPublish.registrationEndAt?.toISOString()).toBe(
        stored.registrationEndAt?.toISOString(),
      );
      expect(afterEdit.registrationEndAt?.toISOString()).toBe(`${futureDate(12)}T16:59:00.000Z`);
    });
  });

  it("keeps the Lomba close equal to the latest cabang close, with a time", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const competitionId = await createCompleteDraft(tx, {
        categories: [
          completeCabang({ registrationEnd: { date: futureDate(30), time: "14:00" } }),
          completeCabang({ registrationEnd: { date: futureDate(20), time: null } }),
        ],
      });

      const stored = await rowOf(tx, competitionId);

      expect(stored.registrationEndAt?.toISOString()).toBe(`${futureDate(30)}T07:00:00.000Z`);
      expect(stored.registrationEndHasTime).toBe(true);
    });
  });

  it("clears the Lomba close when no cabang has one", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const competitionId = await createCompleteDraft(tx);

      await patchRepost(competitionId, { categories: [completeCabang({ registrationEnd: null })] });

      const row = await rowOf(tx, competitionId);
      expect(row.registrationEndAt).toBeNull();
      expect(row.registrationEndHasTime).toBeNull();
    });
  });

  it("keeps the first prize at or under the total and refuses a first prize above it", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const competitionId = (await postDraft({})).body.repost.id as string;

      const refused = await patchRepost(competitionId, {
        categories: [completeCabang({ prizeTotalAmount: 5000000, prizeFirstAmount: 6000000 })],
      });
      const accepted = await patchRepost(competitionId, {
        categories: [completeCabang({ prizeTotalAmount: 5000000, prizeFirstAmount: 2000000 })],
      });

      expect(refused.status).toBe(400);
      expect(refused.body.error.details.fields).toEqual(["categories.0.prizeFirstAmount"]);
      expect(accepted.status).toBe(200);
      const [stored] = await categoryRowsOf(tx, competitionId);
      expect(stored?.prizeTotalAmount).toBe(5000000);
      expect(stored?.prizeFirstAmount).toBe(2000000);
    });
  });

  describe("fee waves", () => {
    const stated = (waves: unknown, overrides: CabangBody = {}): CabangBody =>
      completeCabang({ feeState: "stated", feeBasis: "per_person", feeWaves: waves, ...overrides });

    it("stores a Berbayar cabang with two waves, the last until close, in order", async () => {
      await inRollback(async (tx) => {
        await stageStaff(tx);
        const competitionId = (await postDraft({})).body.repost.id as string;

        const saved = await patchRepost(competitionId, {
          categories: [
            stated([
              { amount: 50000, endsOn: futureDate(10) },
              { amount: 75000, endsOn: null },
            ]),
          ],
        });

        expect(saved.status).toBe(200);
        const [stored] = await loadRepostCategories(tx, competitionId);
        expect(stored?.feeWaves).toEqual([
          { amount: 50000, endsOn: futureDate(10) },
          { amount: 75000, endsOn: null },
        ]);
      });
    });

    it("refuses a Berbayar cabang with no wave", async () => {
      await inRollback(async (tx) => {
        await stageStaff(tx);
        const competitionId = (await postDraft({})).body.repost.id as string;

        const refused = await patchRepost(competitionId, { categories: [stated([])] });

        expect(refused.status).toBe(400);
        expect(refused.body.error.details.fields).toEqual(["categories.0.feeWaves"]);
      });
    });

    it("refuses two open-ended waves, naming the first", async () => {
      await inRollback(async (tx) => {
        await stageStaff(tx);
        const competitionId = (await postDraft({})).body.repost.id as string;

        const refused = await patchRepost(competitionId, {
          categories: [
            stated([
              { amount: 50000, endsOn: null },
              { amount: 75000, endsOn: null },
            ]),
          ],
        });

        expect(refused.status).toBe(400);
        expect(refused.body.error.details.fields).toEqual(["categories.0.feeWaves.0.endsOn"]);
      });
    });

    it("refuses waves whose end dates do not rise", async () => {
      await inRollback(async (tx) => {
        await stageStaff(tx);
        const competitionId = (await postDraft({})).body.repost.id as string;

        const refused = await patchRepost(competitionId, {
          categories: [
            completeCabang(),
            stated([
              { amount: 50000, endsOn: futureDate(10) },
              { amount: 75000, endsOn: futureDate(5) },
            ]),
          ],
        });

        expect(refused.status).toBe(400);
        expect(refused.body.error.details.fields).toEqual(["categories.1.feeWaves.1.endsOn"]);
      });
    });

    it("refuses a wave that ends after the close of its cabang", async () => {
      await inRollback(async (tx) => {
        await stageStaff(tx);
        const competitionId = (await postDraft({})).body.repost.id as string;

        const refused = await patchRepost(competitionId, {
          categories: [stated([{ amount: 50000, endsOn: futureDate(25) }])],
        });

        expect(refused.status).toBe(400);
        expect(refused.body.error.details.fields).toEqual(["categories.0.feeWaves.0.endsOn"]);
      });
    });
  });

  it("refuses an edit of a published repost that empties a required cabang field", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const competitionId = await createCompleteDraft(tx);
      await publishRepost(competitionId);
      const before = await loadRepostCategories(tx, competitionId);

      const refused = await patchRepost(competitionId, {
        categories: [completeCabang({ audience: [] })],
      });

      expect(refused.status).toBe(400);
      expect(refused.body.error.code).toBe("repost_publish_incomplete");
      expect(refused.body.error.details.fields).toEqual(["categories.0.audience"]);
      expect(await loadRepostCategories(tx, competitionId)).toEqual(before);
    });
  });

  it("lets a published repost change its cabang list and moves the Lomba close with it", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const competitionId = await createCompleteDraft(tx);
      await publishRepost(competitionId);

      const saved = await patchRepost(competitionId, {
        categories: [
          completeCabang({
            title: "Cabang A",
            registrationEnd: { date: futureDate(15), time: null },
          }),
          completeCabang({
            title: "Cabang B",
            registrationEnd: { date: futureDate(40), time: null },
          }),
        ],
      });

      expect(saved.status).toBe(200);
      const row = await rowOf(tx, competitionId);
      expect(row.status).toBe("published");
      expect(row.registrationEndAt?.toISOString()).toBe(`${futureDate(40)}T16:59:00.000Z`);
      expect(enqueueCompetitionSearchSync).toHaveBeenCalledWith({
        competitionId,
        action: "upsert",
      });
    });
  });
});

// ── Publish ──────────────────────────────────────────────────────────────────────────────────

const BLANKED_LOMBA_FIELDS: Array<[string, Record<string, unknown>]> = [
  ["title", { title: "Uji" }],
  ["sourcePlatform", { sourcePlatform: null }],
  ["originalPostUrl", { originalPostUrl: null }],
  ["sourceAccount", { sourceAccount: null }],
  ["sourceTakenOn", { sourceTakenOn: null }],
  ["registrationUrl", { registrationUrl: null }],
];

describe.skipIf(skipWithoutDatabase)("publishing a staff repost (real database)", () => {
  it("publishes a complete draft, stamps the time and asks for a search sync", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const competitionId = await createCompleteDraft(tx);

      const published = await publishRepost(competitionId);

      expect(published.status).toBe(200);
      const row = await rowOf(tx, competitionId);
      expect(row.status).toBe("published");
      expect(row.publishedAt).not.toBeNull();
      expect(enqueueCompetitionSearchSync).toHaveBeenCalledWith({
        competitionId,
        action: "upsert",
      });
    });
  });

  it.each(BLANKED_LOMBA_FIELDS)(
    "refuses to publish a draft that lacks %s",
    async (field, blanking) => {
      await inRollback(async (tx) => {
        await stageStaff(tx);
        const competitionId = await createCompleteDraft(tx);
        expect((await patchRepost(competitionId, blanking)).status).toBe(200);

        const refused = await publishRepost(competitionId);

        expect(refused.status).toBe(400);
        expect(refused.body.error.code).toBe("repost_publish_incomplete");
        expect(refused.body.error.details.fields).toContain(field);
        expect((await rowOf(tx, competitionId)).status).toBe("draft");
      });
    },
  );

  it("lets a WhatsApp source publish without an original post link", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const competitionId = await createCompleteDraft(tx, {
        sourcePlatform: "whatsapp",
        originalPostUrl: null,
      });

      const published = await publishRepost(competitionId);

      expect(published.status).toBe(200);
    });
  });

  it("refuses a close that has passed, with the text of the screen", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const competitionId = await createCompleteDraft(tx, {
        categories: [completeCabang({ registrationEnd: { date: "2020-01-15", time: null } })],
      });

      const refused = await publishRepost(competitionId);

      expect(refused.status).toBe(400);
      expect(refused.body.error.code).toBe("repost_registration_closed");
      expect(refused.body.error.message).toBe("Pendaftaran lomba ini sudah ditutup.");
      expect((await rowOf(tx, competitionId)).status).toBe("draft");
    });
  });

  it("refuses a published repost that would lose a required Lomba field", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const competitionId = await createCompleteDraft(tx);
      await publishRepost(competitionId);

      const refused = await patchRepost(competitionId, { sourceAccount: null });

      expect(refused.status).toBe(400);
      expect(refused.body.error.code).toBe("repost_publish_incomplete");
      expect(refused.body.error.details.fields).toEqual(["sourceAccount"]);
      expect((await rowOf(tx, competitionId)).sourceAccount).toBe("@himpunancontoh");
    });
  });

  it("refuses a second publish of the same repost", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const competitionId = await createCompleteDraft(tx);
      await publishRepost(competitionId);

      const second = await publishRepost(competitionId);

      expect(second.status).toBe(409);
      expect(second.body.error.code).toBe("repost_not_draft");
    });
  });
});

// ── Duplicate links ──────────────────────────────────────────────────────────────────────────

describe.skipIf(skipWithoutDatabase)("one live repost per link (real database)", () => {
  it("refuses a draft save of a link another live repost holds, with the address of that listing", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const suffix = freshPart();
      const firstId = await createCompleteDraft(tx, {
        originalPostUrl: `https://www.instagram.com/p/${suffix}/?utm_source=ig_web`,
      });
      await publishRepost(firstId);
      const secondId = (await postDraft({})).body.repost.id as string;

      const refused = await patchRepost(secondId, {
        originalPostUrl: `http://instagram.com/p/${suffix}?igsh=abc`,
      });

      expect(refused.status).toBe(409);
      expect(refused.body.error.code).toBe("repost_link_exists");
      expect(refused.body.error.message).toBe("Lomba ini sudah ada di Lombakita.");
      const first = await rowOf(tx, firstId);
      expect(refused.body.error.details.listingPath).toBe(`/competitions/info-lomba/${first.slug}`);
      expect((await rowOf(tx, secondId)).originalPostUrl).toBeNull();
    });
  });

  it("saves a draft whose link another draft holds", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const suffix = freshPart();
      const firstId = await createCompleteDraft(tx, {
        registrationUrl: `https://lomba.example/daftar/${suffix}`,
      });
      const secondId = (await postDraft({})).body.repost.id as string;

      const saved = await patchRepost(secondId, {
        registrationUrl: `https://lomba.example/daftar/${suffix}/`,
      });

      expect(saved.status).toBe(200);
      const first = await rowOf(tx, firstId);
      const second = await rowOf(tx, secondId);
      expect(first.registrationUrlKey).toBe(`lomba.example/daftar/${suffix}`);
      expect(second.registrationUrlKey).toBe(first.registrationUrlKey);
    });
  });

  it("refuses the second publish of two drafts with the same link, with the first listing's address", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const link = `https://lomba.example/daftar/${freshPart()}`;
      const firstId = await createCompleteDraft(tx, { registrationUrl: link });
      const secondId = await createCompleteDraft(tx, { registrationUrl: link });
      const firstPublish = await publishRepost(firstId);

      const refused = await publishRepost(secondId);

      expect(firstPublish.status).toBe(200);
      expect(refused.status).toBe(409);
      expect(refused.body.error.code).toBe("repost_link_exists");
      const first = await rowOf(tx, firstId);
      expect(refused.body.error.details.listingPath).toBe(`/competitions/info-lomba/${first.slug}`);
      expect((await rowOf(tx, secondId)).status).toBe("draft");
    });
  });

  it("refuses the cross-column case on save: an original link equal to another registration link", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const suffix = freshPart();
      const firstId = await createCompleteDraft(tx, {
        registrationUrl: `https://lomba.example/daftar/${suffix}`,
      });
      await publishRepost(firstId);
      const secondId = (await postDraft({})).body.repost.id as string;

      const refused = await patchRepost(secondId, {
        originalPostUrl: `https://lomba.example/daftar/${suffix}`,
      });

      expect(refused.status).toBe(409);
      expect(refused.body.error.code).toBe("repost_link_exists");
    });
  });

  it("frees the link of a deleted draft", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const suffix = freshPart();
      const link = `https://lomba.example/daftar/${suffix}`;
      const firstId = (await postDraft({ registrationUrl: link })).body.repost.id as string;
      await deleteRepost(firstId);

      const second = await postDraft({ registrationUrl: link });

      expect(second.status).toBe(201);
    });
  });

  it("refuses the publish of a draft whose link another listing holds in the other column", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const suffix = freshPart();
      const heldKey = `lomba.example/daftar/${suffix}`;
      await plantPublishedRepost(tx, {
        originalKey: heldKey,
        registrationKey: `lomba.example/lain/${suffix}`,
      });
      // Planted directly: the draft holds, in its registration column, the key a listing holds in its
      // original column. The two indexes do not see it, and a save refuses it, so only the publish
      // check stands between this draft and a second listing of the same post.
      const draftId = await createCompleteDraft(tx);
      await tx
        .update(schema.competitions)
        .set({ registrationUrl: `https://${heldKey}`, registrationUrlKey: heldKey })
        .where(eq(schema.competitions.id, draftId));

      const refused = await publishRepost(draftId);

      expect(refused.status).toBe(409);
      expect(refused.body.error.code).toBe("repost_link_exists");
      expect(refused.body.error.details.listingPath).toMatch(/^\/competitions\/info-lomba\//);
      expect((await rowOf(tx, draftId)).status).toBe("draft");
    });
  });

  it("refuses with repost_link_removed when the holder was removed, and passes after the poster's own takedown or a staff release", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const suffix = freshPart();
      const heldKey = `instagram.com/p/${suffix}`;
      const holderId = await plantPublishedRepost(tx, {
        originalKey: heldKey,
        registrationKey: `lomba.example/lain/${suffix}`,
      });
      const draftId = await createCompleteDraft(tx);
      // Planted directly: same cross-column draft as above.
      await tx
        .update(schema.competitions)
        .set({ registrationUrl: `https://${heldKey}`, registrationUrlKey: heldKey })
        .where(eq(schema.competitions.id, draftId));

      // Planted directly: no takedown request or release service exists yet.
      await tx
        .update(schema.competitions)
        .set({ takenDownAt: new Date(), takenDownKind: "organizer_request", takenDownReason: "x" })
        .where(eq(schema.competitions.id, holderId));
      const removed = await publishRepost(draftId);

      await tx
        .update(schema.competitions)
        .set({ linksReleasedAt: new Date() })
        .where(eq(schema.competitions.id, holderId));
      const afterRelease = await publishRepost(draftId);

      expect(removed.status).toBe(409);
      expect(removed.body.error.code).toBe("repost_link_removed");
      expect(removed.body.error.message).toBe(
        "Tautan ini pernah diturunkan atas permintaan penyelenggara.",
      );
      expect(removed.body.error.details).toEqual({ reason: "organizer_request" });
      expect(afterRelease.status).toBe(200);
    });
  });

  it.each([
    {
      reason: "open_request",
      claimed: true,
      requested: true,
      sentence:
        "Tautan ini sudah dipakai info lomba yang sedang diminta penyelenggaranya untuk diturunkan.",
    },
    {
      reason: "claimed",
      claimed: true,
      requested: false,
      sentence: "Tautan ini sudah dipakai info lomba yang sudah diklaim penyelenggaranya.",
    },
    {
      reason: "staff",
      claimed: false,
      requested: false,
      sentence: "Tautan ini sudah dipakai info lomba yang diturunkan tim Lombakita.",
    },
  ])(
    "names the reason $reason of a removed link beside its sentence",
    async ({ reason, claimed, requested, sentence }) => {
      await inRollback(async (tx) => {
        await stageStaff(tx);
        const suffix = freshPart();
        const heldKey = `instagram.com/p/${suffix}`;
        const holderId = await plantPublishedRepost(tx, {
          originalKey: heldKey,
          registrationKey: `lomba.example/lain/${suffix}`,
        });
        const draftId = await createCompleteDraft(tx);
        // Planted directly: a draft that holds the link of another repost.
        await tx
          .update(schema.competitions)
          .set({ registrationUrl: `https://${heldKey}`, registrationUrlKey: heldKey })
          .where(eq(schema.competitions.id, draftId));
        // Planted directly: the guard reads these columns whatever path wrote them.
        await tx
          .update(schema.competitions)
          .set({
            takenDownAt: new Date(),
            takenDownKind: "staff",
            takenDownReason: "x",
            claimedAt: claimed ? new Date() : null,
          })
          .where(eq(schema.competitions.id, holderId));
        if (requested) {
          await tx.insert(schema.repostTakedownRequests).values({
            competitionId: holderId,
            requesterEmail: "penyelenggara@contoh.test",
            reason: "x",
            scope: "whole_listing",
          });
        }

        const refused = await publishRepost(draftId);

        expect(refused.status).toBe(409);
        expect(refused.body.error).toEqual({
          code: "repost_link_removed",
          message: sentence,
          details: { reason },
        });
      });
    },
  );

  it("passes after the poster's own takedown of a manual repost", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const suffix = freshPart();
      const heldKey = `instagram.com/p/${suffix}`;
      const posterId = await seedUser(tx, "poster", "candidate");
      const holderId = await plantPublishedRepost(tx, {
        channel: "manual_repost",
        posterId,
        originalKey: heldKey,
        registrationKey: `lomba.example/lain/${suffix}`,
      });
      const draftId = await createCompleteDraft(tx);
      await tx
        .update(schema.competitions)
        .set({ registrationUrl: `https://${heldKey}`, registrationUrlKey: heldKey })
        .where(eq(schema.competitions.id, draftId));
      // Planted directly: no poster takedown service exists yet.
      await tx
        .update(schema.competitions)
        .set({ takenDownAt: new Date(), takenDownKind: "poster", takenDownReason: "x" })
        .where(eq(schema.competitions.id, holderId));

      const published = await publishRepost(draftId);

      expect(published.status).toBe(200);
    });
  });

  it("recognises the unique-index refusal of the database as a link refusal", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const suffix = freshPart();
      const key = `lomba.example/daftar/${suffix}`;
      await plantPublishedRepost(tx, {
        originalKey: `instagram.com/p/${suffix}`,
        registrationKey: key,
      });

      let refusal: unknown = null;
      try {
        await tx.transaction(async (inner) => {
          await plantPublishedRepost(inner, {
            originalKey: `instagram.com/p/kembar-${suffix}`,
            registrationKey: key,
          });
        });
      } catch (error) {
        refusal = error;
      }

      expect(refusal).not.toBeNull();
      expect(isRepostLinkUniqueViolation(refusal)).toBe(true);
    });
  });
});

// ── Takedown and delete ──────────────────────────────────────────────────────────────────────

describe.skipIf(skipWithoutDatabase)(
  "taking a staff repost down and deleting a draft (real database)",
  () => {
    it("takes a published repost down as staff, leaves no contact row and asks the search to drop it", async () => {
      await inRollback(async (tx) => {
        const staffId = await stageStaff(tx);
        const competitionId = await createCompleteDraft(tx);
        await patchRepost(competitionId, {
          contacts: [{ name: "Sari", phone: "081234567890", roleLabel: "Panitia" }],
        });
        await publishRepost(competitionId);
        expect(await contactCountOf(tx, competitionId)).toBe(1);

        const taken = await takedownRepost(competitionId, {
          reason: "Lomba dibatalkan penyelenggara.",
        });

        expect(taken.status).toBe(200);
        const row = await rowOf(tx, competitionId);
        expect(row.takenDownAt).not.toBeNull();
        expect(row.takenDownKind).toBe("staff");
        expect(row.takenDownReason).toBe("Lomba dibatalkan penyelenggara.");
        expect(row.takenDownByUserId).toBe(staffId);
        expect(await contactCountOf(tx, competitionId)).toBe(0);
        expect(enqueueCompetitionSearchSync).toHaveBeenCalledWith({
          competitionId,
          action: "remove",
        });
      });
    });

    it("needs a reason, refuses a draft and refuses a second takedown", async () => {
      await inRollback(async (tx) => {
        await stageStaff(tx);
        const competitionId = await createCompleteDraft(tx);

        const onDraft = await takedownRepost(competitionId, { reason: "Alasan." });
        await publishRepost(competitionId);
        const noReason = await takedownRepost(competitionId, { reason: "  " });
        const first = await takedownRepost(competitionId, { reason: "Alasan." });
        const second = await takedownRepost(competitionId, { reason: "Alasan lagi." });

        expect(onDraft.body.error.code).toBe("repost_not_published");
        expect(noReason.status).toBe(400);
        expect(noReason.body.error.details.fields).toEqual(["reason"]);
        expect(first.status).toBe(200);
        expect(second.status).toBe(409);
        expect(second.body.error.code).toBe("repost_already_taken_down");
      });
    });

    it("frees the link of a staff takedown for a new repost", async () => {
      await inRollback(async (tx) => {
        const staffId = await stageStaff(tx);
        const suffix = freshPart();
        const link = `https://instagram.com/p/${suffix}`;
        const competitionId = await createCompleteDraft(tx, { originalPostUrl: link });
        await publishRepost(competitionId);
        await takedownRepost(competitionId, { reason: "Diminta penyelenggara." });
        const secondId = (await postDraft({})).body.repost.id as string;

        const saved = await patchRepost(secondId, { originalPostUrl: link });

        expect(saved.status).toBe(200);
        const row = await rowOf(tx, competitionId);
        expect(row.takenDownKind).toBe("staff");
        expect(row.linksReleasedAt).not.toBeNull();
        expect(row.linksReleasedByUserId).toBe(staffId);
        const [audit] = await auditRowsOf(tx, competitionId, REPOST_AUDIT_EVENTS.takenDown);
        expect((audit?.metadata as { linksReleased?: boolean }).linksReleased).toBe(true);
      });
    });

    it("a staff repost takedown with an open organiser request keeps the links and leaves the request open", async () => {
      await inRollback(async (tx) => {
        await stageStaff(tx);
        const suffix = freshPart();
        const link = `https://instagram.com/p/${suffix}`;
        const competitionId = await createCompleteDraft(tx, { originalPostUrl: link });
        await publishRepost(competitionId);
        const filed = await reply(
          await requestTakedownRoute(
            new Request("http://localhost/api/v1/reposts/request", {
              method: "POST",
              headers: { "content-type": "application/json", "x-forwarded-for": "198.51.100.9" },
              body: JSON.stringify({
                requesterEmail: "penyelenggara.nyata@contoh.test",
                reason: "Kami penyelenggara asli dan tidak mengizinkan unggahan ulang ini.",
                scope: "whole_listing",
              }),
            }),
            paramsOf(competitionId),
          ),
        );
        expect(filed.status).toBe(201);
        const requestId = (filed.body as unknown as { id: string }).id;

        const taken = await takedownRepost(competitionId, { reason: "Diminta penyelenggara." });
        const secondId = (await postDraft({})).body.repost.id as string;
        const refused = await patchRepost(secondId, { originalPostUrl: link });

        expect(taken.status).toBe(200);
        const row = await rowOf(tx, competitionId);
        expect(row.takenDownKind).toBe("staff");
        expect(row.linksReleasedAt).toBeNull();
        const [request] = await tx
          .select()
          .from(schema.repostTakedownRequests)
          .where(eq(schema.repostTakedownRequests.id, requestId));
        expect(request?.status).toBe("open");
        const [audit] = await auditRowsOf(tx, competitionId, REPOST_AUDIT_EVENTS.takenDown);
        expect(audit?.metadata).toMatchObject({ kind: "staff", linksReleased: false });
        expect(refused.status).toBe(409);
        expect(refused.body.error.code).toBe("repost_link_removed");
        const restored = await reply(
          await restoreRoute(jsonRequest("POST"), paramsOf(competitionId)),
        );
        expect(restored.status).toBe(200);
        expect((await rowOf(tx, competitionId)).takenDownAt).toBeNull();
      });
    });

    it("a staff repost takedown of a claimed repost is refused and writes nothing", async () => {
      await inRollback(async (tx) => {
        const staffId = await stageStaff(tx);
        const link = `https://instagram.com/p/${freshPart()}`;
        const competitionId = await createCompleteDraft(tx, {
          originalPostUrl: link,
          organizerWebsiteUrl: `https://${CLAIMANT_DOMAIN}`,
        });
        await publishRepost(competitionId);
        const claimant = await seedClaimantWithWorkspace(tx);
        routeState.actorUserId = claimant.userId;
        routeState.actorRole = "candidate";
        const claimed = await reply(
          await claimRoute(
            new Request("http://localhost/api/v1/reposts/claims", {
              method: "POST",
              headers: {
                "content-type": "application/json",
                "x-expected-user-id": claimant.userId,
              },
              body: JSON.stringify({
                method: "organization_email",
                claimAction: "move",
                targetInstitutionId: claimant.workspaceId,
              }),
            }),
            paramsOf(competitionId),
          ),
        );
        expect((claimed.body as unknown as { outcome: string }).outcome).toBe("moved");
        routeState.actorUserId = staffId;
        routeState.actorRole = "platform_ops";

        const taken = await takedownRepost(competitionId, { reason: "Setelah klaim." });

        // A claimed repost is the organiser's, so the staff route refuses before any takedown is
        // written and the links stay held.
        expect(taken.status).toBe(409);
        expect(taken.body.error.code).toBe("repost_claimed");
        const row = await rowOf(tx, competitionId);
        expect(row.takenDownAt).toBeNull();
        expect(row.linksReleasedAt).toBeNull();
      });
    });

    it("refuses an edit and every image change of a taken-down repost", async () => {
      await inRollback(async (tx) => {
        await stageStaff(tx);
        const competitionId = await createCompleteDraft(tx);
        const imageId = await uploadAndAttachImage(competitionId);
        await publishRepost(competitionId);
        await takedownRepost(competitionId, { reason: "Diminta penyelenggara." });
        const objectKey = storeImageObject(competitionId);

        const replies = [
          await patchRepost(competitionId, {
            contacts: [{ name: "Sari", phone: null, roleLabel: null }],
          }),
          await requestImageUrl(competitionId, { mimeType: "image/png", sizeBytes: 1000 }),
          await attachImage(competitionId, objectKey),
          await reorderImages(competitionId, [imageId]),
          await removeImage(competitionId, imageId),
        ];

        for (const refused of replies) {
          expect(refused.status).toBe(409);
          expect(refused.body.error.code).toBe("repost_already_taken_down");
        }
        expect(await contactCountOf(tx, competitionId)).toBe(0);
        expect(await imageRowsOf(tx, competitionId)).toHaveLength(1);
        expect(routeState.deletedKeys).toEqual([]);
      });
    });

    it("deletes a draft and refuses to delete a published repost", async () => {
      await inRollback(async (tx) => {
        await stageStaff(tx);
        const draftId = await createCompleteDraft(tx);
        const publishedId = await createCompleteDraft(tx);
        await publishRepost(publishedId);

        const deleted = await deleteRepost(draftId);
        const refused = await deleteRepost(publishedId);
        const again = await deleteRepost(draftId);

        expect(deleted.status).toBe(200);
        expect((await rowOf(tx, draftId)).deletedAt).not.toBeNull();
        expect(refused.status).toBe(409);
        expect(refused.body.error.code).toBe("repost_not_draft");
        expect((await rowOf(tx, publishedId)).deletedAt).toBeNull();
        expect(again.status).toBe(404);
      });
    });
  },
);

// ── Images ───────────────────────────────────────────────────────────────────────────────────

describe.skipIf(skipWithoutDatabase)("the images of a repost (real database)", () => {
  it("answers an upload request with an address under the repost prefix and writes no row", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const competitionId = (await postDraft({})).body.repost.id as string;

      const grant = await requestImageUrl(competitionId, {
        mimeType: "image/webp",
        sizeBytes: 3 * 1024 * 1024,
      });
      const wrongType = await requestImageUrl(competitionId, {
        mimeType: "application/pdf",
        sizeBytes: 1000,
      });
      const tooBig = await requestImageUrl(competitionId, {
        mimeType: "image/png",
        sizeBytes: 8 * 1024 * 1024 + 1,
      });

      expect(grant.status).toBe(201);
      expect(grant.body.fileKey.startsWith(`repost-posters/${competitionId}/`)).toBe(true);
      expect(grant.body.fileKey.endsWith(".webp")).toBe(true);
      expect(grant.body.uploadUrl).toContain(grant.body.fileKey);
      expect(wrongType.status).toBe(400);
      expect(wrongType.body.error.details.fields).toEqual(["mimeType"]);
      expect(tooBig.status).toBe(400);
      expect(tooBig.body.error.details.fields).toEqual(["sizeBytes"]);
      expect(await imageRowsOf(tx, competitionId)).toHaveLength(0);
    });
  });

  it("attaches ten images in order, shows each a preview and refuses an eleventh grant and attach", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const competitionId = (await postDraft({})).body.repost.id as string;

      const ids: string[] = [];
      for (let index = 0; index < 10; index += 1) {
        ids.push(await uploadAndAttachImage(competitionId));
      }
      const eleventhGrant = await requestImageUrl(competitionId, {
        mimeType: "image/png",
        sizeBytes: 1000,
      });
      const eleventhAttach = await attachImage(competitionId, storeImageObject(competitionId));

      const rows = await imageRowsOf(tx, competitionId);
      expect(rows.map((row) => row.id)).toEqual(ids);
      expect(rows.map((row) => row.position)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
      expect(eleventhGrant.status).toBe(409);
      expect(eleventhGrant.body.error.code).toBe("repost_image_limit");
      expect(eleventhAttach.status).toBe(409);
      expect(eleventhAttach.body.error.code).toBe("repost_image_limit");
      expect(rows).toHaveLength(10);
    });
  });

  it("returns a preview address with the attached image", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const competitionId = (await postDraft({})).body.repost.id as string;
      const fileKey = storeImageObject(competitionId);

      const attached = await attachImage(competitionId, fileKey);

      expect(attached.status).toBe(201);
      expect(attached.body.image.position).toBe(0);
      expect(attached.body.image.previewUrl).toContain(fileKey);
    });
  });

  it("refuses a key under another repost's prefix, a key with no object and an object that is not an image", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const competitionId = (await postDraft({})).body.repost.id as string;
      const otherId = randomUUID();
      const foreignKey = storeImageObject(otherId);
      const traversal = `repost-posters/${competitionId}/../${otherId}/x.png`;
      routeState.storedObjects.set(traversal, { sizeBytes: 10, contentType: "image/png" });
      const missingKey = `repost-posters/${competitionId}/${randomUUID()}.png`;
      const pdfKey = storeImageObject(competitionId, { contentType: "application/pdf" });
      const hugeKey = storeImageObject(competitionId, { sizeBytes: 8 * 1024 * 1024 + 1 });

      const replies = [
        await attachImage(competitionId, foreignKey),
        await attachImage(competitionId, traversal),
        await attachImage(competitionId, missingKey),
        await attachImage(competitionId, pdfKey),
        await attachImage(competitionId, hugeKey),
        await attachImage(competitionId, 42),
      ];

      for (const refused of replies) {
        expect(refused.status).toBe(400);
        expect(refused.body.error.code).toBe("repost_invalid_value");
        expect(refused.body.error.details.fields).toEqual(["fileKey"]);
      }
      expect(await imageRowsOf(tx, competitionId)).toHaveLength(0);
    });
  });

  it("refuses to attach the same object twice", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const competitionId = (await postDraft({})).body.repost.id as string;
      const fileKey = storeImageObject(competitionId);

      const first = await attachImage(competitionId, fileKey);
      const second = await attachImage(competitionId, fileKey);

      expect(first.status).toBe(201);
      expect(second.status).toBe(400);
      expect(second.body.error.details.fields).toEqual(["fileKey"]);
      expect(await imageRowsOf(tx, competitionId)).toHaveLength(1);
    });
  });

  it("reorders the images under the same ids and refuses a list that does not name each once", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const competitionId = (await postDraft({})).body.repost.id as string;
      const first = await uploadAndAttachImage(competitionId);
      const second = await uploadAndAttachImage(competitionId);
      const third = await uploadAndAttachImage(competitionId);

      const reordered = await reorderImages(competitionId, [third, first, second]);
      const missing = await reorderImages(competitionId, [first, second]);
      const duplicated = await reorderImages(competitionId, [first, first, second]);
      const unknown = await reorderImages(competitionId, [first, second, randomUUID()]);

      expect(reordered.status).toBe(200);
      expect(reordered.body.images.map((image) => image.id)).toEqual([third, first, second]);
      expect((await imageRowsOf(tx, competitionId)).map((row) => row.id)).toEqual([
        third,
        first,
        second,
      ]);
      for (const refused of [missing, duplicated, unknown]) {
        expect(refused.status).toBe(400);
        expect(refused.body.error.details.fields).toEqual(["imageIds"]);
      }
      expect((await imageRowsOf(tx, competitionId)).map((row) => row.id)).toEqual([
        third,
        first,
        second,
      ]);
    });
  });

  it("removes an image, closes the gap, deletes the stored object and refuses an unknown image", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const competitionId = (await postDraft({})).body.repost.id as string;
      const first = await uploadAndAttachImage(competitionId);
      const second = await uploadAndAttachImage(competitionId);
      const third = await uploadAndAttachImage(competitionId);
      const [firstRow] = await imageRowsOf(tx, competitionId);

      const removed = await removeImage(competitionId, first);
      const unknown = await removeImage(competitionId, randomUUID());

      expect(removed.status).toBe(200);
      const rows = await imageRowsOf(tx, competitionId);
      expect(rows.map((row) => row.id)).toEqual([second, third]);
      expect(rows.map((row) => row.position)).toEqual([0, 1]);
      expect(routeState.deletedKeys).toEqual([firstRow?.r2Key]);
      expect(unknown.status).toBe(404);
      expect(unknown.body.error.code).toBe("repost_image_not_found");
    });
  });

  it("writes one audit row for each attach, reorder and remove", async () => {
    await inRollback(async (tx) => {
      const staffId = await stageStaff(tx);
      const competitionId = (await postDraft({})).body.repost.id as string;
      const first = await uploadAndAttachImage(competitionId);
      const second = await uploadAndAttachImage(competitionId);
      await reorderImages(competitionId, [second, first]);
      await removeImage(competitionId, first);

      const attached = await auditRowsOf(tx, competitionId, REPOST_AUDIT_EVENTS.imageAttached);
      const reordered = await auditRowsOf(tx, competitionId, REPOST_AUDIT_EVENTS.imagesReordered);
      const removed = await auditRowsOf(tx, competitionId, REPOST_AUDIT_EVENTS.imageRemoved);

      expect(attached).toHaveLength(2);
      expect(reordered).toHaveLength(1);
      expect(removed).toHaveLength(1);
      for (const audit of [...attached, ...reordered, ...removed]) {
        expect(audit.actorUserId).toBe(staffId);
      }
    });
  });

  it("lets a published repost keep and change its images", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const competitionId = await createCompleteDraft(tx);
      await publishRepost(competitionId);

      const imageId = await uploadAndAttachImage(competitionId);
      const removed = await removeImage(competitionId, imageId);

      expect(removed.status).toBe(200);
      expect((await rowOf(tx, competitionId)).status).toBe("published");
    });
  });
});

describe.skipIf(skipWithoutDatabase)("who took a repost down (real database)", () => {
  it("reads the name of the person who took a repost down, the username without a name, and null for none", async () => {
    await inRollback(async (tx) => {
      const staffId = await stageStaff(tx);
      await tx.update(schema.users).set({ name: "Rina Staf" }).where(eq(schema.users.id, staffId));
      const competitionId = await createCompleteDraft(tx);
      await publishRepost(competitionId);
      const taken = await takedownRepost(competitionId, { reason: "Lomba dibatalkan." });
      expect(taken.status).toBe(200);
      const takenDownBy = (await rowOf(tx, competitionId)).takenDownByUserId!;

      const withName = await getTakedownActorName(takenDownBy, tx);
      await tx.update(schema.users).set({ name: null }).where(eq(schema.users.id, staffId));
      const withoutName = await getTakedownActorName(takenDownBy, tx);
      const [staff] = await tx
        .select({ username: schema.users.username })
        .from(schema.users)
        .where(eq(schema.users.id, staffId));
      const unknown = await getTakedownActorName(randomUUID(), tx);

      expect({ withName, withoutName, unknown }).toEqual({
        withName: "Rina Staf",
        withoutName: staff!.username,
        unknown: null,
      });
    });
  });
});

// ── The not-stated flags and the awards date ─────────────────────────────────────────────────

const topicRowsOfCabang = (tx: Database, cabangId: string) =>
  tx
    .select()
    .from(schema.competitionCategoryTopics)
    .where(eq(schema.competitionCategoryTopics.categoryId, cabangId))
    .orderBy(asc(schema.competitionCategoryTopics.position));

const NOT_STATED_CABANG: CabangBody = {
  audience: [],
  topics: [],
  audienceNotStated: true,
  topicsNotStated: true,
};

const onlyCabangOf = async (tx: Database, competitionId: string) => {
  const rows = await categoryRowsOf(tx, competitionId);
  expect(rows).toHaveLength(1);
  return rows[0]!;
};

const wibMidnightOf = (date: string): Date => new Date(`${date}T00:00:00+07:00`);

describe.skipIf(skipWithoutDatabase)(
  "the not-stated flags of a repost cabang (real database)",
  () => {
    it("publishes a cabang marked not stated and refuses the same cabang unmarked", async () => {
      await inRollback(async (tx) => {
        await stageStaff(tx);
        const markedId = await createCompleteDraft(tx, {
          categories: [completeCabang(NOT_STATED_CABANG)],
        });
        const unmarkedId = await createCompleteDraft(tx, {
          categories: [completeCabang({ audience: [], topics: [] })],
        });

        const published = await publishRepost(markedId);
        const refused = await publishRepost(unmarkedId);

        const markedCabang = await onlyCabangOf(tx, markedId);
        expect(published.status).toBe(200);
        expect((await rowOf(tx, markedId)).status).toBe("published");
        expect(markedCabang.audience).toBeNull();
        expect(markedCabang.audienceNotStated).toBe(true);
        expect(markedCabang.topicsNotStated).toBe(true);
        expect(await topicRowsOfCabang(tx, markedCabang.id)).toHaveLength(0);
        expect(refused.status).toBe(400);
        expect(refused.body.error.code).toBe("repost_publish_incomplete");
        expect(refused.body.error.details.fields).toEqual([
          "categories.0.audience",
          "categories.0.topics",
        ]);
        expect((await rowOf(tx, unmarkedId)).status).toBe("draft");
      });
    });

    it("lets each flag stand only for its own field", async () => {
      await inRollback(async (tx) => {
        await stageStaff(tx);
        const audienceOnlyId = await createCompleteDraft(tx, {
          categories: [completeCabang({ audience: [], audienceNotStated: true })],
        });
        const topicsOnlyId = await createCompleteDraft(tx, {
          categories: [completeCabang({ topics: [], topicsNotStated: true })],
        });
        const topicFlagForAudienceId = await createCompleteDraft(tx, {
          categories: [completeCabang({ audience: [], topics: [], topicsNotStated: true })],
        });
        const audienceFlagForTopicsId = await createCompleteDraft(tx, {
          categories: [completeCabang({ audience: [], topics: [], audienceNotStated: true })],
        });

        expect((await publishRepost(audienceOnlyId)).status).toBe(200);
        expect((await publishRepost(topicsOnlyId)).status).toBe(200);
        const missingAudience = await publishRepost(topicFlagForAudienceId);
        const missingTopics = await publishRepost(audienceFlagForTopicsId);

        expect(missingAudience.status).toBe(400);
        expect(missingAudience.body.error.details.fields).toEqual(["categories.0.audience"]);
        expect((await rowOf(tx, topicFlagForAudienceId)).status).toBe("draft");
        expect(missingTopics.status).toBe(400);
        expect(missingTopics.body.error.details.fields).toEqual(["categories.0.topics"]);
        expect((await rowOf(tx, audienceFlagForTopicsId)).status).toBe("draft");
      });
    });

    it("refuses a not-stated flag beside a picked audience or topic and changes nothing, and saves a flag alone", async () => {
      await inRollback(async (tx) => {
        await stageStaff(tx);
        const competitionId = await createCompleteDraft(tx);

        const besideAudience = await patchRepost(competitionId, {
          categories: [completeCabang({ audienceNotStated: true })],
        });
        const besideTopics = await patchRepost(competitionId, {
          categories: [completeCabang({ topicsNotStated: true })],
        });

        const untouched = await onlyCabangOf(tx, competitionId);
        expect(besideAudience.status).toBe(400);
        expect(besideAudience.body.error.code).toBe("repost_invalid_value");
        expect(besideAudience.body.error.message).toBe(
          "Pilih audiens atau Tidak disebut, bukan keduanya.",
        );
        expect(besideAudience.body.error.details.fields).toEqual(["categories.0.audience"]);
        expect(besideTopics.status).toBe(400);
        expect(besideTopics.body.error.code).toBe("repost_invalid_value");
        expect(besideTopics.body.error.message).toBe(
          "Pilih topik atau Tidak disebut, bukan keduanya.",
        );
        expect(besideTopics.body.error.details.fields).toEqual(["categories.0.topics"]);
        expect(untouched.audience).toEqual(["umum"]);
        expect(untouched.audienceNotStated).toBe(false);
        expect(untouched.topicsNotStated).toBe(false);
        const topicRows = await topicRowsOfCabang(tx, untouched.id);
        expect(topicRows.map((row) => row.topic)).toEqual(["design", "digital_art"]);

        const flagAlone = await patchRepost(competitionId, {
          categories: [completeCabang({ audience: [], audienceNotStated: true })],
        });

        const saved = await onlyCabangOf(tx, competitionId);
        expect(flagAlone.status).toBe(200);
        expect(saved.audience).toBeNull();
        expect(saved.audienceNotStated).toBe(true);
      });
    });

    it("refuses a not-stated flag that is not true or false, and reads a missing one as false", async () => {
      await inRollback(async (tx) => {
        await stageStaff(tx);
        const competitionId = await createCompleteDraft(tx);

        const audienceFlagText = await patchRepost(competitionId, {
          categories: [completeCabang({ audience: [], audienceNotStated: "ya" })],
        });
        const topicsFlagNull = await patchRepost(competitionId, {
          categories: [completeCabang({ topics: [], topicsNotStated: null })],
        });

        const untouched = await onlyCabangOf(tx, competitionId);
        expect(audienceFlagText.status).toBe(400);
        expect(audienceFlagText.body.error.code).toBe("repost_invalid_value");
        expect(audienceFlagText.body.error.message).toBe("Audiens tidak valid.");
        expect(audienceFlagText.body.error.details.fields).toEqual(["categories.0.audience"]);
        expect(topicsFlagNull.status).toBe(400);
        expect(topicsFlagNull.body.error.message).toBe("Topik tidak valid.");
        expect(topicsFlagNull.body.error.details.fields).toEqual(["categories.0.topics"]);
        expect(untouched.audienceNotStated).toBe(false);
        expect(untouched.topicsNotStated).toBe(false);

        const flagFalse = await patchRepost(competitionId, {
          categories: [completeCabang({ audienceNotStated: false })],
        });
        const afterFalse = await onlyCabangOf(tx, competitionId);
        const flagMissing = await patchRepost(competitionId, { categories: [completeCabang()] });
        const afterMissing = await onlyCabangOf(tx, competitionId);

        expect(flagFalse.status).toBe(200);
        expect(afterFalse.audienceNotStated).toBe(false);
        expect(afterFalse.topicsNotStated).toBe(false);
        expect(flagMissing.status).toBe(200);
        expect(afterMissing.audienceNotStated).toBe(false);
        expect(afterMissing.topicsNotStated).toBe(false);
      });
    });

    it("records no cabang change when a not-stated cabang is saved again unchanged", async () => {
      await inRollback(async (tx) => {
        await stageStaff(tx);
        const competitionId = await createCompleteDraft(tx, {
          categories: [completeCabang(NOT_STATED_CABANG)],
        });
        const cabangChangesOf = async (): Promise<Record<string, unknown>[]> => {
          const updates = await auditRowsOf(tx, competitionId, REPOST_AUDIT_EVENTS.updated);
          return updates
            .map((audit) => audit.metadata as Record<string, unknown>)
            .filter((entry) => "cabang" in entry);
        };

        await patchRepost(competitionId, { categories: [completeCabang(NOT_STATED_CABANG)] });
        await patchRepost(competitionId, { categories: [completeCabang(NOT_STATED_CABANG)] });
        expect(await cabangChangesOf()).toEqual([]);

        await patchRepost(competitionId, { categories: [completeCabang()] });
        expect(await cabangChangesOf()).toEqual([
          expect.objectContaining({ cabang: { before: 1, after: 1 } }),
        ]);
      });
    });

    it("names the missing Lomba fields in the order the form shows them", async () => {
      await inRollback(async (tx) => {
        await stageStaff(tx);
        const created = await postDraft({ title: "Abc" });
        expect(created.status).toBe(201);

        const refused = await publishRepost(created.body.repost.id);

        expect(refused.status).toBe(400);
        expect(refused.body.error.code).toBe("repost_publish_incomplete");
        expect(refused.body.error.details.fields).toEqual([
          "sourcePlatform",
          "sourceAccount",
          "originalPostUrl",
          "title",
          "registrationUrl",
          "categories",
        ]);
      });
    });
  },
);

describe.skipIf(skipWithoutDatabase)("the awards date of a repost (real database)", () => {
  it("stores the awards date at the start of its WIB day and clears it with null", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const competitionId = await createCompleteDraft(tx, { awardingDate: futureDate(31) });

      expect((await rowOf(tx, competitionId)).awardingAt).toEqual(wibMidnightOf(futureDate(31)));

      const cleared = await patchRepost(competitionId, { awardingDate: null });

      expect(cleared.status).toBe(200);
      expect((await rowOf(tx, competitionId)).awardingAt).toBeNull();
    });
  });

  it("refuses an awards date before the result announcement, the event end or the close, and saves one on the same day", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const competitionId = await createCompleteDraft(tx, {
        resultAnnouncementDate: futureDate(30),
        eventEndDate: futureDate(28),
        awardingDate: futureDate(31),
      });
      const created = await rowOf(tx, competitionId);

      const beforeResult = await patchRepost(competitionId, { awardingDate: futureDate(29) });
      const beforeEventEnd = await patchRepost(competitionId, {
        resultAnnouncementDate: null,
        awardingDate: futureDate(27),
      });
      const beforeClose = await patchRepost(competitionId, {
        resultAnnouncementDate: null,
        eventEndDate: null,
        awardingDate: futureDate(19),
      });

      expect(beforeResult.status).toBe(400);
      expect(beforeResult.body.error.code).toBe("repost_invalid_value");
      expect(beforeResult.body.error.message).toBe(
        "Penganugerahan harus pada atau setelah pengumuman hasil.",
      );
      expect(beforeResult.body.error.details.fields).toEqual(["awardingDate"]);
      expect(beforeEventEnd.status).toBe(400);
      expect(beforeEventEnd.body.error.message).toBe(
        "Penganugerahan harus pada atau setelah acara selesai.",
      );
      expect(beforeEventEnd.body.error.details.fields).toEqual(["awardingDate"]);
      expect(beforeClose.status).toBe(400);
      expect(beforeClose.body.error.message).toBe(
        "Penganugerahan harus pada atau setelah pendaftaran ditutup.",
      );
      expect(beforeClose.body.error.details.fields).toEqual(["awardingDate"]);
      const unchanged = await rowOf(tx, competitionId);
      expect(unchanged.awardingAt).toEqual(wibMidnightOf(futureDate(31)));
      expect(unchanged.resultAnnouncementAt).toEqual(created.resultAnnouncementAt);
      expect(unchanged.eventEndAt).toEqual(created.eventEndAt);

      const onResultDay = await patchRepost(competitionId, { awardingDate: futureDate(30) });
      const onEventEndDay = await patchRepost(competitionId, {
        resultAnnouncementDate: null,
        awardingDate: futureDate(28),
      });
      const onCloseDay = await patchRepost(competitionId, {
        resultAnnouncementDate: null,
        eventEndDate: null,
        awardingDate: futureDate(20),
      });

      expect(onResultDay.status).toBe(200);
      expect(onEventEndDay.status).toBe(200);
      expect(onCloseDay.status).toBe(200);
      expect((await rowOf(tx, competitionId)).awardingAt).toEqual(wibMidnightOf(futureDate(20)));
    });
  });

  it("refuses an awards date before the event start, or an event start moved past it, and saves both on the same day", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const competitionId = await createCompleteDraft(tx, {
        eventStartDate: futureDate(26),
        awardingDate: futureDate(31),
      });
      const created = await rowOf(tx, competitionId);

      const beforeStart = await patchRepost(competitionId, { awardingDate: futureDate(25) });
      const startPastAwards = await patchRepost(competitionId, { eventStartDate: futureDate(32) });

      expect(beforeStart.status).toBe(400);
      expect(beforeStart.body.error.code).toBe("repost_invalid_value");
      expect(beforeStart.body.error.message).toBe(
        "Penganugerahan harus pada atau setelah acara mulai.",
      );
      expect(beforeStart.body.error.details.fields).toEqual(["awardingDate"]);
      expect(startPastAwards.status).toBe(400);
      expect(startPastAwards.body.error.message).toBe(
        "Penganugerahan harus pada atau setelah acara mulai.",
      );
      expect(startPastAwards.body.error.details.fields).toEqual(["awardingDate"]);
      const unchanged = await rowOf(tx, competitionId);
      expect(unchanged.awardingAt).toEqual(wibMidnightOf(futureDate(31)));
      expect(unchanged.eventStartAt).toEqual(created.eventStartAt);

      const onStartDay = await patchRepost(competitionId, { awardingDate: futureDate(26) });

      expect(onStartDay.status).toBe(200);
      expect((await rowOf(tx, competitionId)).awardingAt).toEqual(wibMidnightOf(futureDate(26)));

      const movedTogether = await patchRepost(competitionId, {
        eventStartDate: futureDate(32),
        awardingDate: futureDate(32),
      });

      expect(movedTogether.status).toBe(200);
      const moved = await rowOf(tx, competitionId);
      expect(moved.eventStartAt).toEqual(wibMidnightOf(futureDate(32)));
      expect(moved.awardingAt).toEqual(wibMidnightOf(futureDate(32)));
    });
  });

  it("refuses a save that moves the only cabang close past the stored awards date and keeps the close", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const competitionId = await createCompleteDraft(tx, { awardingDate: futureDate(25) });
      const before = await rowOf(tx, competitionId);
      const cabangBefore = await onlyCabangOf(tx, competitionId);
      const laterCabang = completeCabang({ registrationEnd: { date: futureDate(30), time: null } });

      const refused = await patchRepost(competitionId, { categories: [laterCabang] });

      expect(refused.status).toBe(400);
      expect(refused.body.error.message).toBe(
        "Penganugerahan harus pada atau setelah pendaftaran ditutup.",
      );
      expect(refused.body.error.details.fields).toEqual(["awardingDate"]);
      const after = await rowOf(tx, competitionId);
      const cabangAfter = await onlyCabangOf(tx, competitionId);
      expect(after.registrationEndAt).toEqual(before.registrationEndAt);
      expect(after.awardingAt).toEqual(before.awardingAt);
      expect(cabangAfter.registrationEndAt).toEqual(cabangBefore.registrationEndAt);

      const moved = await patchRepost(competitionId, {
        awardingDate: futureDate(30),
        categories: [laterCabang],
      });

      expect(moved.status).toBe(200);
      const savedCabang = await onlyCabangOf(tx, competitionId);
      expect((await rowOf(tx, competitionId)).registrationEndAt).toEqual(
        savedCabang.registrationEndAt,
      );
    });
  });
});

// ── The search request ───────────────────────────────────────────────────────────────────────

// The write runs to its end and the commit then fails, as a lost connection would.
const withFailingCommit = (tx: Database): Database =>
  new Proxy(tx, {
    get: (target, key) =>
      key === "transaction"
        ? (work: Parameters<Database["transaction"]>[0]) =>
            target.transaction(async (inner) => {
              await work(inner);
              throw new Error("the commit failed");
            })
        : Reflect.get(target, key),
  });

const SEARCH_WRITES = [
  {
    name: "a staff save of a published repost",
    needsDraft: false,
    action: "upsert",
    send: (id: string) =>
      patchRoute(jsonRequest("PATCH", { description: "Deskripsi baru." }), paramsOf(id)),
  },
  {
    name: "a staff publish",
    needsDraft: true,
    action: "upsert",
    send: (id: string) => publishRoute(jsonRequest("POST"), paramsOf(id)),
  },
  {
    name: "a staff takedown",
    needsDraft: false,
    action: "remove",
    send: (id: string) =>
      takedownRoute(jsonRequest("POST", { reason: "Lomba dibatalkan." }), paramsOf(id)),
  },
];

describe.skipIf(skipWithoutDatabase)("the search request of a staff write (real database)", () => {
  const stageWrite = async (tx: Database, needsDraft: boolean): Promise<string> => {
    await stageStaff(tx);
    const competitionId = await createCompleteDraft(tx);
    if (!needsDraft) await publishRepost(competitionId);
    await runScheduled();
    vi.mocked(enqueueCompetitionSearchSync).mockClear();
    return competitionId;
  };

  it.each(SEARCH_WRITES)(
    "$name asks for $action through after(), once the write has committed",
    async ({ needsDraft, action, send }) => {
      await inRollback(async (tx) => {
        const competitionId = await stageWrite(tx, needsDraft);

        const response = await send(competitionId);

        expect(response.status).toBe(200);
        expect(enqueueCompetitionSearchSync).not.toHaveBeenCalled();
        await runScheduled();
        expect(vi.mocked(enqueueCompetitionSearchSync).mock.calls).toEqual([
          [{ competitionId, action }],
        ]);
      });
    },
  );

  it.each(SEARCH_WRITES)(
    "$name asks for nothing when its commit fails",
    async ({ needsDraft, send }) => {
      await inRollback(async (tx) => {
        const competitionId = await stageWrite(tx, needsDraft);
        const before = await rowOf(tx, competitionId);
        routeState.transaction = withFailingCommit(tx);

        const failed = await reply(await send(competitionId));

        expect(failed.status).toBe(500);
        expect(await rowOf(tx, competitionId)).toEqual(before);
        expect(enqueueCompetitionSearchSync).not.toHaveBeenCalled();
      });
    },
  );

  it.each(SEARCH_WRITES)(
    "$name asks for nothing when it is refused",
    async ({ needsDraft, send }) => {
      await inRollback(async (tx) => {
        const competitionId = await stageWrite(tx, needsDraft);
        routeState.actorRole = "candidate";

        const refused = await reply(await send(competitionId));

        expect(refused.status).toBeGreaterThanOrEqual(400);
        expect(refused.status).toBeLessThan(500);
        expect(enqueueCompetitionSearchSync).not.toHaveBeenCalled();
      });
    },
  );
});
