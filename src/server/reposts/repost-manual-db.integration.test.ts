// @vitest-environment node

// The manual entry of a repost through the real route handlers, against real rows. The session and
// the connection are staged per request (this process has neither a cookie nor a pooled client), and
// the role gate is the real assertSessionRole. Every test runs in a transaction that is rolled back.
// Every repost is built through the manual routes. A row is written directly only for the seeds of
// accounts and workspaces and for four facts no route reaches yet: an unconfirmed email, a removed
// host trust, a claim and an open takedown request. Each such place says so.

import { randomUUID } from "node:crypto";
import { TransactionRollbackError, and, asc, eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/server/db/schema";
import type { Database } from "@/server/db/client";
import { assertSessionRole, type AuthenticatedSession } from "@/server/auth/access-core";
import type { AppRole } from "@/lib/access/roles";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";
import { asSentByRepostForm } from "@/server/testing/repost-cabang-seed";

const routeState = vi.hoisted(() => ({
  transaction: null as Database | null,
  actorUserId: null as string | null,
  actorRole: "candidate" as string,
  // Undefined sends the acting user's id in X-Expected-User-Id, as the form does. A string sends
  // that id instead, and null sends no header.
  expectedUserIdOverride: undefined as string | null | undefined,
  getDbCalls: 0,
  storedObjects: new Map<string, { sizeBytes: number; contentType: string | null }>(),
  deletedKeys: [] as string[],
  presignedKeys: [] as string[],
  scheduled: [] as Array<() => unknown>,
  windowCounts: new Map<string, number>(),
  viewerSession: null as unknown,
  presignGet: vi.fn(async (fileKey: string) => `https://r2.test/get/${fileKey}?signed=1`),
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
  generatePresignedPutUrl: async (fileKey: string) => {
    routeState.presignedKeys.push(fileKey);
    return `https://r2.test/${fileKey}?signed=1`;
  },
  generatePresignedGetUrl: routeState.presignGet,
  // Every stored object here is a PNG by its first bytes.
  readObjectHead: async () =>
    new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0, 0, 0, 0, 0]),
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
  getCurrentSession: async () => routeState.viewerSession,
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
import {
  MAX_SLUG_ATTEMPTS,
  listCompetitionsForMember,
} from "@/server/competitions/competition-service";
import { listMyManualReposts } from "@/server/reposts/repost-manual-service";
import { POST as claimRoute } from "@/app/api/v1/reposts/[competitionId]/claims/route";
import { POST as decideClaimRoute } from "@/app/api/platform-ops/reposts/claims/[claimId]/route";
import { POST as restoreRoute } from "@/app/api/platform-ops/reposts/[competitionId]/restore/route";
import { POST as createRoute } from "@/app/api/v1/reposts/route";
import {
  DELETE as deleteRoute,
  PATCH as patchRoute,
} from "@/app/api/v1/reposts/[competitionId]/route";
import { POST as publishRoute } from "@/app/api/v1/reposts/[competitionId]/publish/route";
import { POST as takedownRoute } from "@/app/api/v1/reposts/[competitionId]/takedown/route";
import { POST as imageUploadRoute } from "@/app/api/v1/reposts/[competitionId]/image-upload-url/route";
import { POST as attachImageRoute } from "@/app/api/v1/reposts/[competitionId]/images/route";
import { PUT as reorderImagesRoute } from "@/app/api/v1/reposts/[competitionId]/images/order/route";
import { DELETE as removeImageRoute } from "@/app/api/v1/reposts/[competitionId]/images/[imageId]/route";
import { POST as createStaffRoute } from "@/app/api/platform-ops/reposts/route";
import { POST as staffImageUploadRoute } from "@/app/api/platform-ops/reposts/[competitionId]/image-upload-url/route";
import { GET as posterRoute } from "@/app/api/v1/competitions/[competitionId]/poster/[imageId]/route";
import { POST as requestTakedownRoute } from "@/app/api/v1/reposts/[competitionId]/takedown-requests/route";
import { POST as decideTakedownRoute } from "@/app/api/platform-ops/reposts/takedown-requests/[requestId]/route";
import {
  getPublicCompetitionDetail,
  listPublicCompetitions,
} from "@/server/competitions/competition-public-service";
import { SOURCE_FIELDS_LOCKED_BY_CLAIM_MESSAGE } from "@/lib/reposts/repost-source-fields";
import { buildContentDisposition } from "@/lib/recruiter-verification/verification-document";
import { OUTDATED_PAGE_MESSAGE } from "@/server/reposts/repost-error";
import { MANUAL_REPOST_AUDIT_ACTIONS } from "@/server/reposts/repost-manual-mutation";
import { getPublicRepostDetail } from "@/server/reposts/repost-public-read";
import {
  COMPETITION_INDEX_COLUMNS,
  publishedCompetitionsFilter,
  toCompetitionIndexDocument,
} from "@/server/search/competition-index-documents";

const DAY_MS = 24 * 60 * 60 * 1000;
const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;
const BASE_TITLE = "Lomba Uji Poster";
const TAKEDOWN_REASON = "Diturunkan oleh pengunggah.";
const WORKSPACE_NAME = "Himpunan Resmi";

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
  routeState.actorRole = "candidate";
  routeState.expectedUserIdOverride = undefined;
  routeState.getDbCalls = 0;
  routeState.storedObjects.clear();
  routeState.deletedKeys.length = 0;
  routeState.presignedKeys.length = 0;
  routeState.windowCounts.clear();
  routeState.viewerSession = null;
  routeState.scheduled.length = 0;
});

const freshPart = (): string => randomUUID().slice(0, 8);

// ── Planted rows ─────────────────────────────────────────────────────────────────────────────

type SeededUser = { id: string; name: string; username: string; email: string };

// Planted directly: the account and the workspace seeds. An elevated account is the one fact
// isPublishTrustSatisfied reads for a workspace the account runs.
const seedUser = async (
  tx: Database,
  label: string,
  options: { role?: AppRole; isElevated?: boolean } = {},
): Promise<SeededUser> => {
  const suffix = freshPart();
  const name = `Nama ${label} ${suffix}`;
  const username = `${label}_${suffix}`;
  const email = `${label}_${suffix}@example.test`;
  const now = new Date();
  const [row] = await tx
    .insert(schema.users)
    .values({
      name,
      email,
      username,
      role: options.role ?? "candidate",
      emailVerified: now,
      candidateVerifiedAt: now,
      ...(options.isElevated
        ? { recruiterVerifiedAt: now, recruiterVerificationTier: "elevated" as const }
        : {}),
    })
    .returning({ id: schema.users.id });
  if (!row) throw new Error("No user row");
  return { id: row.id, name, username, email };
};

// Planted directly: a workspace the poster may post as.
const seedWorkspace = async (tx: Database, displayName: string): Promise<string> => {
  const suffix = freshPart();
  const [row] = await tx
    .insert(schema.institutions)
    .values({
      displayName,
      slug: `ruang-${suffix}`,
      institutionType: "company",
    })
    .returning({ id: schema.institutions.id });
  if (!row) throw new Error("No workspace row");
  return row.id;
};

// Planted directly: a membership of the workspace.
const seedMembership = async (
  tx: Database,
  institutionId: string,
  userId: string,
  membershipRole: "institution_owner" | "institution_staff" | "institution_member",
): Promise<void> => {
  await tx.insert(schema.institutionMemberships).values({ institutionId, userId, membershipRole });
};

const houseWorkspaceOf = async (tx: Database) => {
  const [row] = await tx
    .select({ id: schema.institutions.id, slug: schema.institutions.slug })
    .from(schema.institutions)
    .where(eq(schema.institutions.isHouseWorkspace, true));
  if (!row) throw new Error("No house workspace row");
  return row;
};

const rowOf = async (tx: Database, competitionId: string) => {
  const [row] = await tx
    .select()
    .from(schema.competitions)
    .where(eq(schema.competitions.id, competitionId));
  if (!row) throw new Error("No competition row");
  return row;
};

const competitionsOf = (tx: Database, posterId: string) =>
  tx
    .select({ id: schema.competitions.id })
    .from(schema.competitions)
    .where(eq(schema.competitions.createdByUserId, posterId));

const workspaceAuditRowsOf = (tx: Database, competitionId: string) =>
  tx
    .select()
    .from(schema.institutionAuditLogs)
    .where(sql`${schema.institutionAuditLogs.metadata}->>'competitionId' = ${competitionId}`);

const operatorAuditRowsOf = (tx: Database, competitionId: string) =>
  tx
    .select()
    .from(schema.platformOpsAuditLogs)
    .where(sql`${schema.platformOpsAuditLogs.metadata}->>'competitionId' = ${competitionId}`);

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

type ReplyBody = {
  claimId: string;
  id: string;
  outcome: string;
  repost: { id: string; slug: string; status: string; publishedAt: string; takenDownAt: string };
  error: {
    code: string;
    message: string;
    details: { fields: string[]; listingPath: string };
  };
  uploadUrl: string;
  fileKey: string;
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

const expectedUserHeaderValue = (): string | null => {
  if (routeState.expectedUserIdOverride !== undefined) return routeState.expectedUserIdOverride;
  return routeState.actorUserId;
};

const jsonRequest = (method: string, body?: unknown): Request => {
  const expectedUserId = expectedUserHeaderValue();
  return new Request("http://localhost/api/v1/reposts", {
    method,
    headers: {
      "content-type": "application/json",
      ...(expectedUserId === null ? {} : { "x-expected-user-id": expectedUserId }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(asSentByRepostForm(body)) }),
  });
};

const paramsOf = (competitionId: string) => ({ params: Promise.resolve({ competitionId }) });

const imageParamsOf = (competitionId: string, imageId: string) => ({
  params: Promise.resolve({ competitionId, imageId }),
});

const postDraft = async (body: unknown = {}): Promise<Reply> =>
  reply(await createRoute(jsonRequest("POST", body)));

const patchRepost = async (competitionId: string, body: unknown): Promise<Reply> =>
  reply(await patchRoute(jsonRequest("PATCH", body), paramsOf(competitionId)));

const publishRepost = async (competitionId: string): Promise<Reply> =>
  reply(await publishRoute(jsonRequest("POST"), paramsOf(competitionId)));

const takedownRepost = async (competitionId: string): Promise<Reply> =>
  reply(await takedownRoute(jsonRequest("POST", {}), paramsOf(competitionId)));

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

// ── A complete repost, written through the create, save and image routes ─────────────────────

const futureDate = (days: number): string =>
  new Date(Date.now() + days * DAY_MS).toISOString().slice(0, 10);

const yesterdayInWib = (): string =>
  new Date(Date.now() + WIB_OFFSET_MS - DAY_MS).toISOString().slice(0, 10);

type Body = Record<string, unknown>;

const cabangA = (): Body => ({
  title: "Cabang Olimpiade",
  registrationEnd: { date: futureDate(10), time: null },
  audience: ["sma_smk"],
  mode: "individual",
  feeState: "free",
  topics: ["olympiad"],
});

const cabangB = (): Body => ({
  title: "Cabang Rencana Bisnis",
  registrationEnd: { date: futureDate(20), time: null },
  audience: ["mahasiswa"],
  mode: "team",
  minTeamSize: 2,
  maxTeamSize: 4,
  feeState: "stated",
  feeBasis: "per_team",
  feeWaves: [
    { amount: 50000, endsOn: yesterdayInWib() },
    { amount: 75000, endsOn: null },
  ],
  topics: ["business"],
});

const cabangC = (): Body => ({
  title: "Cabang Terbuka",
  registrationEnd: { date: futureDate(3), time: null },
  audience: ["umum"],
  feeState: "not_stated",
  topics: ["olympiad"],
});

const threeCabang = (): Body[] => [cabangA(), cabangB(), cabangC()];

// The sign-up link and the place stand on each cabang, and a value a cabang holds itself is kept.
const lombaFields = (overrides: Body = {}): Body => {
  const {
    categories = threeCabang(),
    signUpUrl = `https://lomba.example/daftar/${freshPart()}`,
    ...lomba
  } = overrides;
  const shared = { registrationUrl: signUpUrl, location: "online" };
  return {
    title: BASE_TITLE,
    organizerDisplayName: "Himpunan Uji",
    organizerWebsiteUrl: "https://himpunan.example",
    sourcePlatform: "instagram",
    sourceAccount: "@himpunanuji",
    originalPostUrl: `https://instagram.com/p/${freshPart()}`,
    contacts: [{ name: "Panitia Uji", phone: "081234567890", roleLabel: "Ketua" }],
    ...lomba,
    categories: (categories as Body[]).map((cabang) => ({ ...shared, ...cabang })),
  };
};

const signUpUrlOf = (fields: Body): string =>
  String((fields.categories as Body[])[0]?.registrationUrl);

// A save that rewrites the text of every cabang of the body the repost was made from.
const cabangTextSave = (fields: Body, description: string): Body => ({
  categories: (fields.categories as Body[]).map((cabang) => ({ ...cabang, description })),
});

const cabangTextsOf = async (tx: Database, competitionId: string) => {
  const cabang = await categoryRowsOf(tx, competitionId);
  return cabang.map((row) => row.description);
};

// Puts a stored object where the image routes will find it and returns its key.
const storeImageObject = (competitionId: string): string => {
  const fileKey = `repost-posters/${competitionId}/${randomUUID()}.png`;
  routeState.storedObjects.set(fileKey, { sizeBytes: 2000, contentType: "image/png" });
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

const stagePoster = async (tx: Database, label = "pengunggah"): Promise<SeededUser> => {
  const poster = await seedUser(tx, label);
  routeState.actorUserId = poster.id;
  routeState.actorRole = "candidate";
  return poster;
};

const actAs = (user: { id: string }, role: AppRole = "candidate"): void => {
  routeState.actorUserId = user.id;
  routeState.actorRole = role;
};

const ORGANIZER_DOMAIN = "himpunan.example";

type Organizer = { user: SeededUser; workspaceId: string };

// Planted directly: an organiser account with a confirmed organisation email and a workspace it
// owns, because no route in this file writes either.
const seedOrganizer = async (tx: Database, label: string): Promise<Organizer> => {
  const user = await seedUser(tx, label);
  await tx.insert(schema.hostOrganizationEmails).values({
    userId: user.id,
    email: `pengurus_${freshPart()}@${ORGANIZER_DOMAIN}`,
    domain: ORGANIZER_DOMAIN,
    confirmedAt: new Date(),
  });
  const workspaceId = await seedWorkspace(tx, `${WORKSPACE_NAME} ${freshPart()}`);
  await seedMembership(tx, workspaceId, user.id, "institution_owner");
  return { user, workspaceId };
};

const fileMoveClaim = async (
  competitionId: string,
  organizer: Organizer,
  method: "organization_email" | "staff_check",
): Promise<Reply> => {
  actAs(organizer.user);
  return reply(
    await claimRoute(
      jsonRequest("POST", {
        method,
        claimAction: "move",
        targetInstitutionId: organizer.workspaceId,
      }),
      paramsOf(competitionId),
    ),
  );
};

const decideClaim = async (staff: SeededUser, claimId: string, body: Body): Promise<Reply> => {
  actAs(staff, "platform_ops");
  return reply(
    await decideClaimRoute(jsonRequest("POST", body), { params: Promise.resolve({ claimId }) }),
  );
};

const expectWebsiteLockedByClaim = async (
  tx: Database,
  competitionId: string,
  editor: SeededUser,
): Promise<void> => {
  const before = (await rowOf(tx, competitionId)).organizerWebsiteUrl;
  actAs(editor);

  const refused = await patchRepost(competitionId, {
    organizerWebsiteUrl: `https://situs.example/${freshPart()}`,
  });

  expect(refused.status).toBe(409);
  expect(refused.body.error.code).toBe("repost_field_locked");
  expect(refused.body.error.message).toBe(SOURCE_FIELDS_LOCKED_BY_CLAIM_MESSAGE);
  expect(refused.body.error.details.fields).toEqual(["organizerWebsiteUrl"]);
  expect((await rowOf(tx, competitionId)).organizerWebsiteUrl).toBe(before);
};

// The poster is staged by the caller. Returns the id of a draft with 3 cabang that passes every check.
const createBaseDraft = async (fields: Body = lombaFields()): Promise<string> => {
  const created = await postDraft(fields);
  expect(created.status).toBe(201);
  return created.body.repost.id;
};

const createBaseDraftWithImages = async (
  fields: Body = lombaFields(),
): Promise<{ competitionId: string; imageIds: string[] }> => {
  const competitionId = await createBaseDraft(fields);
  const imageIds = [
    await uploadAndAttachImage(competitionId),
    await uploadAndAttachImage(competitionId),
  ];
  return { competitionId, imageIds };
};

const createPublishedBase = async (
  fields: Body = lombaFields(),
): Promise<{ competitionId: string; imageIds: string[] }> => {
  const base = await createBaseDraftWithImages(fields);
  const published = await publishRepost(base.competitionId);
  expect(published.status).toBe(200);
  return base;
};

const describeDb = describe.skipIf(skipWithoutDatabase);

// ── Who may post ─────────────────────────────────────────────────────────────────────────────

describeDb("who may post (real database)", () => {
  it("unconfirmed email is refused", async () => {
    await inRollback(async (tx) => {
      const poster = await stagePoster(tx);
      // Planted directly: no route un-confirms an email.
      await tx
        .update(schema.users)
        .set({ emailVerified: null })
        .where(eq(schema.users.id, poster.id));

      const refused = await postDraft(lombaFields());

      expect(refused.status).toBe(403);
      expect(refused.body.error.code).toBe("repost_email_not_confirmed");
      expect(refused.body.error.message).toBe(
        "Konfirmasi email Anda dulu sebelum menambahkan lomba.",
      );
      expect(await competitionsOf(tx, poster.id)).toHaveLength(0);
    });
  });

  it("trust-removed account is refused", async () => {
    await inRollback(async (tx) => {
      const poster = await stagePoster(tx);
      // Planted directly: staff remove host trust through a screen this step does not touch.
      await tx
        .update(schema.users)
        .set({ hostTrustRemovedAt: new Date() })
        .where(eq(schema.users.id, poster.id));

      const refused = await postDraft(lombaFields());

      expect(refused.status).toBe(403);
      expect(refused.body.error.code).toBe("host_trust_removed");
      expect(refused.body.error.message).toBe("Akun ini tidak bisa menambahkan lomba.");
      expect(await competitionsOf(tx, poster.id)).toHaveLength(0);
    });
  });

  it("a platform_ops account whose host trust was removed gets no address on the poster route", async () => {
    await inRollback(async (tx) => {
      const operator = await seedUser(tx, "operator", { role: "platform_ops" });
      actAs(operator, "platform_ops");
      const competitionId = await createBaseDraft();
      // Planted directly: staff remove host trust through a screen this step does not touch.
      await tx
        .update(schema.users)
        .set({ hostTrustRemovedAt: new Date() })
        .where(eq(schema.users.id, operator.id));

      const refused = await requestImageUrl(competitionId, {
        mimeType: "image/png",
        sizeBytes: 2000,
      });

      expect(refused.status).toBe(403);
      expect(refused.body.error.code).toBe("host_trust_removed");
      expect(routeState.presignedKeys).toEqual([]);
    });
  });

  it("the staff address route does not read the removed host trust", async () => {
    await inRollback(async (tx) => {
      const operator = await seedUser(tx, "operator", { role: "platform_ops" });
      actAs(operator, "platform_ops");
      const created = await reply(await createStaffRoute(jsonRequest("POST", {})));
      expect(created.status).toBe(201);
      const competitionId = created.body.repost.id;
      // Planted directly: staff remove host trust through a screen this step does not touch.
      await tx
        .update(schema.users)
        .set({ hostTrustRemovedAt: new Date() })
        .where(eq(schema.users.id, operator.id));

      const granted = await reply(
        await staffImageUploadRoute(
          jsonRequest("POST", { mimeType: "image/png", sizeBytes: 2000 }),
          paramsOf(competitionId),
        ),
      );

      expect(granted.status).toBe(201);
      expect(routeState.presignedKeys).toEqual([granted.body.fileKey]);
    });
  });

  it("candidate posts into the house workspace", async () => {
    await inRollback(async (tx) => {
      const poster = await stagePoster(tx);

      const { competitionId, imageIds } = await createPublishedBase();

      const row = await rowOf(tx, competitionId);
      const house = await houseWorkspaceOf(tx);
      expect(row.channel).toBe("manual_repost");
      expect(row.institutionId).toBe(house.id);
      expect(row.createdByUserId).toBe(poster.id);
      expect(row.status).toBe("published");
      expect(await categoryRowsOf(tx, competitionId)).toHaveLength(3);
      expect(await imageRowsOf(tx, competitionId)).toHaveLength(2);
      expect(imageIds).toHaveLength(2);
      expect(enqueueCompetitionSearchSync).toHaveBeenCalledWith({
        competitionId,
        action: "upsert",
      });
    });
  });

  it("poster never shows publicly", async () => {
    await inRollback(async (tx) => {
      const poster = await stagePoster(tx);
      const { competitionId } = await createPublishedBase();
      const row = await rowOf(tx, competitionId);
      const house = await houseWorkspaceOf(tx);

      const detail = await getPublicCompetitionDetail(house.slug, row.slug, tx);
      const repostDetail = await getPublicRepostDetail(competitionId, tx);
      const listed = await listPublicCompetitions({ institutionSlug: house.slug, limit: 50 }, tx);
      const listItem = listed.data.find((item) => item.id === competitionId);
      const [indexRow] = await tx
        .select(COMPETITION_INDEX_COLUMNS)
        .from(schema.competitions)
        .innerJoin(
          schema.institutions,
          eq(schema.institutions.id, schema.competitions.institutionId),
        )
        .where(and(eq(schema.competitions.id, competitionId), publishedCompetitionsFilter()));
      if (!indexRow) throw new Error("No index row");
      const document = toCompetitionIndexDocument(indexRow);

      const surfaces = { detail, repostDetail, listItem, document };
      expect(detail).not.toBeNull();
      expect(listItem).toBeDefined();
      const shown = JSON.stringify(surfaces);
      expect(shown).not.toContain(poster.name);
      expect(shown).not.toContain(poster.username);
      expect(shown).not.toContain(poster.email);
      expect(shown).not.toContain(poster.id);
    });
  });
});

// ── Posting as a workspace ───────────────────────────────────────────────────────────────────

describeDb("posting as a workspace (real database)", () => {
  it("posting as an untrusted workspace is refused", async () => {
    await inRollback(async (tx) => {
      const poster = await stagePoster(tx);
      const workspaceId = await seedWorkspace(tx, WORKSPACE_NAME);
      await seedMembership(tx, workspaceId, poster.id, "institution_owner");

      const refused = await postDraft(lombaFields({ postAsInstitutionId: workspaceId }));

      expect(refused.status).toBe(403);
      expect(refused.body.error.code).toBe("repost_post_as_refused");
      expect(await competitionsOf(tx, poster.id)).toHaveLength(0);
    });
  });

  it("posting as a workspace the poster is not staff of is refused", async () => {
    await inRollback(async (tx) => {
      const owner = await seedUser(tx, "pemilik", { isElevated: true });
      const workspaceId = await seedWorkspace(tx, WORKSPACE_NAME);
      await seedMembership(tx, workspaceId, owner.id, "institution_owner");
      const outsider = await seedUser(tx, "orang_luar", { isElevated: true });
      routeState.actorUserId = outsider.id;
      const member = await seedUser(tx, "anggota");
      await seedMembership(tx, workspaceId, member.id, "institution_member");

      const refusedOutsider = await postDraft(lombaFields({ postAsInstitutionId: workspaceId }));
      routeState.actorUserId = member.id;
      const refusedMember = await postDraft(lombaFields({ postAsInstitutionId: workspaceId }));

      for (const refused of [refusedOutsider, refusedMember]) {
        expect(refused.status).toBe(403);
        expect(refused.body.error.code).toBe("repost_post_as_refused");
      }
      expect(await competitionsOf(tx, outsider.id)).toHaveLength(0);
      expect(await competitionsOf(tx, member.id)).toHaveLength(0);
    });
  });

  it("posting as a trusted workspace stores its name", async () => {
    await inRollback(async (tx) => {
      const poster = await seedUser(tx, "pemilik", { isElevated: true });
      routeState.actorUserId = poster.id;
      const workspaceId = await seedWorkspace(tx, WORKSPACE_NAME);
      await seedMembership(tx, workspaceId, poster.id, "institution_owner");

      const renamed = await postDraft(
        lombaFields({ postAsInstitutionId: workspaceId, organizerDisplayName: "Nama Lain" }),
      );
      const created = await postDraft(
        lombaFields({ postAsInstitutionId: workspaceId, organizerDisplayName: WORKSPACE_NAME }),
      );

      expect(renamed.status).toBe(409);
      expect(renamed.body.error.code).toBe("repost_field_locked");
      expect(renamed.body.error.details.fields).toEqual(["organizerDisplayName"]);
      expect(created.status).toBe(201);
      const row = await rowOf(tx, created.body.repost.id);
      expect(row.institutionId).toBe(workspaceId);
      expect(row.channel).toBe("manual_repost");
      expect(row.organizerDisplayName).toBe(WORKSPACE_NAME);

      const changed = await patchRepost(row.id, { organizerDisplayName: "Nama Lain" });

      expect(changed.status).toBe(409);
      expect(changed.body.error.code).toBe("repost_field_locked");
      expect(changed.body.error.details.fields).toEqual(["organizerDisplayName"]);
      expect((await rowOf(tx, row.id)).organizerDisplayName).toBe(WORKSPACE_NAME);
    });
  });

  it("publishing a workspace draft is refused once the workspace is no longer trusted", async () => {
    await inRollback(async (tx) => {
      const poster = await seedUser(tx, "pemilik", { isElevated: true });
      routeState.actorUserId = poster.id;
      const workspaceId = await seedWorkspace(tx, WORKSPACE_NAME);
      await seedMembership(tx, workspaceId, poster.id, "institution_owner");
      const { competitionId } = await createBaseDraftWithImages(
        lombaFields({ postAsInstitutionId: workspaceId, organizerDisplayName: WORKSPACE_NAME }),
      );
      // Planted directly: an account is suspended through a screen this step does not touch.
      await tx
        .update(schema.users)
        .set({ suspendedAt: new Date() })
        .where(eq(schema.users.id, poster.id));

      const refused = await publishRepost(competitionId);

      expect(refused.status).toBe(403);
      expect(refused.body.error.code).toBe("repost_post_as_refused");
      expect((await rowOf(tx, competitionId)).status).toBe("draft");
    });
  });

  it("moves a draft to the workspace its poster now posts as, and back, until it is published", async () => {
    await inRollback(async (tx) => {
      const poster = await seedUser(tx, "pemilik", { isElevated: true });
      routeState.actorUserId = poster.id;
      const workspaceId = await seedWorkspace(tx, WORKSPACE_NAME);
      await seedMembership(tx, workspaceId, poster.id, "institution_owner");
      const { competitionId } = await createBaseDraftWithImages(lombaFields());
      const houseId = (await rowOf(tx, competitionId)).institutionId;
      expect(houseId).not.toBe(workspaceId);

      const toWorkspace = await patchRepost(competitionId, {
        postAsInstitutionId: workspaceId,
        organizerDisplayName: WORKSPACE_NAME,
      });
      const inWorkspace = await rowOf(tx, competitionId);
      const back = await patchRepost(competitionId, {
        postAsInstitutionId: null,
        organizerDisplayName: "Panitia Sendiri",
      });
      const backHome = await rowOf(tx, competitionId);

      expect(toWorkspace.status).toBe(200);
      expect(inWorkspace.institutionId).toBe(workspaceId);
      expect(inWorkspace.organizerDisplayName).toBe(WORKSPACE_NAME);
      expect(back.status).toBe(200);
      expect(backHome.institutionId).toBe(houseId);
      expect(backHome.organizerDisplayName).toBe("Panitia Sendiri");

      expect((await publishRepost(competitionId)).status).toBe(200);
      const afterPublish = await patchRepost(competitionId, {
        postAsInstitutionId: workspaceId,
        organizerDisplayName: WORKSPACE_NAME,
      });

      expect(afterPublish.status).toBe(400);
      expect(afterPublish.body.error.details.fields).toEqual(["postAsInstitutionId"]);
      expect((await rowOf(tx, competitionId)).institutionId).toBe(houseId);
    });
  });

  it("records a move in the log of the institution it left and of the one it joined", async () => {
    await inRollback(async (tx) => {
      const poster = await seedUser(tx, "pemilik", { isElevated: true });
      routeState.actorUserId = poster.id;
      const workspaceId = await seedWorkspace(tx, WORKSPACE_NAME);
      await seedMembership(tx, workspaceId, poster.id, "institution_owner");
      const competitionId = await createBaseDraft(lombaFields());
      const houseId = (await rowOf(tx, competitionId)).institutionId;

      const moved = await patchRepost(competitionId, {
        postAsInstitutionId: workspaceId,
        organizerDisplayName: WORKSPACE_NAME,
      });

      expect(moved.status).toBe(200);
      const rows = await workspaceAuditRowsOf(tx, competitionId);
      const left = rows.find(
        (row) =>
          row.institutionId === houseId && "movedToInstitutionId" in (row.metadata as object),
      );
      const joined = rows.find((row) => row.institutionId === workspaceId);
      expect((left?.metadata as Record<string, unknown>).movedToInstitutionId).toBe(workspaceId);
      expect((joined?.metadata as Record<string, unknown>).movedFromInstitutionId).toBe(houseId);
    });
  });

  it("lists an unnamed draft nowhere: not in Repost saya and not in the institution's lomba", async () => {
    await inRollback(async (tx) => {
      const poster = await seedUser(tx, "pemilik", { isElevated: true });
      routeState.actorUserId = poster.id;
      const workspaceId = await seedWorkspace(tx, WORKSPACE_NAME);
      await seedMembership(tx, workspaceId, poster.id, "institution_owner");
      const unnamed = await postDraft({ postAsInstitutionId: workspaceId });
      const [workspace] = await tx
        .select({ slug: schema.institutions.slug })
        .from(schema.institutions)
        .where(eq(schema.institutions.id, workspaceId));

      const mine = await listMyManualReposts(poster.id, tx);
      const lombaOfWorkspace = await listCompetitionsForMember(
        poster.id,
        { institutionSlug: workspace!.slug },
        tx,
      );

      expect(unnamed.status).toBe(201);
      expect(mine.map((item) => item.id)).not.toContain(unnamed.body.repost.id);
      expect(lombaOfWorkspace.competitions.map((item) => item.id)).not.toContain(
        unnamed.body.repost.id,
      );
    });
  });

  it("lets no one but the draft's poster move it, and no poster to a workspace that does not trust them", async () => {
    await inRollback(async (tx) => {
      const owner = await seedUser(tx, "pemilik", { isElevated: true });
      routeState.actorUserId = owner.id;
      const workspaceId = await seedWorkspace(tx, WORKSPACE_NAME);
      await seedMembership(tx, workspaceId, owner.id, "institution_owner");
      const competitionId = await createBaseDraft(
        lombaFields({ postAsInstitutionId: workspaceId, organizerDisplayName: WORKSPACE_NAME }),
      );
      const staff = await seedUser(tx, "staf");
      await seedMembership(tx, workspaceId, staff.id, "institution_staff");
      routeState.actorUserId = staff.id;

      const byStaff = await patchRepost(competitionId, { postAsInstitutionId: null });

      expect(byStaff.status).toBe(403);
      expect(byStaff.body.error.code).toBe("repost_post_as_refused");
      expect((await rowOf(tx, competitionId)).institutionId).toBe(workspaceId);

      const outsider = await seedUser(tx, "luar", { isElevated: true });
      routeState.actorUserId = outsider.id;
      const ownDraft = await createBaseDraft(lombaFields());
      const intoForeign = await patchRepost(ownDraft, { postAsInstitutionId: workspaceId });

      expect(intoForeign.status).toBe(403);
      expect(intoForeign.body.error.code).toBe("repost_post_as_refused");
      expect((await rowOf(tx, ownDraft)).institutionId).not.toBe(workspaceId);
    });
  });

  it("workspace staff edit a workspace post", async () => {
    await inRollback(async (tx) => {
      const owner = await seedUser(tx, "pemilik", { isElevated: true });
      routeState.actorUserId = owner.id;
      const workspaceId = await seedWorkspace(tx, WORKSPACE_NAME);
      await seedMembership(tx, workspaceId, owner.id, "institution_owner");
      const competitionId = await createBaseDraft(
        lombaFields({ postAsInstitutionId: workspaceId, organizerDisplayName: WORKSPACE_NAME }),
      );
      const staff = await seedUser(tx, "staf");
      await seedMembership(tx, workspaceId, staff.id, "institution_staff");
      routeState.actorUserId = staff.id;

      const edited = await patchRepost(competitionId, { title: "Judul oleh staf workspace" });

      expect(edited.status).toBe(200);
      expect((await rowOf(tx, competitionId)).title).toBe("Judul oleh staf workspace");
    });
  });
});

// ── Everyone else ────────────────────────────────────────────────────────────────────────────

type MutationCall = [name: string, call: () => Promise<Reply>];

// Every mutation route of one repost that has two images.
const mutationCallsOn = (competitionId: string, imageIds: string[]): MutationCall[] => [
  ["PATCH", () => patchRepost(competitionId, { title: "Judul oleh orang lain" })],
  ["DELETE", () => deleteRepost(competitionId)],
  ["publish", () => publishRepost(competitionId)],
  ["takedown", () => takedownRepost(competitionId)],
  [
    "image-upload-url",
    () => requestImageUrl(competitionId, { mimeType: "image/png", sizeBytes: 2000 }),
  ],
  ["images", () => attachImage(competitionId, storeImageObject(competitionId))],
  ["image DELETE", () => removeImage(competitionId, imageIds[0]!)],
  ["images order", () => reorderImages(competitionId, [...imageIds].reverse())],
];

describeDb("an account that is not the poster (real database)", () => {
  it("another account is refused on every route", async () => {
    await inRollback(async (tx) => {
      await stagePoster(tx);
      const { competitionId, imageIds } = await createBaseDraftWithImages();
      const before = await rowOf(tx, competitionId);
      const intruder = await seedUser(tx, "penyusup");
      routeState.actorUserId = intruder.id;

      for (const [name, call] of mutationCallsOn(competitionId, imageIds)) {
        const refused = await call();
        expect(refused.status, name).toBe(403);
        expect(refused.body.error.code, name).toBe("forbidden");
      }

      const after = await rowOf(tx, competitionId);
      expect(after.title).toBe(BASE_TITLE);
      expect(after.status).toBe("draft");
      expect(after.deletedAt).toBeNull();
      expect(after.updatedAt).toEqual(before.updatedAt);
      expect((await imageRowsOf(tx, competitionId)).map((image) => image.id)).toEqual(imageIds);
    });
  });

  it("staff repost is not reachable through the manual routes", async () => {
    await inRollback(async (tx) => {
      const staff = await seedUser(tx, "ops_repost", { role: "platform_ops" });
      routeState.actorUserId = staff.id;
      routeState.actorRole = "platform_ops";
      const created = await reply(await createStaffRoute(jsonRequest("POST", lombaFields())));
      expect(created.status).toBe(201);
      const staffRepostId = created.body.repost.id;
      const poster = await stagePoster(tx);

      const patched = await patchRepost(staffRepostId, { title: "Diubah lewat rute pengunggah" });
      const published = await publishRepost(staffRepostId);
      const deleted = await deleteRepost(staffRepostId);

      for (const refused of [patched, published, deleted]) {
        expect(refused.status).toBe(404);
        expect(refused.body.error.code).toBe("repost_not_found");
      }
      const row = await rowOf(tx, staffRepostId);
      expect(row.channel).toBe("staff_repost");
      expect(row.title).toBe(BASE_TITLE);
      expect(row.deletedAt).toBeNull();
      expect(poster.id).not.toBe(row.createdByUserId);
    });
  });
});

// ── After publish ────────────────────────────────────────────────────────────────────────────

describeDb("what the poster may change (real database)", () => {
  it("edits the five fields of a published repost with no claim", async () => {
    await inRollback(async (tx) => {
      await stagePoster(tx);
      const { competitionId } = await createPublishedBase();
      const newLink = `https://instagram.com/p/${freshPart()}`;
      const changes: Body = {
        organizerWebsiteUrl: "https://situs.example/baru",
        originalPostUrl: newLink,
        sourcePlatform: "whatsapp",
        sourceAccount: "@akunbaru",
      };

      for (const [field, value] of Object.entries(changes)) {
        const saved = await patchRepost(competitionId, { [field]: value });
        expect(saved.status, field).toBe(200);
      }

      const row = await rowOf(tx, competitionId);
      expect(row.organizerWebsiteUrl).toBe("https://situs.example/baru");
      expect(row.originalPostUrl).toBe(newLink);
      expect(row.sourcePlatform).toBe("whatsapp");
      expect(row.sourceAccount).toBe("@akunbaru");
    });
  });

  it("a pending claim locks the five fields for every editor", async () => {
    await inRollback(async (tx) => {
      const poster = await stagePoster(tx);
      const { competitionId } = await createPublishedBase();
      const organizer = await seedOrganizer(tx, "penyelenggara");
      const filed = await fileMoveClaim(competitionId, organizer, "staff_check");
      expect(filed.body.outcome).toBe("pending");

      await expectWebsiteLockedByClaim(tx, competitionId, poster);

      actAs(poster);
      const titleOnly = await patchRepost(competitionId, { title: "Judul yang diperbaiki" });
      expect(titleOnly.status).toBe(200);
      expect((await rowOf(tx, competitionId)).title).toBe("Judul yang diperbaiki");
    });
  });

  it("a refused claim unlocks the five fields", async () => {
    await inRollback(async (tx) => {
      const poster = await stagePoster(tx);
      const { competitionId } = await createPublishedBase();
      const organizer = await seedOrganizer(tx, "penyelenggara");
      const filed = await fileMoveClaim(competitionId, organizer, "staff_check");
      await expectWebsiteLockedByClaim(tx, competitionId, poster);
      const staff = await seedUser(tx, "staf", { role: "platform_ops" });

      const refused = await decideClaim(staff, filed.body.claimId, {
        action: "refuse",
        note: null,
      });
      actAs(poster);
      const saved = await patchRepost(competitionId, {
        organizerWebsiteUrl: "https://situs.example/baru",
      });

      expect(refused.status).toBe(200);
      expect(saved.status).toBe(200);
      expect((await rowOf(tx, competitionId)).organizerWebsiteUrl).toBe(
        "https://situs.example/baru",
      );
    });
  });

  it("a disputed claim locks the five fields for every editor and an overturn keeps them locked for the new owner", async () => {
    await inRollback(async (tx) => {
      await stagePoster(tx);
      const { competitionId } = await createPublishedBase();
      const first = await seedOrganizer(tx, "pertama");
      const second = await seedOrganizer(tx, "kedua");
      const staff = await seedUser(tx, "staf", { role: "platform_ops" });
      const firstClaim = await fileMoveClaim(competitionId, first, "staff_check");
      const approved = await decideClaim(staff, firstClaim.body.claimId, {
        action: "approve",
        note: null,
      });
      expect(approved.status).toBe(200);
      const disputed = await fileMoveClaim(competitionId, second, "staff_check");
      expect(disputed.body.outcome).toBe("disputed");
      const workspaceStaff = await seedUser(tx, "anggota_staf");
      await seedMembership(tx, first.workspaceId, workspaceStaff.id, "institution_staff");

      await expectWebsiteLockedByClaim(tx, competitionId, first.user);
      await expectWebsiteLockedByClaim(tx, competitionId, workspaceStaff);
      const overturned = await decideClaim(staff, disputed.body.claimId, {
        action: "overturn",
        note: "Bukti kedua lebih kuat.",
      });
      actAs(first.user);
      const previousOwner = await patchRepost(competitionId, { title: "Judul lama pemilik" });

      expect(overturned.status).toBe(200);
      expect(previousOwner.status).toBe(409);
      expect(previousOwner.body.error.code).toBe("repost_claimed");
      await expectWebsiteLockedByClaim(tx, competitionId, second.user);
    });
  });

  it("a restored take-down claim unlocks the five fields", async () => {
    await inRollback(async (tx) => {
      const poster = await stagePoster(tx);
      const { competitionId } = await createPublishedBase();
      const organizer = await seedOrganizer(tx, "penyelenggara");
      actAs(organizer.user);
      const filed = await reply(
        await claimRoute(
          jsonRequest("POST", { method: "staff_check", claimAction: "take_down" }),
          paramsOf(competitionId),
        ),
      );
      const staff = await seedUser(tx, "staf", { role: "platform_ops" });
      const approved = await decideClaim(staff, filed.body.claimId, {
        action: "approve",
        note: null,
      });
      expect(approved.status).toBe(200);
      const [claimed] = await tx
        .select({
          claimedAt: schema.competitions.claimedAt,
          takenDownAt: schema.competitions.takenDownAt,
        })
        .from(schema.competitions)
        .where(eq(schema.competitions.id, competitionId));
      expect(claimed?.claimedAt).not.toBeNull();
      expect(claimed?.takenDownAt).not.toBeNull();
      actAs(staff, "platform_ops");

      const restored = await reply(
        await restoreRoute(jsonRequest("POST"), paramsOf(competitionId)),
      );
      actAs(poster);
      const saved = await patchRepost(competitionId, {
        organizerWebsiteUrl: "https://situs.example/baru",
      });

      expect(restored.status).toBe(200);
      expect(saved.status).toBe(200);
    });
  });

  it("a changed original post link is refused when another listing holds it", async () => {
    await inRollback(async (tx) => {
      await stagePoster(tx);
      const heldLink = `https://instagram.com/p/${freshPart()}`;
      await createPublishedBase(lombaFields({ originalPostUrl: heldLink }));
      const { competitionId } = await createPublishedBase();

      const refused = await patchRepost(competitionId, { originalPostUrl: heldLink });

      expect(refused.status).toBe(409);
      expect(refused.body.error.code).toBe("repost_link_exists");
      expect((await rowOf(tx, competitionId)).originalPostUrl).not.toBe(heldLink);
    });
  });

  it("a draft may still change the source facts", async () => {
    await inRollback(async (tx) => {
      await stagePoster(tx);
      const competitionId = await createBaseDraft();

      const changed = await patchRepost(competitionId, { sourceAccount: "@akunbaru" });

      expect(changed.status).toBe(200);
      expect((await rowOf(tx, competitionId)).sourceAccount).toBe("@akunbaru");
    });
  });

  it("a poster's old page is refused, on a new repost and on a save", async () => {
    await inRollback(async (tx) => {
      const poster = await stagePoster(tx);
      const oldPageBody = (): Body => ({
        ...lombaFields(),
        registrationUrl: `https://lomba.example/daftar/${freshPart()}`,
      });
      const refusal = {
        status: 400,
        body: {
          error: {
            code: "repost_page_outdated",
            message: OUTDATED_PAGE_MESSAGE,
            details: { fields: ["body"] },
          },
        },
      };

      const refusedNew = await postDraft(oldPageBody());
      const created = await competitionsOf(tx, poster.id);
      expect({ refusedNew, created }).toEqual({ refusedNew: refusal, created: [] });

      const competitionId = await createBaseDraft();
      const rowBefore = await rowOf(tx, competitionId);
      const cabangBefore = await categoryRowsOf(tx, competitionId);

      const refusedSave = await patchRepost(competitionId, oldPageBody());

      expect(refusedSave).toEqual(refusal);
      expect(await rowOf(tx, competitionId)).toEqual(rowBefore);
      expect(await categoryRowsOf(tx, competitionId)).toEqual(cabangBefore);
    });
  });

  it("poster edits and takes down before a claim", async () => {
    await inRollback(async (tx) => {
      const poster = await stagePoster(tx);
      const fields = lombaFields();
      const { competitionId } = await createPublishedBase(fields);
      expect(await contactCountOf(tx, competitionId)).toBe(1);

      const edited = await patchRepost(
        competitionId,
        cabangTextSave(fields, "Deskripsi yang diperbaiki."),
      );
      const taken = await takedownRepost(competitionId);

      expect(edited.status).toBe(200);
      expect(taken.status).toBe(200);
      const row = await rowOf(tx, competitionId);
      expect(await cabangTextsOf(tx, competitionId)).toEqual(
        Array(3).fill("Deskripsi yang diperbaiki."),
      );
      expect(row.takenDownKind).toBe("poster");
      expect(row.takenDownReason).toBe(TAKEDOWN_REASON);
      expect(row.takenDownByUserId).toBe(poster.id);
      expect(row.takenDownAt).not.toBeNull();
      expect(await contactCountOf(tx, competitionId)).toBe(0);
      expect(enqueueCompetitionSearchSync).toHaveBeenCalledWith({
        competitionId,
        action: "remove",
      });
    });
  });

  it("lists the stored reason of a taken-down repost for its poster", async () => {
    await inRollback(async (tx) => {
      const poster = await stagePoster(tx);
      const { competitionId: takenDownId } = await createPublishedBase();
      const { competitionId: stillPublishedId } = await createPublishedBase();
      const taken = await takedownRepost(takenDownId);

      const mine = await listMyManualReposts(poster.id, tx);

      expect(taken.status).toBe(200);
      const reasonOf = (id: string) => mine.find((item) => item.id === id)?.takenDownReason;
      expect(reasonOf(takenDownId)).toBe(TAKEDOWN_REASON);
      expect(reasonOf(stillPublishedId)).toBeNull();
    });
  });

  it("takedown with an open whole-listing request is an organiser request", async () => {
    await inRollback(async (tx) => {
      await stagePoster(tx);
      const { competitionId } = await createPublishedBase();
      // Planted directly: the public request form is a later step.
      await tx.insert(schema.repostTakedownRequests).values({
        competitionId,
        requesterEmail: "penyelenggara@example.test",
        reason: "Kami penyelenggara dan meminta lomba ini diturunkan.",
        scope: "whole_listing",
        status: "open",
      });

      const taken = await takedownRepost(competitionId);

      expect(taken.status).toBe(200);
      const row = await rowOf(tx, competitionId);
      expect(row.takenDownKind).toBe("organizer_request");
      expect(row.takenDownReason).toBe(TAKEDOWN_REASON);
    });
  });

  it("the poster's takedown closes every open request of the repost and leaves a decided one", async () => {
    await inRollback(async (tx) => {
      const poster = await stagePoster(tx);
      const { competitionId } = await createPublishedBase();
      const reason = "Kami penyelenggara dan meminta lomba ini diturunkan.";
      // Planted directly: the public request form is a later step.
      const planted = await tx
        .insert(schema.repostTakedownRequests)
        .values([
          {
            competitionId,
            requesterEmail: "satu@example.test",
            reason,
            scope: "whole_listing",
            status: "open",
          },
          {
            competitionId,
            requesterEmail: "dua@example.test",
            reason,
            scope: "whole_listing",
            status: "open",
          },
          {
            competitionId,
            requesterEmail: "tiga@example.test",
            reason,
            scope: "whole_listing",
            status: "dismissed",
            decidedAt: new Date("2020-01-01T00:00:00Z"),
          },
        ])
        .returning({ id: schema.repostTakedownRequests.id });

      const taken = await takedownRepost(competitionId);

      expect(taken.status).toBe(200);
      const rows = await tx
        .select()
        .from(schema.repostTakedownRequests)
        .where(eq(schema.repostTakedownRequests.competitionId, competitionId));
      expect(planted).toHaveLength(3);
      const byEmail = new Map(rows.map((row) => [row.requesterEmail, row]));
      expect(byEmail.get("satu@example.test")?.status).toBe("done");
      expect(byEmail.get("satu@example.test")?.decidedByUserId).toBe(poster.id);
      expect(byEmail.get("dua@example.test")?.status).toBe("done");
      expect(byEmail.get("tiga@example.test")?.status).toBe("dismissed");
    });
  });

  it("an account whose host trust was removed may still take a post down or delete a draft", async () => {
    await inRollback(async (tx) => {
      const poster = await stagePoster(tx);
      const { competitionId } = await createPublishedBase();
      const draftId = await createBaseDraft();
      // Planted directly: staff remove host trust through a screen this step does not touch.
      await tx
        .update(schema.users)
        .set({ hostTrustRemovedAt: new Date() })
        .where(eq(schema.users.id, poster.id));

      const refusedEdit = await patchRepost(
        competitionId,
        cabangTextSave(lombaFields(), "Setelah dicabut."),
      );
      const taken = await takedownRepost(competitionId);
      const deleted = await deleteRepost(draftId);

      expect(refusedEdit.status).toBe(403);
      expect(refusedEdit.body.error.code).toBe("host_trust_removed");
      expect(taken.status).toBe(200);
      expect((await rowOf(tx, competitionId)).takenDownAt).not.toBeNull();
      expect(deleted.status).toBe(200);
      expect((await rowOf(tx, draftId)).deletedAt).not.toBeNull();
    });
  });

  it("an account whose email is no longer confirmed is still refused a takedown and a draft delete", async () => {
    await inRollback(async (tx) => {
      const poster = await stagePoster(tx);
      const { competitionId } = await createPublishedBase();
      const draftId = await createBaseDraft();
      // Planted directly: no route un-confirms an email.
      await tx
        .update(schema.users)
        .set({ emailVerified: null })
        .where(eq(schema.users.id, poster.id));

      const taken = await takedownRepost(competitionId);
      const deleted = await deleteRepost(draftId);

      for (const refused of [taken, deleted]) {
        expect(refused.status).toBe(403);
        expect(refused.body.error.code).toBe("repost_email_not_confirmed");
      }
      expect((await rowOf(tx, competitionId)).takenDownAt).toBeNull();
      expect((await rowOf(tx, draftId)).deletedAt).toBeNull();
    });
  });

  it("claimed repost is refused", async () => {
    await inRollback(async (tx) => {
      await stagePoster(tx);
      const { competitionId } = await createPublishedBase();
      // Planted directly: the claim is a later step.
      await tx
        .update(schema.competitions)
        .set({ claimedAt: new Date() })
        .where(eq(schema.competitions.id, competitionId));

      const edited = await patchRepost(
        competitionId,
        cabangTextSave(lombaFields(), "Setelah klaim."),
      );
      const taken = await takedownRepost(competitionId);

      for (const refused of [edited, taken]) {
        expect(refused.status).toBe(409);
        expect(refused.body.error.code).toBe("repost_claimed");
      }
      const row = await rowOf(tx, competitionId);
      expect(await cabangTextsOf(tx, competitionId)).not.toContain("Setelah klaim.");
      expect(row.takenDownAt).toBeNull();
    });
  });
});

// ── The session match ────────────────────────────────────────────────────────────────────────

describeDb("the session match (real database)", () => {
  it("session mismatch is refused on every mutation route", async () => {
    await inRollback(async (tx) => {
      const poster = await stagePoster(tx);
      const { competitionId, imageIds } = await createBaseDraftWithImages();
      const before = await rowOf(tx, competitionId);
      const auditBefore = (await workspaceAuditRowsOf(tx, competitionId)).length;
      const otherUser = await seedUser(tx, "akun_lain");
      routeState.expectedUserIdOverride = otherUser.id;
      const calls: MutationCall[] = [
        ["POST", () => postDraft(lombaFields())],
        ...mutationCallsOn(competitionId, imageIds),
      ];

      for (const [name, call] of calls) {
        const refused = await call();
        expect(refused.status, name).toBe(409);
        expect(refused.body.error.code, name).toBe("session_user_mismatch");
      }

      const after = await rowOf(tx, competitionId);
      expect(after.title).toBe(BASE_TITLE);
      expect(after.status).toBe("draft");
      expect(after.deletedAt).toBeNull();
      expect(after.updatedAt).toEqual(before.updatedAt);
      expect((await imageRowsOf(tx, competitionId)).map((image) => image.id)).toEqual(imageIds);
      expect(await competitionsOf(tx, poster.id)).toHaveLength(1);
      expect(await workspaceAuditRowsOf(tx, competitionId)).toHaveLength(auditBefore);
    });
  });
});

// ── The checks of publish ────────────────────────────────────────────────────────────────────

describeDb("duplicate links and a close that has passed (real database)", () => {
  it("duplicate link and past close hold", async () => {
    await inRollback(async (tx) => {
      await stagePoster(tx);
      const fields = lombaFields();
      const { competitionId: firstId } = await createPublishedBase(fields);
      const first = await rowOf(tx, firstId);

      const sameRegistrationLink = await postDraft(lombaFields({ signUpUrl: signUpUrlOf(fields) }));
      const sameOriginalLink = await postDraft(
        lombaFields({ originalPostUrl: fields.originalPostUrl }),
      );
      const pastCloseId = await createBaseDraft(
        lombaFields({
          categories: [{ ...cabangA(), registrationEnd: { date: "2020-01-15", time: null } }],
        }),
      );
      const pastClose = await publishRepost(pastCloseId);

      for (const refused of [sameRegistrationLink, sameOriginalLink]) {
        expect(refused.status).toBe(409);
        expect(refused.body.error.code).toBe("repost_link_exists");
        expect(refused.body.error.message).toBe("Lomba ini sudah ada di Lombakita.");
      }
      expect(sameRegistrationLink.body.error.details.listingPath).toBe(
        `/competitions/info-lomba/${first.slug}`,
      );
      expect(sameOriginalLink.body.error.details.listingPath).toBeUndefined();
      expect(pastClose.status).toBe(400);
      expect(pastClose.body.error.code).toBe("repost_registration_closed");
      expect(pastClose.body.error.message).toBe("Pendaftaran lomba ini sudah ditutup.");
      expect((await rowOf(tx, pastCloseId)).status).toBe("draft");
      const savedOriginalLink = await patchRepost(pastCloseId, {
        originalPostUrl: fields.originalPostUrl,
      });
      expect(savedOriginalLink.body.error.code).toBe("repost_link_exists");
      expect(savedOriginalLink.body.error.details.listingPath).toBeUndefined();
    });
  });
});

// ── How to register and chat links ───────────────────────────────────────────────────────────

const CHAT_LINK = "https://wa.me/6281200000001";
const OTHER_CHAT_LINK = "https://wa.me/6281200000002";
const HOW_TO_REGISTER = "Kirim email ke panitia.";

// One cabang that registers through a chat and a text, and one that registers through a form.
const chatAndFormCabang = (): Body[] => [
  { ...cabangA(), registrationUrl: CHAT_LINK, registrationInstructions: HOW_TO_REGISTER },
  cabangC(),
];

// Staff remove the contact of a published repost on a request for it.
const removeContactAsStaff = async (tx: Database, competitionId: string): Promise<void> => {
  const [contact] = await tx
    .select({ id: schema.competitionContacts.id })
    .from(schema.competitionContacts)
    .where(eq(schema.competitionContacts.competitionId, competitionId));
  const requested = await reply(
    await requestTakedownRoute(
      jsonRequest("POST", {
        requesterEmail: "panitia@contoh.test",
        reason: "Nomor saya tidak boleh tampil.",
        scope: "own_contact_only",
        contactId: contact!.id,
      }),
      paramsOf(competitionId),
    ),
  );
  expect(requested.status).toBe(201);
  const staff = await seedUser(tx, "staf", { role: "platform_ops" });
  actAs(staff, "platform_ops");
  const decided = await decideTakedownRoute(jsonRequest("POST", { action: "remove_contact" }), {
    params: Promise.resolve({ requestId: requested.body.id }),
  });
  expect(decided.status).toBe(200);
};

const registrationContactsOf = async (tx: Database, competitionId: string) => {
  const cabang = await categoryRowsOf(tx, competitionId);
  return cabang.map((row) => [row.registrationUrl, row.registrationInstructions]);
};

describeDb("how to register and chat links of a poster's repost (real database)", () => {
  it("the poster cannot change how to register after staff removed a contact, and can still set a form link", async () => {
    await inRollback(async (tx) => {
      const poster = await stagePoster(tx);
      const fields = lombaFields({ categories: chatAndFormCabang() });
      const { competitionId } = await createPublishedBase(fields);
      await removeContactAsStaff(tx, competitionId);
      actAs(poster);
      const [chatCabang, formCabang] = fields.categories as Body[];

      const changedText = await patchRepost(competitionId, {
        categories: [{ ...chatCabang, registrationInstructions: "Hubungi 0812." }, formCabang],
      });
      const newFormLink = await patchRepost(competitionId, {
        categories: [
          chatCabang,
          { ...formCabang, registrationUrl: "https://forms.gle/formulirbaru" },
        ],
      });

      expect(changedText.status).toBe(409);
      expect(changedText.body.error.code).toBe("repost_field_locked");
      expect(changedText.body.error.details.fields).toEqual(["categoryRegistrationInstructions"]);
      expect(newFormLink.status).toBe(200);
    });
  });

  it("the poster keeps a chat link the repost already holds and cannot add another", async () => {
    await inRollback(async (tx) => {
      const poster = await stagePoster(tx);
      const fields = lombaFields({ categories: chatAndFormCabang() });
      const { competitionId } = await createPublishedBase(fields);
      await removeContactAsStaff(tx, competitionId);
      actAs(poster);
      const [chatCabang, formCabang] = fields.categories as Body[];

      const kept = await patchRepost(competitionId, { categories: [chatCabang, formCabang] });
      const added = await patchRepost(competitionId, {
        categories: [chatCabang, { ...formCabang, registrationUrl: OTHER_CHAT_LINK }],
      });

      expect(kept.status).toBe(200);
      expect(added.status).toBe(409);
      expect(added.body.error.code).toBe("repost_field_locked");
      expect(added.body.error.details.fields).toEqual(["categoryRegistrationUrls"]);
    });
  });

  it("the text and the chat link are gone after a takedown by the poster and after a draft delete", async () => {
    await inRollback(async (tx) => {
      await stagePoster(tx);
      const { competitionId: publishedId } = await createPublishedBase(
        lombaFields({ categories: chatAndFormCabang() }),
      );
      const draftId = await createBaseDraft(lombaFields({ categories: chatAndFormCabang() }));
      const formLinkOf = async (competitionId: string) =>
        (await categoryRowsOf(tx, competitionId))[1]?.registrationUrl;
      const publishedFormLink = await formLinkOf(publishedId);
      const draftFormLink = await formLinkOf(draftId);

      const takenDown = await takedownRepost(publishedId);
      const deleted = await deleteRepost(draftId);

      expect(takenDown.status).toBe(200);
      expect(deleted.status).toBe(200);
      expect(await registrationContactsOf(tx, publishedId)).toEqual([
        [null, null],
        [publishedFormLink, null],
      ]);
      expect(await registrationContactsOf(tx, draftId)).toEqual([
        [null, null],
        [draftFormLink, null],
      ]);
    });
  });
});

// ── The audit ────────────────────────────────────────────────────────────────────────────────

describeDb("the audit of a poster's actions (real database)", () => {
  it("each poster action writes its audit row", async () => {
    await inRollback(async (tx) => {
      const poster = await stagePoster(tx);
      const house = await houseWorkspaceOf(tx);
      const fields = lombaFields();
      const competitionId = await createBaseDraft(fields);
      const updated = await patchRepost(
        competitionId,
        cabangTextSave(fields, "Deskripsi tambahan."),
      );
      const firstImageId = await uploadAndAttachImage(competitionId);
      const secondImageId = await uploadAndAttachImage(competitionId);
      const reordered = await reorderImages(competitionId, [secondImageId, firstImageId]);
      const removed = await removeImage(competitionId, firstImageId);
      const published = await publishRepost(competitionId);
      const taken = await takedownRepost(competitionId);
      for (const step of [updated, reordered, removed, published, taken]) {
        expect(step.status).toBe(200);
      }

      const rows = await workspaceAuditRowsOf(tx, competitionId);

      const countOf = (action: string) => rows.filter((row) => row.action === action).length;
      expect(countOf(MANUAL_REPOST_AUDIT_ACTIONS.created)).toBe(1);
      expect(countOf(MANUAL_REPOST_AUDIT_ACTIONS.updated)).toBe(1);
      expect(countOf(MANUAL_REPOST_AUDIT_ACTIONS.imageAttached)).toBe(2);
      expect(countOf(MANUAL_REPOST_AUDIT_ACTIONS.imagesReordered)).toBe(1);
      expect(countOf(MANUAL_REPOST_AUDIT_ACTIONS.imageRemoved)).toBe(1);
      expect(countOf(MANUAL_REPOST_AUDIT_ACTIONS.published)).toBe(1);
      expect(countOf(MANUAL_REPOST_AUDIT_ACTIONS.takenDown)).toBe(1);
      expect(rows).toHaveLength(8);
      for (const row of rows) {
        expect(row.actorUserId).toBe(poster.id);
        expect(row.institutionId).toBe(house.id);
      }
      const shown = JSON.stringify(rows.map((row) => row.metadata));
      expect(shown).not.toContain(BASE_TITLE);
      expect(shown).not.toContain(String(fields.sourceAccount));
      expect(shown).not.toContain(signUpUrlOf(fields));
      expect(shown).not.toContain("Deskripsi tambahan.");
      expect(await operatorAuditRowsOf(tx, competitionId)).toHaveLength(0);
    });
  });

  it("draft delete", async () => {
    await inRollback(async (tx) => {
      const poster = await stagePoster(tx);
      const draftId = await createBaseDraft();
      const publishedId = (await createPublishedBase()).competitionId;

      const deleted = await deleteRepost(draftId);
      const refused = await deleteRepost(publishedId);

      expect(deleted.status).toBe(200);
      expect((await rowOf(tx, draftId)).deletedAt).not.toBeNull();
      const rows = await workspaceAuditRowsOf(tx, draftId);
      const deletedRows = rows.filter(
        (row) => row.action === MANUAL_REPOST_AUDIT_ACTIONS.draftDeleted,
      );
      expect(deletedRows).toHaveLength(1);
      expect(deletedRows[0]?.actorUserId).toBe(poster.id);
      expect(refused.status).toBe(409);
      expect(refused.body.error.code).toBe("repost_not_draft");
      expect((await rowOf(tx, publishedId)).deletedAt).toBeNull();
    });
  });
});

describeDb("the address of a draft (real database)", () => {
  const slugOf = async (tx: Database, competitionId: string): Promise<string> =>
    (await rowOf(tx, competitionId)).slug;

  it("gives every draft whose title makes no address one of its own, past the count one word allows", async () => {
    await inRollback(async (tx) => {
      await stagePoster(tx);
      const untitledDraftCount = MAX_SLUG_ATTEMPTS + 2;

      const slugs: string[] = [];
      for (let made = 0; made < untitledDraftCount; made += 1) {
        const created = await postDraft({ title: "!!!" });
        expect(created.status, `draft ${made + 1}`).toBe(201);
        slugs.push(await slugOf(tx, created.body.repost.id));
      }

      expect(new Set(slugs).size).toBe(untitledDraftCount);
      expect(slugs.every((slug) => /^draf-[0-9a-f]{8}$/.test(slug))).toBe(true);
    });
  });

  it("follows the title of a draft and stays once the repost is published", async () => {
    await inRollback(async (tx) => {
      await stagePoster(tx);
      const part = freshPart();
      const created = await postDraft({ title: `Draf ${part}` });
      const draftId = created.body.repost.id;

      const titled = await patchRepost(draftId, lombaFields({ title: `Lomba Esai ${part}` }));
      const afterTitle = await slugOf(tx, draftId);
      const retitled = await patchRepost(draftId, { title: `Lomba Puisi ${part}` });
      const afterRetitle = await slugOf(tx, draftId);
      await uploadAndAttachImage(draftId);
      const published = await publishRepost(draftId);
      const edited = await patchRepost(draftId, { title: `Lomba Cerpen ${part}` });

      expect([titled.status, retitled.status, published.status, edited.status]).toEqual([
        200, 200, 200, 200,
      ]);
      expect(afterTitle).toBe(`lomba-esai-${part}`);
      expect(afterRetitle).toBe(`lomba-puisi-${part}`);
      expect(await rowOf(tx, draftId)).toMatchObject({
        title: `Lomba Cerpen ${part}`,
        slug: `lomba-puisi-${part}`,
      });
    });
  });

  it("takes the next free address when another lomba of the institution holds the title's", async () => {
    await inRollback(async (tx) => {
      await stagePoster(tx);
      const title = `Lomba Debat ${freshPart()}`;
      const firstId = await createBaseDraft(lombaFields({ title }));
      const second = await postDraft({ title: `Draf ${freshPart()}` });

      const saved = await patchRepost(second.body.repost.id, { title });

      const firstSlug = await slugOf(tx, firstId);
      expect(saved.status).toBe(200);
      expect(await slugOf(tx, second.body.repost.id)).toBe(`${firstSlug}-2`);
    });
  });

  it("refuses to clear the title of a draft and keeps its address", async () => {
    await inRollback(async (tx) => {
      await stagePoster(tx);
      const draftId = await createBaseDraft(lombaFields({ title: `Lomba Poster ${freshPart()}` }));
      const before = await slugOf(tx, draftId);

      const refused = await patchRepost(draftId, { title: "" });

      expect(refused.status).toBe(400);
      expect(refused.body.error.details.fields).toEqual(["title"]);
      expect(await slugOf(tx, draftId)).toBe(before);
    });
  });
});

const getPoster = async (competitionId: string, imageId: string): Promise<Response> => {
  routeState.presignGet.mockClear();
  return posterRoute(
    new Request(`http://localhost/api/v1/competitions/${competitionId}/poster/${imageId}`),
    { params: Promise.resolve({ competitionId, imageId }) },
  );
};

const expectPosterRefused = async (response: Response): Promise<void> => {
  expect(response.status).toBe(404);
  expect(await response.text()).toBe("Poster tidak ditemukan.");
  expect(routeState.presignGet).not.toHaveBeenCalled();
};

describeDb("the poster route of a manual repost (real database)", () => {
  it("opens a manual repost poster only for a signed-in viewer who is not suspended", async () => {
    await inRollback(async (tx) => {
      await stagePoster(tx);
      const { competitionId, imageIds } = await createPublishedBase();
      const imageId = imageIds[1]!;
      const [row] = await tx
        .select({ r2Key: schema.competitionImages.r2Key })
        .from(schema.competitionImages)
        .where(eq(schema.competitionImages.id, imageId));
      const r2Key = row!.r2Key;

      routeState.viewerSession = null;
      await expectPosterRefused(await getPoster(competitionId, imageId));

      routeState.viewerSession = {
        user: { id: randomUUID(), role: "candidate", suspendedAt: "2026-12-10T00:00:00.000Z" },
      };
      await expectPosterRefused(await getPoster(competitionId, imageId));

      routeState.viewerSession = { user: { id: randomUUID(), role: "candidate" } };
      const opened = await getPoster(competitionId, imageId);

      expect(opened.status).toBe(302);
      expect(opened.headers.get("Location")).toBe(`https://r2.test/get/${r2Key}?signed=1`);
      expect(opened.headers.get("Cache-Control")).toBe("private, no-store");
      expect(routeState.presignGet.mock.calls).toEqual([
        [
          r2Key,
          300,
          {
            responseContentType: "image/png",
            responseContentDisposition: buildContentDisposition("inline", "poster-2.png"),
          },
        ],
      ]);
    });
  });

  it("refuses a manual repost poster to a session with no role, and opens it to the same session with a role", async () => {
    await inRollback(async (tx) => {
      await stagePoster(tx);
      const { competitionId, imageIds } = await createPublishedBase();
      const imageId = imageIds[1]!;

      const viewerId = randomUUID();
      routeState.viewerSession = { user: { id: viewerId } };
      await expectPosterRefused(await getPoster(competitionId, imageId));

      routeState.viewerSession = { user: { id: viewerId, role: "candidate" } };
      const opened = await getPoster(competitionId, imageId);

      expect(opened.status).toBe(302);
      expect(opened.headers.get("Cache-Control")).toBe("private, no-store");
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
    name: "a poster's save of a published repost",
    needsDraft: false,
    action: "upsert",
    send: (id: string) =>
      patchRoute(
        jsonRequest("PATCH", cabangTextSave(lombaFields(), "Deskripsi baru.")),
        paramsOf(id),
      ),
  },
  {
    name: "a poster's publish",
    needsDraft: true,
    action: "upsert",
    send: (id: string) => publishRoute(jsonRequest("POST"), paramsOf(id)),
  },
  {
    name: "a poster's takedown",
    needsDraft: false,
    action: "remove",
    send: (id: string) => takedownRoute(jsonRequest("POST", {}), paramsOf(id)),
  },
];

describe.skipIf(skipWithoutDatabase)(
  "the search request of a poster's write (real database)",
  () => {
    const stageWrite = async (tx: Database, needsDraft: boolean): Promise<string> => {
      await stagePoster(tx);
      const competitionId = needsDraft
        ? (await createBaseDraftWithImages()).competitionId
        : (await createPublishedBase()).competitionId;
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
          await stagePoster(tx, "orang_lain");

          const refused = await reply(await send(competitionId));

          expect(refused.status).toBeGreaterThanOrEqual(400);
          expect(refused.status).toBeLessThan(500);
          expect(enqueueCompetitionSearchSync).not.toHaveBeenCalled();
        });
      },
    );
  },
);
