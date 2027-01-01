// @vitest-environment node

// The takedown requests and the staff decisions on a repost, through the real route handlers
// against real rows. The session and the connection are staged per request (this process has
// neither a cookie nor a pooled client), and the role gate is the real assertSessionRole. The
// internet-address bound runs over an in-memory fixed window in place of Redis. Every test runs in a
// transaction that is rolled back. Every repost is built through the staff routes or the manual
// routes. A row is written directly only for the accounts and workspaces, for one report in each
// report test, for a cross-column link that no save reaches, and for a hosted competition. Each
// such place says so.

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
import { asSentByRepostForm, requestCabangOf } from "@/server/testing/repost-cabang-seed";

const routeState = vi.hoisted(() => ({
  transaction: null as Database | null,
  actorUserId: null as string | null,
  actorRole: "platform_ops" as string,
  storedObjects: new Map<string, { sizeBytes: number; contentType: string | null }>(),
  deletedKeys: [] as string[],
  windowCounts: new Map<string, number>(),
}));

// after() needs the request scope of the framework, so its task runs at once here.
vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  after: (task: () => unknown) => void task(),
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
  generatePresignedPutUrl: vi.fn(async (fileKey: string) => `https://r2.test/${fileKey}?signed=1`),
  generatePresignedGetUrl: async (fileKey: string) => `https://r2.test/get/${fileKey}?signed=1`,
  headObject: async (fileKey: string) => routeState.storedObjects.get(fileKey) ?? null,
  deleteObject: async (fileKey: string) => {
    routeState.deletedKeys.push(fileKey);
  },
}));

vi.mock("@/server/db/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/db/client")>();
  return {
    ...actual,
    getDb: () => routeState.transaction ?? actual.getDb(),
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
import { POST as manualCreateRoute } from "@/app/api/v1/reposts/route";
import { PATCH as manualPatchRoute } from "@/app/api/v1/reposts/[competitionId]/route";
import { POST as manualPublishRoute } from "@/app/api/v1/reposts/[competitionId]/publish/route";
import { POST as manualImageUploadRoute } from "@/app/api/v1/reposts/[competitionId]/image-upload-url/route";
import { POST as manualAttachImageRoute } from "@/app/api/v1/reposts/[competitionId]/images/route";
import { POST as staffCreateRoute } from "@/app/api/platform-ops/reposts/route";
import {
  DELETE as staffDeleteRoute,
  PATCH as staffPatchRoute,
} from "@/app/api/platform-ops/reposts/[competitionId]/route";
import { POST as staffPublishRoute } from "@/app/api/platform-ops/reposts/[competitionId]/publish/route";
import { POST as manualTakedownRoute } from "@/app/api/v1/reposts/[competitionId]/takedown/route";
import { POST as staffTakedownRoute } from "@/app/api/platform-ops/reposts/[competitionId]/takedown/route";
import { POST as staffImageUploadRoute } from "@/app/api/platform-ops/reposts/[competitionId]/image-upload-url/route";
import { POST as staffAttachImageRoute } from "@/app/api/platform-ops/reposts/[competitionId]/images/route";
import { POST as requestTakedownRoute } from "@/app/api/v1/reposts/[competitionId]/takedown-requests/route";
import { GET as queueRoute } from "@/app/api/platform-ops/reposts/takedown-requests/route";
import { POST as decideRoute } from "@/app/api/platform-ops/reposts/takedown-requests/[requestId]/route";
import { POST as restoreRoute } from "@/app/api/platform-ops/reposts/[competitionId]/restore/route";
import { POST as moderationTakedownRoute } from "@/app/api/platform-ops/reposts/[competitionId]/moderation-takedown/route";
import { POST as claimRoute } from "@/app/api/v1/reposts/[competitionId]/claims/route";
import { POST as decideClaimRoute } from "@/app/api/platform-ops/reposts/claims/[claimId]/route";
import {
  getPublicCompetitionDetail,
  listPublicCompetitions,
} from "@/server/competitions/competition-public-service";
import { loadRepostCategories } from "@/server/reposts/repost-category-store";
import { loadRepostGuidebooks } from "@/server/reposts/repost-guidebook-list";
import {
  countOpenTakedownRequests,
  listTakedownQueue,
  listTakedownQueueSection,
  releaseRepostLinks,
  REPOST_MODERATION_AUDIT_EVENTS,
  takedownRepostForReports,
} from "@/server/reposts/repost-moderation-service";
import { loadRepostContacts } from "@/server/reposts/repost-write-steps";
import { generatePresignedPutUrl } from "@/server/storage/r2.client";
import {
  COMPETITION_INDEX_COLUMNS,
  publishedCompetitionsFilter,
} from "@/server/search/competition-index-documents";

const DAY_MS = 24 * 60 * 60 * 1000;
const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;
const BASE_TITLE = "Lomba Uji Penurunan";
const LOMBA_DESCRIPTION = "Deskripsi lomba uji lama.";
const CABANG_ONE_DESCRIPTION = "Deskripsi cabang satu lama.";
const CABANG_TWO_TITLE = "Cabang Rencana Bisnis";
const CABANG_TWO_DESCRIPTION = "Deskripsi cabang dua lama.";
const CONTACT_ONE = { name: "Sari Panitia Lama", phone: "081234567890", roleLabel: "Humas" };
const CONTACT_TWO = { name: "Budi Pendamping Lama", phone: "081298765432", roleLabel: "Ketua" };
const REQUESTER_EMAIL = "penyelenggara.nyata@contoh.test";
const REQUEST_REASON = "Kami penyelenggara asli dan tidak mengizinkan unggahan ulang ini.";
const STAFF_NOTE = "Diperiksa staf lewat surel penyelenggara.";
const REQUESTER_IP = "198.51.100.9";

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
  routeState.storedObjects.clear();
  routeState.deletedKeys.length = 0;
  routeState.windowCounts.clear();
});

const freshPart = (): string => randomUUID().slice(0, 8);

// ── Planted rows ─────────────────────────────────────────────────────────────────────────────

type SeededUser = { id: string; name: string; email: string };

// Planted directly: the account seeds. An elevated account is the one fact isPublishTrustSatisfied
// reads for a workspace the account runs.
const seedUser = async (
  tx: Database,
  label: string,
  options: { role?: AppRole; isElevated?: boolean } = {},
): Promise<SeededUser> => {
  const suffix = freshPart();
  const name = `Nama ${label} ${suffix}`;
  const email = `${label}_${suffix}@example.test`;
  const now = new Date();
  const [row] = await tx
    .insert(schema.users)
    .values({
      name,
      email,
      username: `${label}_${suffix}`,
      role: options.role ?? "candidate",
      emailVerified: now,
      candidateVerifiedAt: now,
      ...(options.isElevated
        ? { recruiterVerifiedAt: now, recruiterVerificationTier: "elevated" as const }
        : {}),
    })
    .returning({ id: schema.users.id });
  if (!row) throw new Error("No user row");
  return { id: row.id, name, email };
};

// Planted directly: a workspace seed.
const seedWorkspace = async (tx: Database, displayName: string): Promise<string> => {
  const [row] = await tx
    .insert(schema.institutions)
    .values({ displayName, slug: `ruang-${freshPart()}`, institutionType: "company" })
    .returning({ id: schema.institutions.id });
  if (!row) throw new Error("No workspace row");
  return row.id;
};

// Planted directly: a membership seed.
const seedMembership = async (
  tx: Database,
  institutionId: string,
  userId: string,
  membershipRole: "institution_owner" | "institution_staff" | "institution_member",
): Promise<void> => {
  await tx.insert(schema.institutionMemberships).values({ institutionId, userId, membershipRole });
};

const ORGANIZER_DOMAIN = "himpunan.example";

// Planted directly: an organiser account with a confirmed organisation email and a workspace it
// owns, because no route in this file writes either.
const seedOrganizer = async (tx: Database): Promise<{ user: SeededUser; workspaceId: string }> => {
  const user = await seedUser(tx, "penyelenggara");
  await tx.insert(schema.hostOrganizationEmails).values({
    userId: user.id,
    email: `pengurus_${freshPart()}@${ORGANIZER_DOMAIN}`,
    domain: ORGANIZER_DOMAIN,
    confirmedAt: new Date(),
  });
  const workspaceId = await seedWorkspace(tx, `Himpunan Resmi ${freshPart()}`);
  await seedMembership(tx, workspaceId, user.id, "institution_owner");
  return { user, workspaceId };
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

const requestRowOf = async (tx: Database, requestId: string) => {
  const [row] = await tx
    .select()
    .from(schema.repostTakedownRequests)
    .where(eq(schema.repostTakedownRequests.id, requestId));
  if (!row) throw new Error("No request row");
  return row;
};

const requestRowsOf = (tx: Database, competitionId: string) =>
  tx
    .select()
    .from(schema.repostTakedownRequests)
    .where(eq(schema.repostTakedownRequests.competitionId, competitionId));

const contactRowsOf = (tx: Database, competitionId: string) =>
  tx
    .select()
    .from(schema.competitionContacts)
    .where(eq(schema.competitionContacts.competitionId, competitionId))
    .orderBy(asc(schema.competitionContacts.sortOrder));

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

// ── Calls through the real handlers ──────────────────────────────────────────────────────────

type ReplyBody = {
  id: string;
  outcome: string;
  claimId: string;
  repost: { id: string; slug: string; status: string };
  request: { id: string; status: string };
  error: { code: string; message: string; details: { fields: string[]; listingPath?: string } };
  fileKey: string;
  image: { id: string; position: number };
  queue: {
    requests: {
      id: string;
      scope: string;
      contact: { id: string; name: string } | null;
      contactChoices: { id: string; name: string }[];
      repostContent: {
        images: { id: string }[];
        categories: { id: string; title: string; description: string | null }[];
      } | null;
    }[];
    takenDown: { competitionId: string; takenDownKind: string }[];
  };
};

type Reply = { status: number; body: ReplyBody };

const reply = async (response: Response): Promise<Reply> => ({
  status: response.status,
  body: (await response.json()) as ReplyBody,
});

const jsonRequest = (method: string, body?: unknown, headers: Record<string, string> = {}) =>
  new Request("http://localhost/api/test", {
    method,
    headers: {
      "content-type": "application/json",
      ...(routeState.actorUserId === null ? {} : { "x-expected-user-id": routeState.actorUserId }),
      ...headers,
    },
    ...(body === undefined ? {} : { body: JSON.stringify(asSentByRepostForm(body)) }),
  });

const paramsOf = (competitionId: string) => ({ params: Promise.resolve({ competitionId }) });

const requestParamsOf = (requestId: string) => ({ params: Promise.resolve({ requestId }) });

const approveClaim = async (claimId: string): Promise<void> => {
  const approved = await decideClaimRoute(jsonRequest("POST", { action: "approve", note: null }), {
    params: Promise.resolve({ claimId }),
  });
  expect(approved.status).toBe(200);
};

const actAs = (user: { id: string }, role: AppRole): void => {
  routeState.actorUserId = user.id;
  routeState.actorRole = role;
};

type WholeRequest = { scope: "whole_listing" };
type ContactRequest = { scope: "own_contact_only"; contactId?: string };

const requestTakedown = async (
  competitionId: string,
  scope: WholeRequest | ContactRequest = { scope: "whole_listing" },
  address = REQUESTER_IP,
  requesterEmail = REQUESTER_EMAIL,
): Promise<Reply> =>
  reply(
    await requestTakedownRoute(
      jsonRequest(
        "POST",
        { requesterEmail, reason: REQUEST_REASON, ...scope },
        { "x-forwarded-for": address },
      ),
      paramsOf(competitionId),
    ),
  );

const decide = async (requestId: string, body: unknown): Promise<Reply> =>
  reply(await decideRoute(jsonRequest("POST", body), requestParamsOf(requestId)));

// The staff session is staged by the caller.
const takeDownForReports = async (
  competitionId: string,
  body: Body = { note: STAFF_NOTE },
): Promise<Reply> =>
  reply(await moderationTakedownRoute(jsonRequest("POST", body), paramsOf(competitionId)));

// ── A complete repost, written through the create, save and image routes ─────────────────────

const futureDate = (days: number): string =>
  new Date(Date.now() + days * DAY_MS).toISOString().slice(0, 10);

const yesterdayInWib = (): string =>
  new Date(Date.now() + WIB_OFFSET_MS - DAY_MS).toISOString().slice(0, 10);

type Body = Record<string, unknown>;

const cabangOne = (): Body => ({
  title: "Cabang Olimpiade",
  registrationEnd: { date: futureDate(10), time: null },
  audience: ["sma_smk"],
  mode: "individual",
  feeState: "free",
  topics: ["olympiad"],
  description: CABANG_ONE_DESCRIPTION,
});

const cabangTwo = (): Body => ({
  title: CABANG_TWO_TITLE,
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
  description: CABANG_TWO_DESCRIPTION,
});

const cabangThree = (): Body => ({
  title: "Cabang Terbuka",
  registrationEnd: { date: futureDate(3), time: null },
  audience: ["umum"],
  feeState: "not_stated",
  topics: ["olympiad"],
});

// The sign-up link, the place and the description stand on each cabang, and a value a cabang holds
// itself is kept.
const lombaFields = (overrides: Body = {}): Body => {
  const {
    categories = [cabangOne(), cabangTwo(), cabangThree()],
    signUpUrl = `https://lomba.example/daftar/${freshPart()}`,
    ...lomba
  } = overrides;
  const shared = {
    registrationUrl: signUpUrl,
    location: "online",
    description: LOMBA_DESCRIPTION,
  };
  return {
    title: BASE_TITLE,
    organizerDisplayName: "Himpunan Uji",
    organizerWebsiteUrl: "https://himpunan.example",
    sourcePlatform: "instagram",
    sourceAccount: "@himpunanuji",
    originalPostUrl: `https://instagram.com/p/${freshPart()}`,
    contacts: [CONTACT_ONE, CONTACT_TWO],
    ...lomba,
    categories: (categories as Body[]).map((cabang) => ({ ...shared, ...cabang })),
  };
};

type RouteContext = { params: Promise<{ competitionId: string }> };

type Lane = {
  create: (request: Request) => Promise<Response>;
  patch: (request: Request, context: RouteContext) => Promise<Response>;
  publish: (request: Request, context: RouteContext) => Promise<Response>;
  imageUpload: (request: Request, context: RouteContext) => Promise<Response>;
  attachImage: (request: Request, context: RouteContext) => Promise<Response>;
};

const staffLane: Lane = {
  create: staffCreateRoute,
  patch: staffPatchRoute,
  publish: staffPublishRoute,
  imageUpload: staffImageUploadRoute,
  attachImage: staffAttachImageRoute,
};

const manualLane: Lane = {
  create: manualCreateRoute,
  patch: manualPatchRoute,
  publish: manualPublishRoute,
  imageUpload: manualImageUploadRoute,
  attachImage: manualAttachImageRoute,
};

const requestImageGrant = async (lane: Lane, competitionId: string): Promise<Reply> =>
  reply(
    await lane.imageUpload(
      jsonRequest("POST", { mimeType: "image/png", sizeBytes: 2000 }),
      paramsOf(competitionId),
    ),
  );

// Asks for an address and puts an object under the key, as a browser upload does.
const grantAndStoreImage = async (lane: Lane, competitionId: string): Promise<string> => {
  const grant = await requestImageGrant(lane, competitionId);
  expect(grant.status).toBe(201);
  routeState.storedObjects.set(grant.body.fileKey, { sizeBytes: 2000, contentType: "image/png" });
  return grant.body.fileKey;
};

const attachStoredImage = async (
  lane: Lane,
  competitionId: string,
  fileKey: string,
): Promise<Reply> =>
  reply(await lane.attachImage(jsonRequest("POST", { fileKey }), paramsOf(competitionId)));

// Grants and stores one image through the routes, the way the form does, and returns the attach
// answer so a caller can read a refusal.
const uploadAndTryToAttachImage = async (lane: Lane, competitionId: string): Promise<Reply> => {
  const fileKey = await grantAndStoreImage(lane, competitionId);
  return attachStoredImage(lane, competitionId, fileKey);
};

const attachImage = async (lane: Lane, competitionId: string): Promise<string> => {
  const attached = await uploadAndTryToAttachImage(lane, competitionId);
  expect(attached.status).toBe(201);
  return attached.body.image.id;
};

const createBaseDraft = async (lane: Lane, fields: Body = lombaFields()): Promise<string> => {
  const created = await reply(await lane.create(jsonRequest("POST", fields)));
  expect(created.status).toBe(201);
  return created.body.repost.id;
};

const publish = async (lane: Lane, competitionId: string): Promise<Reply> =>
  reply(await lane.publish(jsonRequest("POST"), paramsOf(competitionId)));

// The poster or staff session is staged by the caller. The base Lomba has 3 cabang, 2 contacts and
// 2 images.
const createPublishedBase = async (
  lane: Lane,
  fields: Body = lombaFields(),
): Promise<{ competitionId: string; imageIds: string[] }> => {
  const competitionId = await createBaseDraft(lane, fields);
  const imageIds = [await attachImage(lane, competitionId), await attachImage(lane, competitionId)];
  expect((await publish(lane, competitionId)).status).toBe(200);
  return { competitionId, imageIds };
};

const seedStaff = async (tx: Database, label = "staf"): Promise<SeededUser> => {
  const staff = await seedUser(tx, label, { role: "platform_ops" });
  actAs(staff, "platform_ops");
  return staff;
};

const seedPoster = async (tx: Database, label = "pengunggah"): Promise<SeededUser> => {
  const poster = await seedUser(tx, label);
  actAs(poster, "candidate");
  return poster;
};

const describeDb = describe.skipIf(skipWithoutDatabase);

// ── The request form ─────────────────────────────────────────────────────────────────────────

describeDb("the takedown request of a repost (real database)", () => {
  it("request is stored without a session", async () => {
    await inRollback(async (tx) => {
      await seedStaff(tx);
      const { competitionId } = await createPublishedBase(staffLane);
      routeState.actorUserId = null;

      const stored = await requestTakedown(competitionId, { scope: "whole_listing" });

      expect(stored.status).toBe(201);
      const row = await requestRowOf(tx, stored.body.id);
      expect(row.status).toBe("open");
      expect(row.scope).toBe("whole_listing");
      expect(row.requesterEmail).toBe(REQUESTER_EMAIL);
      expect(row.competitionId).toBe(competitionId);
      expect(row.decidedByUserId).toBeNull();
      expect(Object.keys(row).filter((column) => /ip|address/i.test(column))).toEqual([]);
      expect(Object.values(row).map(String).join("|")).not.toContain(REQUESTER_IP);
    });
  });

  it("request is refused on a draft, a taken-down, a deleted and a hosted competition", async () => {
    await inRollback(async (tx) => {
      const staff = await seedStaff(tx);
      const draftId = await createBaseDraft(staffLane);
      const { competitionId: takenDownId } = await createPublishedBase(staffLane);
      const takenDown = await reply(
        await staffTakedownRoute(
          jsonRequest("POST", { reason: "Diturunkan staf." }),
          paramsOf(takenDownId),
        ),
      );
      expect(takenDown.status).toBe(200);
      const deletedId = await createBaseDraft(staffLane);
      const deleted = await reply(
        await staffDeleteRoute(jsonRequest("DELETE"), paramsOf(deletedId)),
      );
      expect(deleted.status).toBe(200);
      // Planted directly: a hosted competition has no route in this step.
      const [hosted] = await tx
        .insert(schema.competitions)
        .values({
          institutionId: (await houseWorkspaceOf(tx)).id,
          createdByUserId: staff.id,
          slug: `hosted-${freshPart()}`,
          title: "Lomba Hosted Uji",
          status: "published",
          publishedAt: new Date(),
        })
        .returning({ id: schema.competitions.id });
      if (!hosted) throw new Error("No hosted row");
      routeState.actorUserId = null;

      const replies = [
        await requestTakedown(draftId),
        await requestTakedown(takenDownId),
        await requestTakedown(deletedId),
        await requestTakedown(hosted.id),
      ];

      for (const refused of replies) {
        expect(refused.status).toBe(404);
        expect(refused.body.error.code).toBe("repost_not_found");
      }
      for (const competitionId of [draftId, takenDownId, deletedId, hosted.id]) {
        expect(await requestRowsOf(tx, competitionId)).toHaveLength(0);
      }
    });
  });

  it("request with a contact of another competition is refused", async () => {
    await inRollback(async (tx) => {
      await seedStaff(tx);
      const { competitionId } = await createPublishedBase(staffLane);
      const { competitionId: otherId } = await createPublishedBase(staffLane);
      const [foreignContact] = await contactRowsOf(tx, otherId);
      if (!foreignContact) throw new Error("No contact row");
      routeState.actorUserId = null;

      const refused = await requestTakedown(competitionId, {
        scope: "own_contact_only",
        contactId: foreignContact.id,
      });

      expect(refused.status).toBe(400);
      expect(refused.body.error.code).toBe("repost_takedown_contact_mismatch");
      expect(await requestRowsOf(tx, competitionId)).toHaveLength(0);
    });
  });

  it("the sixth request from one address in an hour is refused", async () => {
    await inRollback(async (tx) => {
      await seedStaff(tx);
      const { competitionId } = await createPublishedBase(staffLane);
      routeState.actorUserId = null;

      const answers: number[] = [];
      for (let attempt = 0; attempt < 6; attempt += 1) {
        const sender = `pengirim.${attempt}@contoh.test`;
        const answer = await requestTakedown(
          competitionId,
          { scope: "whole_listing" },
          REQUESTER_IP,
          sender,
        );
        answers.push(answer.status);
      }

      expect(answers).toEqual([201, 201, 201, 201, 201, 429]);
      expect(await requestRowsOf(tx, competitionId)).toHaveLength(5);
    });
  });

  it("twenty requests from other senders do not block a new sender, and a sender with an open request gets the id of that request", async () => {
    await inRollback(async (tx) => {
      await seedStaff(tx);
      const { competitionId } = await createPublishedBase(staffLane);
      routeState.actorUserId = null;

      for (let sender = 0; sender < 20; sender += 1) {
        const stored = await requestTakedown(
          competitionId,
          { scope: "whole_listing" },
          `198.51.100.${sender + 10}`,
          `pengirim.${sender}@contoh.test`,
        );
        expect(stored.status).toBe(201);
      }
      const newSender = await requestTakedown(
        competitionId,
        { scope: "whole_listing" },
        "198.51.100.200",
        "penyelenggara.baru@contoh.test",
      );
      const [openRequest] = (await requestRowsOf(tx, competitionId)).filter(
        (row) => row.requesterEmail === "pengirim.3@contoh.test",
      );
      const repeated = await requestTakedown(
        competitionId,
        { scope: "whole_listing" },
        "198.51.100.201",
        "pengirim.3@contoh.test",
      );

      expect(newSender.status).toBe(201);
      expect(repeated.status).toBe(201);
      expect(repeated.body.id).toBe(openRequest?.id);
      expect(await requestRowsOf(tx, competitionId)).toHaveLength(21);
    });
  });

  it("a second request from one email answers 201 with the open request and writes no row, whatever the scope", async () => {
    await inRollback(async (tx) => {
      await seedStaff(tx);
      const { competitionId } = await createPublishedBase(staffLane);
      const [contact] = await contactRowsOf(tx, competitionId);
      if (!contact) throw new Error("No contact row");
      routeState.actorUserId = null;
      const whole = await requestTakedown(competitionId, { scope: "whole_listing" });
      const ofContact = await requestTakedown(
        competitionId,
        { scope: "own_contact_only", contactId: contact.id },
        REQUESTER_IP,
        "kontak.panitia@contoh.test",
      );
      expect(whole.status).toBe(201);
      expect(ofContact.status).toBe(201);

      const repeatedWhole = await requestTakedown(
        competitionId,
        { scope: "whole_listing" },
        "198.51.100.51",
      );
      const repeatedWholeAsContact = await requestTakedown(
        competitionId,
        { scope: "own_contact_only", contactId: contact.id },
        "198.51.100.52",
      );
      const repeatedContact = await requestTakedown(
        competitionId,
        { scope: "own_contact_only", contactId: contact.id },
        "198.51.100.53",
        "kontak.panitia@contoh.test",
      );
      const repeatedContactAsWhole = await requestTakedown(
        competitionId,
        { scope: "whole_listing" },
        "198.51.100.54",
        "kontak.panitia@contoh.test",
      );

      expect(repeatedWhole).toEqual({ status: 201, body: { id: whole.body.id } });
      expect(repeatedWholeAsContact).toEqual({ status: 201, body: { id: whole.body.id } });
      expect(repeatedContact).toEqual({ status: 201, body: { id: ofContact.body.id } });
      expect(repeatedContactAsWhole).toEqual({ status: 201, body: { id: ofContact.body.id } });
      expect(await requestRowsOf(tx, competitionId)).toHaveLength(2);
    });
  });

  it("a request a sender with an open request has no contact for is refused as it is for a sender with none", async () => {
    await inRollback(async (tx) => {
      await seedStaff(tx);
      const { competitionId } = await createPublishedBase(staffLane);
      routeState.actorUserId = null;
      expect((await requestTakedown(competitionId)).status).toBe(201);

      const fromOpenSender = await requestTakedown(competitionId, { scope: "own_contact_only" });
      const fromNewSender = await requestTakedown(
        competitionId,
        { scope: "own_contact_only" },
        REQUESTER_IP,
        "belum.pernah@contoh.test",
      );

      expect(fromOpenSender.status).toBe(400);
      expect(fromOpenSender.body.error.code).toBe("repost_takedown_contact_required");
      expect(fromNewSender.status).toBe(400);
      expect(fromNewSender.body.error.code).toBe("repost_takedown_contact_required");
    });
  });

  it("the 201st request stored for a competition within a day is refused and the 200 before it are kept", async () => {
    await inRollback(async (tx) => {
      await seedStaff(tx);
      const { competitionId } = await createPublishedBase(staffLane);
      routeState.actorUserId = null;

      for (let sender = 0; sender < 200; sender += 1) {
        const stored = await requestTakedown(
          competitionId,
          { scope: "whole_listing" },
          `203.0.113.${sender + 1}`,
          `pengirim.${sender}@contoh.test`,
        );
        expect(stored.status).toBe(201);
      }
      const refused = await requestTakedown(
        competitionId,
        { scope: "whole_listing" },
        "203.0.9.9",
        "pengirim.baru@contoh.test",
      );

      expect(refused.status).toBe(429);
      expect(refused.body.error.code).toBe("rate_limited");
      expect(await requestRowsOf(tx, competitionId)).toHaveLength(200);
    });
  }, 120_000);

  it("requests older than a day do not count against the ceiling of a competition", async () => {
    await inRollback(async (tx) => {
      await seedStaff(tx);
      const { competitionId } = await createPublishedBase(staffLane);
      const longAgo = new Date(Date.now() - 2 * DAY_MS);
      // Planted directly: only a stored row with an old date can stand for a day that has passed.
      await tx.insert(schema.repostTakedownRequests).values(
        Array.from({ length: 200 }, (_, index) => ({
          competitionId,
          requesterEmail: `lama.${index}@contoh.test`,
          reason: REQUEST_REASON,
          scope: "whole_listing" as const,
          status: "dismissed" as const,
          decidedAt: longAgo,
          createdAt: longAgo,
        })),
      );
      routeState.actorUserId = null;

      const stored = await requestTakedown(competitionId);

      expect(stored.status).toBe(201);
    });
  });

  it("a sender whose request was decided may send another", async () => {
    await inRollback(async (tx) => {
      await seedStaff(tx);
      const { competitionId } = await createPublishedBase(staffLane);
      const first = await requestTakedown(competitionId);
      expect(first.status).toBe(201);
      const dismissed = await decide(first.body.id, { action: "dismiss", note: null });
      expect(dismissed.status).toBe(200);
      routeState.actorUserId = null;

      const again = await requestTakedown(
        competitionId,
        { scope: "whole_listing" },
        "198.51.100.77",
      );

      expect(again.status).toBe(201);
    });
  });

  it("a request on a repost in a suspended workspace answers as not found", async () => {
    await inRollback(async (tx) => {
      await seedStaff(tx);
      const { competitionId } = await createPublishedBase(staffLane);
      const house = await houseWorkspaceOf(tx);
      // Planted directly: the suspension screen is not a route of this step.
      await tx
        .update(schema.institutions)
        .set({ suspendedAt: new Date() })
        .where(eq(schema.institutions.id, house.id));
      routeState.actorUserId = null;

      const refused = await requestTakedown(competitionId);

      expect(refused.status).toBe(404);
      expect(await requestRowsOf(tx, competitionId)).toHaveLength(0);
    });
  });

  it("a poster's save that leaves a contact unchanged keeps the request on it, so staff can remove that contact", async () => {
    await inRollback(async (tx) => {
      const poster = await seedPoster(tx);
      const fields = lombaFields();
      const { competitionId } = await createPublishedBase(manualLane, fields);
      const [first, second] = await contactRowsOf(tx, competitionId);
      if (!first || !second) throw new Error("No contact rows");
      routeState.actorUserId = null;
      const requested = await requestTakedown(competitionId, {
        scope: "own_contact_only",
        contactId: first.id,
      });
      expect(requested.status).toBe(201);
      actAs(poster, "candidate");

      const categories = (fields.categories as Body[]).map((cabang) => ({
        ...cabang,
        description: "Deskripsi setelah disimpan.",
      }));
      const saved = await reply(
        await manualPatchRoute(
          jsonRequest("PATCH", { categories, contacts: [CONTACT_ONE, CONTACT_TWO] }),
          paramsOf(competitionId),
        ),
      );

      expect(saved.status).toBe(200);
      const afterSave = await contactRowsOf(tx, competitionId);
      expect(afterSave.map((contact) => contact.id)).toEqual([first.id, second.id]);
      expect((await requestRowOf(tx, requested.body.id)).contactId).toBe(first.id);

      await seedStaff(tx);
      const decided = await decide(requested.body.id, { action: "remove_contact", note: null });

      expect(decided.status).toBe(200);
      const remaining = await contactRowsOf(tx, competitionId);
      expect(remaining.map((contact) => contact.id)).toEqual([second.id]);
    });
  });

  it("staff remove a contact they pick after the poster changed the role label of the requested one", async () => {
    await inRollback(async (tx) => {
      const poster = await seedPoster(tx);
      const { competitionId } = await createPublishedBase(manualLane);
      const [first, second] = await contactRowsOf(tx, competitionId);
      if (!first || !second) throw new Error("No contact rows");
      routeState.actorUserId = null;
      const requested = await requestTakedown(competitionId, {
        scope: "own_contact_only",
        contactId: first.id,
      });
      expect(requested.status).toBe(201);
      actAs(poster, "candidate");
      const relabelled = { ...CONTACT_ONE, roleLabel: "Ketua panitia" };
      const saved = await reply(
        await manualPatchRoute(
          jsonRequest("PATCH", { contacts: [relabelled, CONTACT_TWO] }),
          paramsOf(competitionId),
        ),
      );
      expect(saved.status).toBe(200);
      expect((await requestRowOf(tx, requested.body.id)).contactId).toBeNull();
      const [relabelledRow] = await contactRowsOf(tx, competitionId);
      if (!relabelledRow) throw new Error("No contact row");
      await seedStaff(tx);

      const queue = await reply(
        await queueRoute(
          new Request("https://lombakita.test/api/platform-ops/reposts/takedown-requests"),
        ),
      );
      const queued = queue.body.queue.requests.find((request) => request.id === requested.body.id);
      const requestsPage = await reply(
        await queueRoute(
          new Request(
            "https://lombakita.test/api/platform-ops/reposts/takedown-requests?section=requests&page=1",
          ),
        ),
      );
      expect(requestsPage.body).toEqual({
        queue: { requests: queue.body.queue.requests.slice(0, 20), takenDown: [] },
        total: queue.body.queue.requests.length,
      });
      const decided = await decide(requested.body.id, {
        action: "remove_contact",
        note: null,
        contactId: relabelledRow.id,
      });

      expect(queued?.contact).toBeNull();
      expect(queued?.contactChoices.map((contact) => contact.id)).toEqual([
        relabelledRow.id,
        second.id,
      ]);
      expect(decided.status).toBe(200);
      expect((await contactRowsOf(tx, competitionId)).map((contact) => contact.id)).toEqual([
        second.id,
      ]);
      expect((await requestRowOf(tx, requested.body.id)).status).toBe("done");
    });
  });

  it("staff cannot pick a contact of another competition, and a request without a pick still refuses", async () => {
    await inRollback(async (tx) => {
      const poster = await seedPoster(tx);
      const { competitionId } = await createPublishedBase(manualLane);
      const [first] = await contactRowsOf(tx, competitionId);
      if (!first) throw new Error("No contact row");
      routeState.actorUserId = null;
      const requested = await requestTakedown(competitionId, {
        scope: "own_contact_only",
        contactId: first.id,
      });
      actAs(poster, "candidate");
      await manualPatchRoute(
        jsonRequest("PATCH", { contacts: [{ ...CONTACT_ONE, roleLabel: "Ketua panitia" }] }),
        paramsOf(competitionId),
      );
      await seedStaff(tx);
      const { competitionId: otherId } = await createPublishedBase(staffLane);
      const [foreign] = await contactRowsOf(tx, otherId);
      if (!foreign) throw new Error("No contact row");

      const pickedForeign = await decide(requested.body.id, {
        action: "remove_contact",
        note: null,
        contactId: foreign.id,
      });
      const pickedNothing = await decide(requested.body.id, {
        action: "remove_contact",
        note: null,
      });

      expect(pickedForeign.status).toBe(409);
      expect(pickedForeign.body.error.code).toBe("repost_contact_changed");
      expect(pickedNothing.status).toBe(409);
      expect(pickedNothing.body.error.code).toBe("repost_contact_changed");
      expect((await contactRowsOf(tx, otherId)).map((contact) => contact.id)).toContain(foreign.id);
      expect((await requestRowOf(tx, requested.body.id)).status).toBe("open");
    });
  });

  it("a save that drops, reorders and adds contacts keeps the id of each one that stays", async () => {
    await inRollback(async (tx) => {
      await seedPoster(tx);
      const { competitionId } = await createPublishedBase(manualLane);
      const [first, second] = await contactRowsOf(tx, competitionId);
      if (!first || !second) throw new Error("No contact rows");
      const added = { name: "Rina Tambahan", phone: "081200000000", roleLabel: "Bendahara" };

      const saved = await reply(
        await manualPatchRoute(
          jsonRequest("PATCH", { contacts: [CONTACT_TWO, added] }),
          paramsOf(competitionId),
        ),
      );

      expect(saved.status).toBe(200);
      const after = await contactRowsOf(tx, competitionId);
      expect(after.map((contact) => contact.name)).toEqual([CONTACT_TWO.name, added.name]);
      expect(after[0]?.id).toBe(second.id);
      expect(after.map((contact) => contact.id)).not.toContain(first.id);
    });
  });
});

// ── Staff decisions on a request ─────────────────────────────────────────────────────────────

describeDb("the staff decision on a takedown request (real database)", () => {
  it("the count of open requests rises with each request and falls when staff take the repost down", async () => {
    await inRollback(async (tx) => {
      const staff = await seedStaff(tx);
      const { competitionId } = await createPublishedBase(staffLane);
      const countBefore = await countOpenTakedownRequests(staff.id, tx);

      const whole = await requestTakedown(competitionId, { scope: "whole_listing" });
      await requestTakedown(
        competitionId,
        { scope: "whole_listing" },
        REQUESTER_IP,
        "kontak.panitia@contoh.test",
      );
      const countWhileOpen = await countOpenTakedownRequests(staff.id, tx);
      const decided = await decide(whole.body.id, {
        action: "take_down",
        note: STAFF_NOTE,
        releaseLinks: false,
      });
      const countAfterTakedown = await countOpenTakedownRequests(staff.id, tx);

      expect(decided.status).toBe(200);
      expect(countWhileOpen).toBe(countBefore + 2);
      expect(countAfterTakedown).toBe(countBefore);
    });
  });

  it("take down on a request", async () => {
    await inRollback(async (tx) => {
      const staff = await seedStaff(tx);
      const house = await houseWorkspaceOf(tx);
      const { competitionId } = await createPublishedBase(staffLane);
      const slug = (await rowOf(tx, competitionId)).slug;
      const [firstContact] = await contactRowsOf(tx, competitionId);
      if (!firstContact) throw new Error("No contact row");
      const whole = await requestTakedown(competitionId, { scope: "whole_listing" });
      const ofContact = await requestTakedown(
        competitionId,
        { scope: "own_contact_only", contactId: firstContact.id },
        REQUESTER_IP,
        "kontak.panitia@contoh.test",
      );
      const listedBefore = await listPublicCompetitions(
        { institutionSlug: house.slug, q: CABANG_TWO_TITLE, status: "all" },
        tx,
      );
      expect(listedBefore.data.map((item) => item.id)).toContain(competitionId);
      vi.mocked(enqueueCompetitionSearchSync).mockClear();

      const decided = await decide(whole.body.id, {
        action: "take_down",
        note: STAFF_NOTE,
        releaseLinks: false,
      });

      expect(decided.status).toBe(200);
      const row = await rowOf(tx, competitionId);
      expect(row.takenDownKind).toBe("organizer_request");
      expect(row.takenDownReason).toBe(STAFF_NOTE);
      expect(row.takenDownByUserId).toBe(staff.id);
      expect(row.takenDownAt).not.toBeNull();
      expect(row.linksReleasedAt).toBeNull();
      const [decisionAudit] = await auditRowsOf(
        tx,
        competitionId,
        REPOST_MODERATION_AUDIT_EVENTS.takedownRequestDecided,
      );
      expect(decisionAudit?.metadata).not.toHaveProperty("convertedFromKind");
      expect(decisionAudit?.metadata).not.toHaveProperty("previousReason");
      expect(await contactRowsOf(tx, competitionId)).toHaveLength(0);
      for (const requestId of [whole.body.id, ofContact.body.id]) {
        const request = await requestRowOf(tx, requestId);
        expect(request.status).toBe("done");
        expect(request.decidedByUserId).toBe(staff.id);
      }
      const listed = await listPublicCompetitions({ institutionSlug: house.slug, limit: 50 }, tx);
      const listedByCabang = await listPublicCompetitions(
        { institutionSlug: house.slug, q: CABANG_TWO_TITLE, status: "all" },
        tx,
      );
      const indexRows = await tx
        .select(COMPETITION_INDEX_COLUMNS)
        .from(schema.competitions)
        .innerJoin(
          schema.institutions,
          eq(schema.institutions.id, schema.competitions.institutionId),
        )
        .where(and(eq(schema.competitions.id, competitionId), publishedCompetitionsFilter()));
      expect(listed.data.map((item) => item.id)).not.toContain(competitionId);
      expect(listedByCabang.data.map((item) => item.id)).not.toContain(competitionId);
      expect(await getPublicCompetitionDetail(house.slug, slug, tx)).toBeNull();
      expect(indexRows).toHaveLength(0);
      expect(await categoryRowsOf(tx, competitionId)).toHaveLength(3);
      expect(enqueueCompetitionSearchSync).toHaveBeenCalledWith({
        competitionId,
        action: "remove",
      });
    });
  });

  it("take down on a request empties how to register and the chat link of every cabang", async () => {
    await inRollback(async (tx) => {
      await seedStaff(tx);
      const fields = lombaFields({
        categories: [
          {
            ...cabangOne(),
            registrationUrl: "https://wa.me/6281200000004",
            registrationInstructions: "Kirim email ke panitia.",
          },
          cabangThree(),
        ],
      });
      const formLink = String((fields.categories as Body[])[1]?.registrationUrl);
      const { competitionId } = await createPublishedBase(staffLane, fields);
      const request = await requestTakedown(competitionId);

      const decided = await decide(request.body.id, {
        action: "take_down",
        note: STAFF_NOTE,
        releaseLinks: false,
      });

      expect(decided.status).toBe(200);
      const cabang = await categoryRowsOf(tx, competitionId);
      expect(cabang.map((row) => [row.registrationUrl, row.registrationInstructions])).toEqual([
        [null, null],
        [formLink, null],
      ]);
    });
  });

  it("a final takedown empties the notes of the reader", async () => {
    await inRollback(async (tx) => {
      await seedStaff(tx);
      const { competitionId } = await createPublishedBase(staffLane, lombaFields());
      // Planted directly: only the reader writes its notes.
      await tx
        .update(schema.competitions)
        .set({ workerReviewNotes: { checks: [], notes: ["Nomor di postingan: 081234567890"] } })
        .where(eq(schema.competitions.id, competitionId));
      const request = await requestTakedown(competitionId);

      const decided = await decide(request.body.id, {
        action: "take_down",
        note: STAFF_NOTE,
        releaseLinks: false,
      });

      expect(decided.status).toBe(200);
      expect((await rowOf(tx, competitionId)).workerReviewNotes).toBeNull();
    });
  });

  it("a final takedown gives every named price its neutral name and leaves no word of the old one", async () => {
    await inRollback(async (tx) => {
      await seedStaff(tx);
      const datedDay = futureDate(5);
      const paidCabang = {
        ...cabangTwo(),
        feeWaves: [
          { name: "Gelombang Budi", amount: 40000, endsOn: datedDay },
          { name: "Transfer BCA 1234567890 a.n. Budi", amount: 50000, endsOn: null },
          { name: "Tunai ke Budi", amount: 60000, endsOn: null },
          { name: null, amount: 75000, endsOn: null },
        ],
      };
      const fields = lombaFields({ categories: [paidCabang] });
      const { competitionId } = await createPublishedBase(staffLane, fields);
      const request = await requestTakedown(competitionId);

      const decided = await decide(request.body.id, {
        action: "take_down",
        note: STAFF_NOTE,
        releaseLinks: false,
      });

      expect(decided.status).toBe(200);
      const [cabang] = await categoryRowsOf(tx, competitionId);
      if (!cabang) throw new Error("No cabang row");
      const prices = await tx
        .select()
        .from(schema.competitionCategoryFeeWaves)
        .where(eq(schema.competitionCategoryFeeWaves.categoryId, cabang.id))
        .orderBy(asc(schema.competitionCategoryFeeWaves.position));
      expect(prices.map(({ name, amount, endsOn }) => [name, amount, endsOn])).toEqual([
        ["Harga 1", 40000, datedDay],
        ["Harga 2", 50000, null],
        ["Harga 3", 60000, null],
        [null, 75000, null],
      ]);
      const storedText = JSON.stringify(prices);
      for (const word of ["Transfer", "BCA", "1234567890", "a.n.", "Budi"]) {
        expect(storedText, word).not.toContain(word);
      }
    });
  });

  it("a guidebook entry that is a chat link goes with a final takedown", async () => {
    await inRollback(async (tx) => {
      await seedStaff(tx);
      const linkEntry = {
        name: "Panduan daring",
        url: "https://lomba.example/panduan",
        fileId: null,
      };
      const fields = lombaFields({
        guidebooks: [
          { name: "Chat panitia", url: "https://wa.me/c/6281200000009", fileId: null },
          linkEntry,
        ],
      });
      const { competitionId } = await createPublishedBase(staffLane, fields);
      const request = await requestTakedown(competitionId);

      const decided = await decide(request.body.id, {
        action: "take_down",
        note: STAFF_NOTE,
        releaseLinks: false,
      });

      expect(decided.status).toBe(200);
      expect(await loadRepostGuidebooks(tx, competitionId)).toEqual([linkEntry]);
    });
  });

  it("a chat link in an old guidebook column goes with a final takedown", async () => {
    await inRollback(async (tx) => {
      await seedStaff(tx);
      const webLink = "https://lomba.example/panduan";
      const { competitionId } = await createPublishedBase(staffLane, lombaFields());
      const [firstCabang, secondCabang] = await categoryRowsOf(tx, competitionId);
      if (!firstCabang || !secondCabang) throw new Error("No cabang rows");
      // Planted directly: no route writes the old guidebook columns.
      const setCabangGuidebook = (categoryId: string, guidebookUrl: string) =>
        tx
          .update(schema.competitionCategories)
          .set({ guidebookUrl })
          .where(eq(schema.competitionCategories.id, categoryId));
      await setCabangGuidebook(firstCabang.id, "https://wa.me/6281200000011");
      await setCabangGuidebook(secondCabang.id, webLink);
      await tx
        .update(schema.competitions)
        .set({ guidebookUrl: "https://t.me/+6281200000012" })
        .where(eq(schema.competitions.id, competitionId));
      const request = await requestTakedown(competitionId);

      const decided = await decide(request.body.id, {
        action: "take_down",
        note: STAFF_NOTE,
        releaseLinks: false,
      });

      expect(decided.status).toBe(200);
      const cabang = await categoryRowsOf(tx, competitionId);
      expect(cabang.slice(0, 2).map((row) => row.guidebookUrl)).toEqual([null, webLink]);
      expect((await rowOf(tx, competitionId)).guidebookUrl).toBeNull();
    });
  });

  it("take down keeps the link blocked until release", async () => {
    await inRollback(async (tx) => {
      const staff = await seedStaff(tx);
      const suffix = freshPart();
      const heldUrl = `https://lomba.example/daftar/${suffix}`;
      const { competitionId } = await createPublishedBase(
        staffLane,
        lombaFields({ signUpUrl: heldUrl }),
      );
      const [heldCabang] = await categoryRowsOf(tx, competitionId);
      if (!heldCabang) throw new Error("No cabang row");
      const request = await requestTakedown(competitionId);
      const decided = await decide(request.body.id, {
        action: "take_down",
        note: STAFF_NOTE,
        releaseLinks: false,
      });
      expect(decided.status).toBe(200);
      const sameLinkDraft = await reply(
        await staffLane.create(jsonRequest("POST", lombaFields({ signUpUrl: heldUrl }))),
      );
      const newDraftId = await createBaseDraft(staffLane);
      // Planted directly: the draft holds, in its original column, the key the removed repost holds
      // in its registration column. The two indexes do not see it, so the publish check is what
      // stands between this draft and the same competition again.
      await tx
        .update(schema.competitions)
        .set({ originalPostUrlKey: heldCabang.registrationUrlKey })
        .where(eq(schema.competitions.id, newDraftId));

      const refused = await publish(staffLane, newDraftId);
      await releaseRepostLinks(staff.id, competitionId, tx);
      const afterRelease = await publish(staffLane, newDraftId);

      expect(sameLinkDraft.status).toBe(409);
      expect(sameLinkDraft.body.error.code).toBe("repost_link_removed");
      expect(refused.status).toBe(409);
      expect(refused.body.error.code).toBe("repost_link_removed");
      expect(afterRelease.status).toBe(200);
      expect((await rowOf(tx, competitionId)).linksReleasedByUserId).toBe(staff.id);
    });
  });

  it("remove contact deletes only that contact", async () => {
    await inRollback(async (tx) => {
      await seedStaff(tx);
      const { competitionId, imageIds } = await createPublishedBase(staffLane);
      const [firstContact, secondContact] = await contactRowsOf(tx, competitionId);
      const [, secondCabang] = await categoryRowsOf(tx, competitionId);
      const removedKey = (await imageRowsOf(tx, competitionId))[0]?.r2Key;
      if (!firstContact || !secondContact || !secondCabang) throw new Error("No base rows");
      const request = await requestTakedown(competitionId, {
        scope: "own_contact_only",
        contactId: firstContact.id,
      });
      vi.mocked(enqueueCompetitionSearchSync).mockClear();

      const decided = await decide(request.body.id, {
        action: "remove_contact",
        removeImageIds: [imageIds[0]],
        categories: { [secondCabang.id]: { description: "Deskripsi cabang dua baru." } },
      });

      expect(decided.status).toBe(200);
      const contacts = await contactRowsOf(tx, competitionId);
      expect(contacts.map((contact) => contact.id)).toEqual([secondContact.id]);
      const images = await imageRowsOf(tx, competitionId);
      expect(images.map((image) => image.id)).toEqual([imageIds[1]]);
      expect(images[0]?.position).toBe(0);
      expect(routeState.deletedKeys).toEqual([removedKey]);
      expect((await rowOf(tx, competitionId)).description).toBe("");
      const cabang = await categoryRowsOf(tx, competitionId);
      expect(cabang.map((row) => row.description)).toEqual([
        CABANG_ONE_DESCRIPTION,
        "Deskripsi cabang dua baru.",
        LOMBA_DESCRIPTION,
      ]);
      expect((await requestRowOf(tx, request.body.id)).status).toBe("done");
      expect((await rowOf(tx, competitionId)).takenDownAt).toBeNull();
      expect(enqueueCompetitionSearchSync).toHaveBeenCalledWith({
        competitionId,
        action: "upsert",
      });
    });
  });

  it("the description texts of a remove contact name no cabang", async () => {
    await inRollback(async (tx) => {
      await seedStaff(tx);
      const { competitionId } = await createPublishedBase(staffLane);
      const { competitionId: otherId } = await createPublishedBase(staffLane);
      const [firstContact] = await contactRowsOf(tx, competitionId);
      const [ownCabang] = await categoryRowsOf(tx, competitionId);
      const [otherCabang] = await categoryRowsOf(tx, otherId);
      if (!firstContact || !ownCabang || !otherCabang) throw new Error("No base rows");
      const request = await requestTakedown(competitionId, {
        scope: "own_contact_only",
        contactId: firstContact.id,
      });
      const refusalTextOf = async (categories: unknown): Promise<string> => {
        const refused = await decide(request.body.id, { action: "remove_contact", categories });
        expect(refused.status).toBe(400);
        return refused.body.error.message;
      };

      expect({
        notAnObject: await refusalTextOf("Deskripsi baru"),
        notText: await refusalTextOf({ [ownCabang.id]: { description: 5 } }),
        ofAnotherRepost: await refusalTextOf({
          [otherCabang.id]: { description: "Deskripsi baru" },
        }),
      }).toEqual({
        notAnObject: "Koreksi tidak valid.",
        notText: "Deskripsi cabang harus berupa teks.",
        ofAnotherRepost: "Cabang tidak ditemukan di repost ini. Muat ulang halaman lalu coba lagi.",
      });
    });
  });

  it("remove contact after the contact changed is refused", async () => {
    await inRollback(async (tx) => {
      const poster = await seedPoster(tx);
      const { competitionId } = await createPublishedBase(manualLane);
      const [firstContact] = await contactRowsOf(tx, competitionId);
      if (!firstContact) throw new Error("No contact row");
      routeState.actorUserId = null;
      const request = await requestTakedown(competitionId, {
        scope: "own_contact_only",
        contactId: firstContact.id,
      });
      actAs(poster, "candidate");
      const replaced = await reply(
        await manualLane.patch(
          jsonRequest("PATCH", { contacts: [{ name: "Kontak Pengganti" }] }),
          paramsOf(competitionId),
        ),
      );
      expect(replaced.status).toBe(200);
      await seedStaff(tx);

      const refused = await decide(request.body.id, { action: "remove_contact" });

      expect(refused.status).toBe(409);
      expect(refused.body.error.code).toBe("repost_contact_changed");
      expect((await requestRowOf(tx, request.body.id)).status).toBe("open");
      expect((await contactRowsOf(tx, competitionId)).map((contact) => contact.name)).toEqual([
        "Kontak Pengganti",
      ]);
      expect(await imageRowsOf(tx, competitionId)).toHaveLength(2);
      const cabang = await categoryRowsOf(tx, competitionId);
      expect(cabang.map((row) => row.description)).toEqual([
        CABANG_ONE_DESCRIPTION,
        CABANG_TWO_DESCRIPTION,
        LOMBA_DESCRIPTION,
      ]);
    });
  });

  it("poster cannot put back what staff removed", async () => {
    await inRollback(async (tx) => {
      const poster = await seedPoster(tx);
      const { competitionId } = await createPublishedBase(manualLane);
      const [firstContact] = await contactRowsOf(tx, competitionId);
      if (!firstContact) throw new Error("No contact row");
      const keyGrantedBeforeRemoval = await grantAndStoreImage(manualLane, competitionId);
      routeState.actorUserId = null;
      const request = await requestTakedown(competitionId, {
        scope: "own_contact_only",
        contactId: firstContact.id,
      });
      await seedStaff(tx);
      const decided = await decide(request.body.id, { action: "remove_contact" });
      expect(decided.status).toBe(200);
      actAs(poster, "candidate");
      const storedContacts = await loadRepostContacts(tx, competitionId);
      const storedCategories = await loadRepostCategories(tx, competitionId);
      const save = async (body: Body): Promise<Reply> =>
        reply(await manualLane.patch(jsonRequest("PATCH", body), paramsOf(competitionId)));

      const addedContact = await save({ contacts: [...storedContacts, { name: "Kontak Baru" }] });
      const addedImage = await attachStoredImage(
        manualLane,
        competitionId,
        keyGrantedBeforeRemoval,
      );
      vi.mocked(generatePresignedPutUrl).mockClear();
      const grantAskedAfter = await requestImageGrant(manualLane, competitionId);
      const sentBack = storedCategories.map(requestCabangOf);
      const changedCabang = await save({
        categories: sentBack.map((category, position) =>
          position === 1
            ? { ...category, description: "Deskripsi cabang diubah pengunggah." }
            : category,
        ),
      });
      const generalText = await save({ description: LOMBA_DESCRIPTION });
      const resent = await save({ contacts: storedContacts, categories: sentBack });

      expect(generalText.status).toBe(400);
      expect(generalText.body.error.code).toBe("repost_page_outdated");
      expect(generalText.body.error.details.fields).toEqual(["body"]);
      expect(addedContact.status).toBe(409);
      expect(addedContact.body.error.code).toBe("repost_field_locked");
      expect(addedContact.body.error.details.fields).toEqual(["contacts"]);
      expect(addedImage.status).toBe(409);
      expect(addedImage.body.error.code).toBe("repost_field_locked");
      expect(addedImage.body.error.details.fields).toEqual(["images"]);
      expect(grantAskedAfter.status).toBe(409);
      expect(grantAskedAfter.body.error.code).toBe("repost_field_locked");
      expect(grantAskedAfter.body.error.details).toEqual({
        fields: ["images"],
        reason: "field_staff_only",
      });
      expect(generatePresignedPutUrl).not.toHaveBeenCalled();
      expect(changedCabang.status).toBe(409);
      expect(changedCabang.body.error.code).toBe("repost_field_locked");
      expect(changedCabang.body.error.details.fields).toEqual(["categoryDescriptions"]);
      expect(resent.status).toBe(200);
      expect(await contactRowsOf(tx, competitionId)).toHaveLength(1);
      expect(await imageRowsOf(tx, competitionId)).toHaveLength(2);
    });
  });

  it("dismiss", async () => {
    await inRollback(async (tx) => {
      const staff = await seedStaff(tx);
      const { competitionId } = await createPublishedBase(staffLane);
      const request = await requestTakedown(competitionId);

      const dismissed = await decide(request.body.id, { action: "dismiss", note: STAFF_NOTE });

      expect(dismissed.status).toBe(200);
      const row = await requestRowOf(tx, request.body.id);
      expect(row.status).toBe("dismissed");
      expect(row.decidedByUserId).toBe(staff.id);
      const repost = await rowOf(tx, competitionId);
      expect(repost.takenDownAt).toBeNull();
      expect(repost.status).toBe("published");
      expect(await contactRowsOf(tx, competitionId)).toHaveLength(2);
      expect(await imageRowsOf(tx, competitionId)).toHaveLength(2);
    });
  });

  it("an answered request is refused", async () => {
    await inRollback(async (tx) => {
      await seedStaff(tx);
      const { competitionId } = await createPublishedBase(staffLane);
      const request = await requestTakedown(competitionId);
      expect((await decide(request.body.id, { action: "dismiss" })).status).toBe(200);

      const again = await decide(request.body.id, {
        action: "take_down",
        note: STAFF_NOTE,
        releaseLinks: false,
      });

      expect(again.status).toBe(409);
      expect(again.body.error.code).toBe("repost_request_not_open");
      expect((await rowOf(tx, competitionId)).takenDownAt).toBeNull();
    });
  });

  it("the queue lists the open requests with the contact and the reposts taken down", async () => {
    await inRollback(async (tx) => {
      await seedStaff(tx);
      const { competitionId } = await createPublishedBase(staffLane);
      const { competitionId: downId } = await createPublishedBase(staffLane);
      const [firstContact] = await contactRowsOf(tx, competitionId);
      if (!firstContact) throw new Error("No contact row");
      const ofContact = await requestTakedown(competitionId, {
        scope: "own_contact_only",
        contactId: firstContact.id,
      });
      const downRequest = await requestTakedown(downId);
      await decide(downRequest.body.id, { action: "take_down", note: STAFF_NOTE });

      const queue = await reply(
        await queueRoute(
          new Request("https://lombakita.test/api/platform-ops/reposts/takedown-requests"),
        ),
      );

      expect(queue.status).toBe(200);
      const listed = queue.body.queue.requests.filter(
        (request) => request.id === ofContact.body.id,
      );
      expect(listed).toHaveLength(1);
      expect(listed[0]?.contact?.name).toBe(CONTACT_ONE.name);
      expect(listed[0]?.repostContent?.images).toHaveLength(2);
      expect(listed[0]?.repostContent?.categories).toHaveLength(3);
      expect(listed[0]?.repostContent?.categories[0]?.description).toBe(CABANG_ONE_DESCRIPTION);
      expect(queue.body.queue.requests.map((request) => request.id)).not.toContain(
        downRequest.body.id,
      );
      expect(queue.body.queue.takenDown).toContainEqual(
        expect.objectContaining({ competitionId: downId, takenDownKind: "organizer_request" }),
      );
    });
  });
});

// ── Staff take down for reports, release and restore ─────────────────────────────────────────

// Planted directly: one report, because filing a report is a signed-in reporter's action on the
// public page and this step does not touch it.
const plantOpenReport = async (tx: Database, competitionId: string): Promise<string> => {
  const reporter = await seedUser(tx, "pelapor");
  const [report] = await tx
    .insert(schema.competitionReports)
    .values({
      competitionId,
      reporterUserId: reporter.id,
      reason: "informasi_palsu",
    })
    .returning({ id: schema.competitionReports.id });
  if (!report) throw new Error("No report row");
  return report.id;
};

describeDb("the staff take down for reports, the release and the restore (real database)", () => {
  it("report take down", async () => {
    await inRollback(async (tx) => {
      const staff = await seedStaff(tx);
      const { competitionId } = await createPublishedBase(staffLane);
      const reportId = await plantOpenReport(tx, competitionId);
      vi.mocked(enqueueCompetitionSearchSync).mockClear();

      const searchSync = await takedownRepostForReports(staff.id, competitionId, STAFF_NOTE, tx);

      const row = await rowOf(tx, competitionId);
      expect(row.takenDownKind).toBe("staff");
      expect(row.takenDownReason).toBe(STAFF_NOTE);
      expect(row.takenDownByUserId).toBe(staff.id);
      expect(await contactRowsOf(tx, competitionId)).toHaveLength(0);
      const [report] = await tx
        .select()
        .from(schema.competitionReports)
        .where(eq(schema.competitionReports.id, reportId));
      expect(report?.status).toBe("actioned");
      expect(report?.handledByUserId).toBe(staff.id);
      expect(report?.handlingNote).toBe(STAFF_NOTE);
      expect(searchSync).toEqual({ competitionId, action: "remove" });
    });
  });

  it("restore", async () => {
    await inRollback(async (tx) => {
      const staff = await seedStaff(tx);
      const house = await houseWorkspaceOf(tx);
      const { competitionId } = await createPublishedBase(staffLane);
      await plantOpenReport(tx, competitionId);
      await takedownRepostForReports(staff.id, competitionId, STAFF_NOTE, tx);
      const slug = (await rowOf(tx, competitionId)).slug;
      vi.mocked(enqueueCompetitionSearchSync).mockClear();

      const restored = await reply(
        await restoreRoute(jsonRequest("POST"), paramsOf(competitionId)),
      );

      expect(restored.status).toBe(200);
      const row = await rowOf(tx, competitionId);
      expect(row.takenDownAt).toBeNull();
      expect(row.takenDownKind).toBeNull();
      expect(row.takenDownReason).toBeNull();
      expect(row.takenDownByUserId).toBeNull();
      expect(row.linksReleasedAt).toBeNull();
      expect(row.linksReleasedByUserId).toBeNull();
      expect(await contactRowsOf(tx, competitionId)).toHaveLength(0);
      expect(await getPublicCompetitionDetail(house.slug, slug, tx)).not.toBeNull();
      const listed = await listPublicCompetitions({ institutionSlug: house.slug, limit: 50 }, tx);
      expect(listed.data.map((item) => item.id)).toContain(competitionId);
      expect(enqueueCompetitionSearchSync).toHaveBeenCalledWith({
        competitionId,
        action: "upsert",
      });
    });
  });

  it("a report-queue takedown frees the links", async () => {
    await inRollback(async (tx) => {
      const staff = await seedStaff(tx);
      const sharedLink = `https://instagram.com/p/${freshPart()}`;
      const { competitionId } = await createPublishedBase(
        staffLane,
        lombaFields({ originalPostUrl: sharedLink }),
      );

      const taken = await takeDownForReports(competitionId);

      expect(taken.status).toBe(200);
      const row = await rowOf(tx, competitionId);
      expect(row.takenDownKind).toBe("staff");
      expect(row.linksReleasedAt).not.toBeNull();
      expect(row.linksReleasedByUserId).toBe(staff.id);
      const [audit] = await auditRowsOf(
        tx,
        competitionId,
        REPOST_MODERATION_AUDIT_EVENTS.takenDown,
      );
      expect((audit?.metadata as { linksReleased?: boolean }).linksReleased).toBe(true);
      const again = await reply(
        await staffLane.create(jsonRequest("POST", lombaFields({ originalPostUrl: sharedLink }))),
      );
      expect(again.status).toBe(201);
    });
  });

  it("a report-queue takedown ignores a stale releaseLinks key", async () => {
    await inRollback(async (tx) => {
      await seedStaff(tx);
      const { competitionId } = await createPublishedBase(staffLane);

      const taken = await takeDownForReports(competitionId, {
        note: STAFF_NOTE,
        releaseLinks: false,
      });

      expect(taken.status).toBe(200);
      expect((await rowOf(tx, competitionId)).linksReleasedAt).not.toBeNull();
    });
  });

  it("a report-queue takedown with an open organiser request keeps the links and leaves the request open", async () => {
    await inRollback(async (tx) => {
      const staff = await seedStaff(tx);
      const sharedLink = `https://instagram.com/p/${freshPart()}`;
      const { competitionId } = await createPublishedBase(
        staffLane,
        lombaFields({ originalPostUrl: sharedLink }),
      );
      routeState.actorUserId = null;
      const filed = await requestTakedown(competitionId);
      expect(filed.status).toBe(201);
      actAs(staff, "platform_ops");

      const taken = await takeDownForReports(competitionId);

      expect(taken.status).toBe(200);
      const row = await rowOf(tx, competitionId);
      expect(row.takenDownKind).toBe("staff");
      expect(row.linksReleasedAt).toBeNull();
      expect((await requestRowOf(tx, filed.body.id)).status).toBe("open");
      const [audit] = await auditRowsOf(
        tx,
        competitionId,
        REPOST_MODERATION_AUDIT_EVENTS.takenDown,
      );
      expect(audit?.metadata).toMatchObject({ kind: "staff", linksReleased: false });
      const again = await reply(
        await staffLane.create(jsonRequest("POST", lombaFields({ originalPostUrl: sharedLink }))),
      );
      expect(again.status).toBe(409);
      expect(again.body.error.code).toBe("repost_link_removed");
      const restored = await reply(
        await restoreRoute(jsonRequest("POST"), paramsOf(competitionId)),
      );
      expect(restored.status).toBe(200);
      expect((await rowOf(tx, competitionId)).takenDownAt).toBeNull();
    });
  });

  it("approving the open request turns the staff takedown into the organiser's", async () => {
    await inRollback(async (tx) => {
      const staff = await seedStaff(tx);
      const { competitionId } = await createPublishedBase(staffLane);
      routeState.actorUserId = null;
      const filed = await requestTakedown(competitionId);
      expect(filed.status).toBe(201);
      actAs(staff, "platform_ops");
      expect((await takeDownForReports(competitionId)).status).toBe(200);
      const takenDownAt = (await rowOf(tx, competitionId)).takenDownAt;

      const decided = await decide(filed.body.id, {
        action: "take_down",
        note: "Penyelenggara meminta penurunan.",
      });

      expect(decided.status).toBe(200);
      const row = await rowOf(tx, competitionId);
      expect(row.takenDownKind).toBe("organizer_request");
      expect(row.takenDownAt).toEqual(takenDownAt);
      expect(row.takenDownReason).toBe("Penyelenggara meminta penurunan.");
      expect(row.takenDownByUserId).toBe(staff.id);
      expect(row.linksReleasedAt).toBeNull();
      expect((await requestRowOf(tx, filed.body.id)).status).toBe("done");
      const [decisionAudit] = await auditRowsOf(
        tx,
        competitionId,
        REPOST_MODERATION_AUDIT_EVENTS.takedownRequestDecided,
      );
      expect(decisionAudit?.metadata).toMatchObject({
        convertedFromKind: "staff",
        previousReason: STAFF_NOTE,
      });
      const refused = await reply(await restoreRoute(jsonRequest("POST"), paramsOf(competitionId)));
      expect(refused.status).toBe(409);
      expect(refused.body.error.code).toBe("repost_not_restorable");
    });
  });

  it("a contact request on a staff takedown cannot make it final", async () => {
    await inRollback(async (tx) => {
      const staff = await seedStaff(tx);
      const { competitionId } = await createPublishedBase(staffLane);
      const [firstContact] = await contactRowsOf(tx, competitionId);
      if (!firstContact) throw new Error("No contact row");
      routeState.actorUserId = null;
      const filed = await requestTakedown(
        competitionId,
        { scope: "own_contact_only", contactId: firstContact.id },
        REQUESTER_IP,
        "kontak.panitia@contoh.test",
      );
      expect(filed.status).toBe(201);
      actAs(staff, "platform_ops");
      expect((await takeDownForReports(competitionId)).status).toBe(200);

      const decided = await decide(filed.body.id, { action: "take_down", note: STAFF_NOTE });

      expect(decided.status).toBe(400);
      expect(decided.body.error.code).toBe("repost_invalid_value");
      expect(decided.body.error.message).toBe(
        "Repost ini sudah diturunkan. Permintaan ini hanya bisa ditolak.",
      );
      expect((await rowOf(tx, competitionId)).takenDownKind).toBe("staff");
      expect((await requestRowOf(tx, filed.body.id)).status).toBe("open");
      const restored = await reply(
        await restoreRoute(jsonRequest("POST"), paramsOf(competitionId)),
      );
      expect(restored.status).toBe(200);
    });
  });

  it("a take_down decision on a poster's own takedown still refuses", async () => {
    await inRollback(async (tx) => {
      await seedPoster(tx);
      const { competitionId } = await createPublishedBase(manualLane);
      const takenByPoster = await reply(
        await manualTakedownRoute(jsonRequest("POST", {}), paramsOf(competitionId)),
      );
      expect(takenByPoster.status).toBe(200);
      expect((await rowOf(tx, competitionId)).takenDownKind).toBe("poster");
      // Planted: filing refuses on a taken-down repost, so the open request is inserted directly.
      const [planted] = await tx
        .insert(schema.repostTakedownRequests)
        .values({
          competitionId,
          requesterEmail: REQUESTER_EMAIL,
          reason: REQUEST_REASON,
          scope: "whole_listing",
        })
        .returning({ id: schema.repostTakedownRequests.id });
      if (!planted) throw new Error("No request row");
      await seedStaff(tx);

      const decided = await decide(planted.id, { action: "take_down", note: STAFF_NOTE });

      expect(decided.status).toBe(409);
      expect(decided.body.error.code).toBe("repost_already_taken_down");
    });
  });

  it("a report-queue takedown of a claimed repost keeps the links", async () => {
    await inRollback(async (tx) => {
      const staff = await seedStaff(tx);
      const sharedLink = `https://instagram.com/p/${freshPart()}`;
      const { competitionId } = await createPublishedBase(
        staffLane,
        lombaFields({
          originalPostUrl: sharedLink,
          organizerWebsiteUrl: `https://${ORGANIZER_DOMAIN}`,
        }),
      );
      const organizer = await seedOrganizer(tx);
      actAs(organizer.user, "candidate");
      const claimed = await reply(
        await claimRoute(
          jsonRequest("POST", {
            method: "organization_email",
            claimAction: "move",
            targetInstitutionId: organizer.workspaceId,
          }),
          paramsOf(competitionId),
        ),
      );
      actAs(staff, "platform_ops");
      await approveClaim(claimed.body.claimId);

      const taken = await takeDownForReports(competitionId);

      expect(taken.status).toBe(200);
      const row = await rowOf(tx, competitionId);
      expect(row.takenDownKind).toBe("staff");
      expect(row.claimedAt).not.toBeNull();
      expect(row.linksReleasedAt).toBeNull();
      const again = await reply(
        await staffLane.create(jsonRequest("POST", lombaFields({ originalPostUrl: sharedLink }))),
      );
      expect(again.status).toBe(409);
      expect(again.body.error.code).toBe("repost_link_removed");
    });
  });

  const saveStaffDraftWithLink = async (originalPostUrl: string): Promise<Reply> =>
    reply(await staffLane.create(jsonRequest("POST", lombaFields({ originalPostUrl }))));

  it("a save on the link of an organiser-request takedown says it was taken down at the organiser's request", async () => {
    await inRollback(async (tx) => {
      await seedStaff(tx);
      const sharedLink = `https://instagram.com/p/${freshPart()}`;
      const { competitionId } = await createPublishedBase(
        staffLane,
        lombaFields({ originalPostUrl: sharedLink }),
      );
      const request = await requestTakedown(competitionId);
      const decided = await decide(request.body.id, {
        action: "take_down",
        note: STAFF_NOTE,
        releaseLinks: false,
      });
      expect(decided.status).toBe(200);
      expect((await rowOf(tx, competitionId)).takenDownKind).toBe("organizer_request");

      const refused = await saveStaffDraftWithLink(sharedLink);

      expect(refused.status).toBe(409);
      expect(refused.body.error.code).toBe("repost_link_removed");
      expect(refused.body.error.message).toBe(
        "Tautan ini pernah diturunkan atas permintaan penyelenggara.",
      );
    });
  });

  it("a save on the link of a staff takedown whose whole-listing request waits says the organiser is asking for its removal", async () => {
    await inRollback(async (tx) => {
      const staff = await seedStaff(tx);
      const sharedLink = `https://instagram.com/p/${freshPart()}`;
      const { competitionId } = await createPublishedBase(
        staffLane,
        lombaFields({ originalPostUrl: sharedLink }),
      );
      routeState.actorUserId = null;
      expect((await requestTakedown(competitionId)).status).toBe(201);
      actAs(staff, "platform_ops");
      expect((await takeDownForReports(competitionId)).status).toBe(200);

      const refused = await saveStaffDraftWithLink(sharedLink);

      expect(refused.status).toBe(409);
      expect(refused.body.error.code).toBe("repost_link_removed");
      expect(refused.body.error.message).toBe(
        "Tautan ini sudah dipakai info lomba yang sedang diminta penyelenggaranya untuk diturunkan.",
      );
    });
  });

  it("a save on the link of a claimed repost taken down for reports says the organiser claimed it", async () => {
    await inRollback(async (tx) => {
      const staff = await seedStaff(tx);
      const sharedLink = `https://instagram.com/p/${freshPart()}`;
      const { competitionId } = await createPublishedBase(
        staffLane,
        lombaFields({
          originalPostUrl: sharedLink,
          organizerWebsiteUrl: `https://${ORGANIZER_DOMAIN}`,
        }),
      );
      const organizer = await seedOrganizer(tx);
      actAs(organizer.user, "candidate");
      const claimed = await reply(
        await claimRoute(
          jsonRequest("POST", {
            method: "organization_email",
            claimAction: "move",
            targetInstitutionId: organizer.workspaceId,
          }),
          paramsOf(competitionId),
        ),
      );
      actAs(staff, "platform_ops");
      await approveClaim(claimed.body.claimId);
      expect((await takeDownForReports(competitionId)).status).toBe(200);

      const refused = await saveStaffDraftWithLink(sharedLink);

      expect(refused.status).toBe(409);
      expect(refused.body.error.code).toBe("repost_link_removed");
      expect(refused.body.error.message).toBe(
        "Tautan ini sudah dipakai info lomba yang sudah diklaim penyelenggaranya.",
      );
    });
  });

  it("a claimed repost with a waiting whole-listing request names the request", async () => {
    await inRollback(async (tx) => {
      const staff = await seedStaff(tx);
      const sharedLink = `https://instagram.com/p/${freshPart()}`;
      const { competitionId } = await createPublishedBase(
        staffLane,
        lombaFields({
          originalPostUrl: sharedLink,
          organizerWebsiteUrl: `https://${ORGANIZER_DOMAIN}`,
        }),
      );
      const organizer = await seedOrganizer(tx);
      actAs(organizer.user, "candidate");
      const claimed = await reply(
        await claimRoute(
          jsonRequest("POST", {
            method: "organization_email",
            claimAction: "move",
            targetInstitutionId: organizer.workspaceId,
          }),
          paramsOf(competitionId),
        ),
      );
      actAs(staff, "platform_ops");
      await approveClaim(claimed.body.claimId);
      routeState.actorUserId = null;
      expect((await requestTakedown(competitionId)).status).toBe(201);
      actAs(staff, "platform_ops");
      expect((await takeDownForReports(competitionId)).status).toBe(200);
      expect((await rowOf(tx, competitionId)).claimedAt).not.toBeNull();

      const refused = await saveStaffDraftWithLink(sharedLink);

      expect(refused.status).toBe(409);
      expect(refused.body.error.code).toBe("repost_link_removed");
      expect(refused.body.error.message).toBe(
        "Tautan ini sudah dipakai info lomba yang sedang diminta penyelenggaranya untuk diturunkan.",
      );
    });
  });

  it("a save on the link of a staff takedown whose request was dismissed says the team took it down", async () => {
    await inRollback(async (tx) => {
      const staff = await seedStaff(tx);
      const sharedLink = `https://instagram.com/p/${freshPart()}`;
      const { competitionId } = await createPublishedBase(
        staffLane,
        lombaFields({ originalPostUrl: sharedLink }),
      );
      routeState.actorUserId = null;
      const filed = await requestTakedown(competitionId);
      expect(filed.status).toBe(201);
      actAs(staff, "platform_ops");
      expect((await takeDownForReports(competitionId)).status).toBe(200);
      const dismissed = await decide(filed.body.id, { action: "dismiss", note: STAFF_NOTE });
      expect(dismissed.status).toBe(200);

      const refused = await saveStaffDraftWithLink(sharedLink);

      expect(refused.status).toBe(409);
      expect(refused.body.error.code).toBe("repost_link_removed");
      expect(refused.body.error.message).toBe(
        "Tautan ini sudah dipakai info lomba yang diturunkan tim Lombakita.",
      );
    });
  });

  it("restore is refused while a removed listing holds the link through the other column", async () => {
    await inRollback(async (tx) => {
      await seedStaff(tx);
      const sharedLink = `https://instagram.com/p/${freshPart()}`;
      const { competitionId: firstId } = await createPublishedBase(
        staffLane,
        lombaFields({ originalPostUrl: sharedLink }),
      );
      expect((await takeDownForReports(firstId)).status).toBe(200);
      const { competitionId: secondId } = await createPublishedBase(
        staffLane,
        lombaFields({ signUpUrl: sharedLink }),
      );
      const request = await requestTakedown(secondId);
      expect(
        (await decide(request.body.id, { action: "take_down", note: STAFF_NOTE })).status,
      ).toBe(200);
      // Planted directly: a removed listing that is no longer published, which holds its links all
      // the same and which only the reserving population of the restore check sees.
      await tx
        .update(schema.competitions)
        .set({ status: "archived" })
        .where(eq(schema.competitions.id, secondId));

      const refused = await reply(await restoreRoute(jsonRequest("POST"), paramsOf(firstId)));

      expect(refused.status).toBe(409);
      expect(refused.body.error.code).toBe("repost_link_removed");
      expect((await rowOf(tx, firstId)).takenDownAt).not.toBeNull();
    });
  });

  it("a restore refused over the source post link names the listing", async () => {
    await inRollback(async (tx) => {
      await seedStaff(tx);
      const house = await houseWorkspaceOf(tx);
      const sharedLink = `https://instagram.com/p/${freshPart()}`;
      const { competitionId: firstId } = await createPublishedBase(
        staffLane,
        lombaFields({ originalPostUrl: sharedLink }),
      );
      expect((await takeDownForReports(firstId)).status).toBe(200);
      const { competitionId: secondId } = await createPublishedBase(
        staffLane,
        lombaFields({ originalPostUrl: sharedLink }),
      );
      const holderSlug = (await rowOf(tx, secondId)).slug;

      const refused = await reply(await restoreRoute(jsonRequest("POST"), paramsOf(firstId)));

      expect(refused.status).toBe(409);
      expect(refused.body.error.code).toBe("repost_link_exists");
      expect(refused.body.error.details.listingPath).toBe(
        `/competitions/${house.slug}/${holderSlug}`,
      );
      expect((await rowOf(tx, firstId)).takenDownAt).not.toBeNull();
    });
  });

  it("restore refuses a repost taken down on a request", async () => {
    await inRollback(async (tx) => {
      await seedStaff(tx);
      const { competitionId } = await createPublishedBase(staffLane);
      const request = await requestTakedown(competitionId);
      await decide(request.body.id, { action: "take_down", note: STAFF_NOTE });

      const refused = await reply(await restoreRoute(jsonRequest("POST"), paramsOf(competitionId)));

      expect(refused.status).toBe(409);
      expect(refused.body.error.code).toBe("repost_not_restorable");
      expect((await rowOf(tx, competitionId)).takenDownKind).toBe("organizer_request");
    });
  });
});

// ── Who may decide ───────────────────────────────────────────────────────────────────────────

describeDb("the operator conflicts of a staff decision (real database)", () => {
  it("operator conflicts are refused", async () => {
    await inRollback(async (tx) => {
      const owner = await seedUser(tx, "pemilik", { isElevated: true });
      actAs(owner, "candidate");
      const workspaceId = await seedWorkspace(tx, "Himpunan Resmi");
      await seedMembership(tx, workspaceId, owner.id, "institution_owner");
      const { competitionId: workspacePostId } = await createPublishedBase(
        manualLane,
        lombaFields({ postAsInstitutionId: workspaceId, organizerDisplayName: "Himpunan Resmi" }),
      );
      const member = await seedUser(tx, "operator_anggota", { role: "platform_ops" });
      await seedMembership(tx, workspaceId, member.id, "institution_member");
      const ownPoster = await seedUser(tx, "operator_pengunggah", { role: "platform_ops" });
      actAs(ownPoster, "platform_ops");
      const { competitionId: ownPostId } = await createPublishedBase(manualLane);
      routeState.actorUserId = null;
      const onWorkspacePost = await requestTakedown(workspacePostId);
      const onOwnPost = await requestTakedown(ownPostId);

      actAs(member, "platform_ops");
      const asMember = await decide(onWorkspacePost.body.id, {
        action: "take_down",
        note: STAFF_NOTE,
      });
      actAs(ownPoster, "platform_ops");
      const asPoster = await decide(onOwnPost.body.id, { action: "take_down", note: STAFF_NOTE });

      expect(asMember.status).toBe(403);
      expect(asMember.body.error.code).toBe("operator_actor_conflicted");
      expect(asPoster.status).toBe(403);
      expect(asPoster.body.error.code).toBe("operator_actor_is_target");
      for (const [competitionId, requestId] of [
        [workspacePostId, onWorkspacePost.body.id],
        [ownPostId, onOwnPost.body.id],
      ] as const) {
        expect((await rowOf(tx, competitionId)).takenDownAt).toBeNull();
        expect((await requestRowOf(tx, requestId)).status).toBe("open");
        expect(await contactRowsOf(tx, competitionId)).toHaveLength(2);
      }
    });
  });
});

// ── The audit trail ──────────────────────────────────────────────────────────────────────────

describeDb("the audit rows of the staff decisions (real database)", () => {
  it("audit holds ids only", async () => {
    await inRollback(async (tx) => {
      const staff = await seedStaff(tx);
      const house = await houseWorkspaceOf(tx);
      const takenDownBase = await createPublishedBase(staffLane);
      const removedBase = await createPublishedBase(staffLane);
      const dismissedBase = await createPublishedBase(staffLane);
      const reportedBase = await createPublishedBase(staffLane);
      const [removedContact] = await contactRowsOf(tx, removedBase.competitionId);
      if (!removedContact) throw new Error("No contact row");
      const takeDownRequest = await requestTakedown(takenDownBase.competitionId);
      const removeRequest = await requestTakedown(removedBase.competitionId, {
        scope: "own_contact_only",
        contactId: removedContact.id,
      });
      const dismissRequest = await requestTakedown(dismissedBase.competitionId);
      await plantOpenReport(tx, reportedBase.competitionId);

      await decide(takeDownRequest.body.id, { action: "take_down", note: STAFF_NOTE });
      await decide(removeRequest.body.id, {
        action: "remove_contact",
        removeImageIds: [removedBase.imageIds[0]],
        note: STAFF_NOTE,
      });
      await decide(dismissRequest.body.id, { action: "dismiss", note: STAFF_NOTE });
      await takedownRepostForReports(staff.id, reportedBase.competitionId, STAFF_NOTE, tx);
      await restoreRoute(jsonRequest("POST"), paramsOf(reportedBase.competitionId));

      const events = REPOST_MODERATION_AUDIT_EVENTS;
      const expected: [string, string][] = [
        [takenDownBase.competitionId, events.takedownRequestDecided],
        [removedBase.competitionId, events.takedownRequestDecided],
        [dismissedBase.competitionId, events.takedownRequestDecided],
        [reportedBase.competitionId, events.takenDown],
        [reportedBase.competitionId, events.restored],
      ];
      const personalText = [
        CONTACT_ONE.name,
        CONTACT_TWO.name,
        CONTACT_ONE.phone,
        CONTACT_TWO.phone,
        REQUESTER_EMAIL,
        REQUEST_REASON,
      ];
      for (const [competitionId, eventType] of expected) {
        const rows = await auditRowsOf(tx, competitionId, eventType);
        expect(rows, `${eventType} of ${competitionId}`).toHaveLength(1);
        expect(rows[0]?.targetInstitutionId).toBe(house.id);
        expect(rows[0]?.actorUserId).toBe(staff.id);
        const metadata = JSON.stringify(rows[0]?.metadata);
        for (const text of personalText) expect(metadata).not.toContain(text);
      }
    });
  });
});

describeDb("one page of one list of the takedown queue (real database)", () => {
  it("holds one entry of each list on a page of 1, the next entry on page 2, and counts the whole list", async () => {
    await inRollback(async (tx) => {
      const staff = await seedStaff(tx);
      const askForWholeTakedown = async (competitionId: string): Promise<string> => {
        const requesterEmail = `pemohon.${freshPart()}@pemohon.local`;
        const request = await requestTakedown(
          competitionId,
          { scope: "whole_listing" },
          REQUESTER_IP,
          requesterEmail,
        );
        expect(request.status).toBe(201);
        return request.body.id;
      };
      const openRequestIds: string[] = [];
      const takenDownIds: string[] = [];
      for (let index = 0; index < 2; index += 1) {
        const open = await createPublishedBase(staffLane);
        openRequestIds.push(await askForWholeTakedown(open.competitionId));
        const down = await createPublishedBase(staffLane);
        const downRequestId = await askForWholeTakedown(down.competitionId);
        await decide(downRequestId, { action: "take_down", note: STAFF_NOTE });
        takenDownIds.push(down.competitionId);
      }
      const whole = await listTakedownQueue(staff.id, tx);

      const readPage = (section: "requests" | "takenDown", page: number) =>
        listTakedownQueueSection(staff.id, section, page, tx, 1);
      const requestsFirst = await readPage("requests", 1);
      const requestsSecond = await readPage("requests", 2);
      const takenDownFirst = await readPage("takenDown", 1);
      const takenDownSecond = await readPage("takenDown", 2);

      expect(whole.requests.map((entry) => entry.id)).toEqual(
        expect.arrayContaining(openRequestIds),
      );
      expect(whole.takenDown.map((entry) => entry.competitionId)).toEqual(
        expect.arrayContaining(takenDownIds),
      );
      expect({
        requests: [requestsFirst, requestsSecond].map((page) =>
          page.queue.requests.map((entry) => entry.id),
        ),
        takenDown: [takenDownFirst, takenDownSecond].map((page) =>
          page.queue.takenDown.map((entry) => entry.competitionId),
        ),
        totals: [requestsFirst.total, takenDownFirst.total],
      }).toEqual({
        requests: [[whole.requests[0]?.id], [whole.requests[1]?.id]],
        takenDown: [[whole.takenDown[0]?.competitionId], [whole.takenDown[1]?.competitionId]],
        totals: [whole.requests.length, whole.takenDown.length],
      });
    });
  });
});
