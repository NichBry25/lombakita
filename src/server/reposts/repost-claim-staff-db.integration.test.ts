// @vitest-environment node

// The staff side of a repost claim through the real route handlers, against real rows. The session
// and the connection are staged per request (this process has neither a cookie nor a pooled client),
// and the role gate is the real assertSessionRole. Every test runs in a transaction that is rolled
// back. Every repost is built through the staff routes or the manual routes, every claim through the
// claim routes, and every staff action through the platform_ops routes. A row is written directly
// only for the accounts, workspaces and memberships, for the organisation email of a claimant, for
// the removal of a membership, for the role of a poster who becomes staff afterwards, for the origin
// of a reader repost, and for the sending time of a claim in the order cases. Each such place says
// so.

import { randomUUID } from "node:crypto";
import { TransactionRollbackError, and, asc, eq, inArray, ne, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/server/db/schema";
import type { Database } from "@/server/db/client";
import { assertSessionRole, type AuthenticatedSession } from "@/server/auth/access-core";
import type { AppRole } from "@/lib/access/roles";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";
import { asSentByRepostForm, plantUnmovedRepost } from "@/server/testing/repost-cabang-seed";

const routeState = vi.hoisted(() => ({
  transaction: null as Database | null,
  actorUserId: null as string | null,
  actorRole: "candidate" as string,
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
  generatePresignedPutUrl: async (fileKey: string) => `https://r2.test/${fileKey}?signed=1`,
  generatePresignedGetUrl: async (fileKey: string) => `https://r2.test/get/${fileKey}?signed=1`,
  headObject: async (fileKey: string) => routeState.storedObjects.get(fileKey) ?? null,
  deleteObject: async (fileKey: string) => {
    routeState.deletedKeys.push(fileKey);
  },
  listObjects: async () => [],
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

import { enqueueCompetitionSearchSync, enqueueRepostNotice } from "@/server/async/enqueue";
import { POST as claimRoute } from "@/app/api/v1/reposts/[competitionId]/claims/route";
import { POST as claimUploadRoute } from "@/app/api/v1/reposts/[competitionId]/claims/[claimId]/document-upload-url/route";
import { POST as claimAttachRoute } from "@/app/api/v1/reposts/[competitionId]/claims/[claimId]/documents/route";
import { POST as requestTakedownRoute } from "@/app/api/v1/reposts/[competitionId]/takedown-requests/route";
import { POST as manualCreateRoute } from "@/app/api/v1/reposts/route";
import { PATCH as manualPatchRoute } from "@/app/api/v1/reposts/[competitionId]/route";
import { POST as manualPublishRoute } from "@/app/api/v1/reposts/[competitionId]/publish/route";
import { POST as manualImageUploadRoute } from "@/app/api/v1/reposts/[competitionId]/image-upload-url/route";
import { POST as manualAttachImageRoute } from "@/app/api/v1/reposts/[competitionId]/images/route";
import { POST as staffCreateRoute } from "@/app/api/platform-ops/reposts/route";
import { PATCH as staffPatchRoute } from "@/app/api/platform-ops/reposts/[competitionId]/route";
import { POST as staffPublishRoute } from "@/app/api/platform-ops/reposts/[competitionId]/publish/route";
import { POST as staffImageUploadRoute } from "@/app/api/platform-ops/reposts/[competitionId]/image-upload-url/route";
import { POST as staffAttachImageRoute } from "@/app/api/platform-ops/reposts/[competitionId]/images/route";
import { POST as restoreRoute } from "@/app/api/platform-ops/reposts/[competitionId]/restore/route";
import { POST as moderationTakedownRoute } from "@/app/api/platform-ops/reposts/[competitionId]/moderation-takedown/route";
import { POST as decideTakedownRoute } from "@/app/api/platform-ops/reposts/takedown-requests/[requestId]/route";
import { GET as claimQueueRoute } from "@/app/api/platform-ops/reposts/claims/route";
import { POST as decideClaimRoute } from "@/app/api/platform-ops/reposts/claims/[claimId]/route";
import { GET as documentRoute } from "@/app/api/platform-ops/reposts/claims/[claimId]/documents/[documentIndex]/route";
import {
  CLAIM_STAFF_AUDIT_EVENTS,
  countPendingClaims,
  listClaimQueue,
  listClaimQueueSection,
} from "@/server/reposts/repost-claim-staff-service";
import { loadRepostGuidebooks } from "@/server/reposts/repost-guidebook-list";
import { purgeUnusedGuidebookFiles } from "@/server/reposts/repost-guidebook-purge";
import { findRedirectTarget } from "@/server/reposts/repost-public-read";

const DAY_MS = 24 * 60 * 60 * 1000;
const BASE_TITLE = "Lomba Uji Klaim Staf";
const ORGANIZER_DOMAIN = "himti.org";
const ORGANIZER_SITE = `https://${ORGANIZER_DOMAIN}`;
const WORKSPACE_NAME = "Himpunan Resmi";
const INSTAGRAM_HANDLE = "himpunanuji";
const CONTACT_NAME = "Panitia Uji Staf";
const STAFF_NOTE = "Diperiksa staf lewat surel penyelenggara.";
const NEW_REGISTRATION_URL = "https://lomba.example/daftar-koreksi";
const LOMBA_DESCRIPTION = "Deskripsi lomba uji klaim.";
const REQUESTER_EMAIL = "penyelenggara.nyata@contoh.test";
const REQUEST_REASON = "Kami penyelenggara asli dan tidak mengizinkan unggahan ulang ini.";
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
  routeState.actorRole = "candidate";
  routeState.storedObjects.clear();
  routeState.deletedKeys.length = 0;
  routeState.windowCounts.clear();
});

const freshPart = (): string => randomUUID().slice(0, 8);

// ── Planted rows ─────────────────────────────────────────────────────────────────────────────

type SeededUser = { id: string; email: string };

// Planted directly: the account seeds.
const seedUser = async (
  tx: Database,
  label: string,
  options: { role?: AppRole } = {},
): Promise<SeededUser> => {
  const suffix = freshPart();
  const email = `${label}_${suffix}@example.test`;
  const now = new Date();
  const [row] = await tx
    .insert(schema.users)
    .values({
      name: `Nama ${label} ${suffix}`,
      email,
      username: `${label}_${suffix}`,
      role: options.role ?? "candidate",
      emailVerified: now,
      candidateVerifiedAt: now,
    })
    .returning({ id: schema.users.id });
  if (!row) throw new Error("No user row");
  return { id: row.id, email };
};

const seedStaff = (tx: Database, label = "staf"): Promise<SeededUser> =>
  seedUser(tx, label, { role: "platform_ops" });

// Planted directly: the confirmed organisation email of a claimant, which no route in this step writes.
const seedOrganizationEmail = async (
  tx: Database,
  userId: string,
  domain: string,
): Promise<void> => {
  await tx.insert(schema.hostOrganizationEmails).values({
    userId,
    email: `pengurus_${freshPart()}@${domain}`,
    domain,
    confirmedAt: new Date(),
  });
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

type Claimant = { user: SeededUser; workspaceId: string };

const seedClaimant = async (
  tx: Database,
  label: string,
  organizationDomain: string | null = ORGANIZER_DOMAIN,
): Promise<Claimant> => {
  const user = await seedUser(tx, label);
  if (organizationDomain !== null) await seedOrganizationEmail(tx, user.id, organizationDomain);
  const workspaceId = await seedWorkspace(tx, `${WORKSPACE_NAME} ${freshPart()}`);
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

const workspaceSlugOf = async (tx: Database, institutionId: string): Promise<string> => {
  const [row] = await tx
    .select({ slug: schema.institutions.slug })
    .from(schema.institutions)
    .where(eq(schema.institutions.id, institutionId));
  if (!row) throw new Error("No workspace row");
  return row.slug;
};

const rowOf = async (tx: Database, competitionId: string) => {
  const [row] = await tx
    .select()
    .from(schema.competitions)
    .where(eq(schema.competitions.id, competitionId));
  if (!row) throw new Error("No competition row");
  return row;
};

const claimRowOf = async (tx: Database, claimId: string) => {
  const [row] = await tx
    .select()
    .from(schema.repostClaims)
    .where(eq(schema.repostClaims.id, claimId));
  if (!row) throw new Error("No claim row");
  return row;
};

const contactCountOf = async (tx: Database, competitionId: string): Promise<number> => {
  const rows = await tx
    .select()
    .from(schema.competitionContacts)
    .where(eq(schema.competitionContacts.competitionId, competitionId));
  return rows.length;
};

const auditRowsOf = (tx: Database, eventType: string, competitionId: string) =>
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
  claimId: string;
  outcome: string;
  uploadUrl: string;
  fileKey: string;
  documentCount: number;
  repost: { id: string; slug: string };
  id: string;
  url: string;
  claim: { id: string; outcome: string };
  claims: { id: string; status: string; sourceChangedAfterPublishAt: string | null }[];
  error: { code: string; message: string };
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

const claimParamsOf = (competitionId: string, claimId: string) => ({
  params: Promise.resolve({ competitionId, claimId }),
});

const actAs = (user: { id: string }, role: AppRole = "candidate"): void => {
  routeState.actorUserId = user.id;
  routeState.actorRole = role;
};

type Body = Record<string, unknown>;

const fileClaim = async (competitionId: string, body: Body): Promise<Reply> =>
  reply(await claimRoute(jsonRequest("POST", body), paramsOf(competitionId)));

const moveClaimBody = (method: string, targetInstitutionId: string): Body => ({
  method,
  claimAction: "move",
  targetInstitutionId,
});

const takeDownClaimBody = (method: string): Body => ({ method, claimAction: "take_down" });

const decideClaim = async (claimId: string, body: Body): Promise<Reply> =>
  reply(
    await decideClaimRoute(jsonRequest("POST", body), { params: Promise.resolve({ claimId }) }),
  );

const readDocument = async (claimId: string, documentIndex: string): Promise<Reply> =>
  reply(
    await documentRoute(jsonRequest("GET"), {
      params: Promise.resolve({ claimId, documentIndex }),
    }),
  );

const restore = async (competitionId: string): Promise<Reply> =>
  reply(await restoreRoute(jsonRequest("POST"), paramsOf(competitionId)));

const requestWholeTakedown = async (competitionId: string): Promise<Reply> =>
  reply(
    await requestTakedownRoute(
      jsonRequest(
        "POST",
        { requesterEmail: REQUESTER_EMAIL, reason: REQUEST_REASON, scope: "whole_listing" },
        { "x-forwarded-for": REQUESTER_IP },
      ),
      paramsOf(competitionId),
    ),
  );

// The staff session is staged by the caller.
const takeDownAsStaff = async (competitionId: string): Promise<Reply> =>
  reply(
    await moderationTakedownRoute(
      jsonRequest("POST", { note: "Diturunkan staf.", releaseLinks: false }),
      paramsOf(competitionId),
    ),
  );

// The staff session is staged by the caller.
const decideTakedown = async (requestId: string): Promise<Reply> =>
  reply(
    await decideTakedownRoute(
      jsonRequest("POST", { action: "take_down", note: STAFF_NOTE, releaseLinks: false }),
      { params: Promise.resolve({ requestId }) },
    ),
  );

const storePdf = (fileKey: string): void => {
  routeState.storedObjects.set(fileKey, { sizeBytes: 2000, contentType: "application/pdf" });
};

// The claimant's session is staged by the caller.
const attachOneDocument = async (
  competitionId: string,
  claimId: string,
): Promise<{ fileKey: string }> => {
  const grant = await reply(
    await claimUploadRoute(
      jsonRequest("POST", { mimeType: "application/pdf", sizeBytes: 2000 }),
      claimParamsOf(competitionId, claimId),
    ),
  );
  expect(grant.status).toBe(201);
  storePdf(grant.body.fileKey);
  const attached = await reply(
    await claimAttachRoute(
      jsonRequest("POST", { fileKey: grant.body.fileKey }),
      claimParamsOf(competitionId, claimId),
    ),
  );
  expect(attached.status).toBe(201);
  return { fileKey: grant.body.fileKey };
};

// ── A complete repost, written through the create, save and image routes ─────────────────────

const futureDate = (days: number): string =>
  new Date(Date.now() + days * DAY_MS).toISOString().slice(0, 10);

// The sign-up link, the place and the description stand on each cabang, and a value a cabang holds
// itself is kept.
const lombaFields = (overrides: Body = {}): Body => {
  const {
    categories = [oneCabang("Cabang Olimpiade")],
    signUpUrl = `https://lomba.example/daftar/${freshPart()}`,
    description,
    ...lomba
  } = overrides;
  const shared = { registrationUrl: signUpUrl, location: "online", description };
  return {
    title: BASE_TITLE,
    organizerDisplayName: "Himpunan Uji",
    organizerWebsiteUrl: ORGANIZER_SITE,
    organizerWebsiteTyped: true,
    sourcePlatform: "instagram",
    sourceAccount: `@${INSTAGRAM_HANDLE}`,
    originalPostUrl: `https://instagram.com/p/${freshPart()}`,
    contacts: [{ name: CONTACT_NAME, phone: "081234567890", roleLabel: "Ketua" }],
    ...lomba,
    categories: (categories as Body[]).map((cabang) => ({ ...shared, ...cabang })),
  };
};

type RouteContext = { params: Promise<{ competitionId: string }> };

type Lane = {
  create: (request: Request) => Promise<Response>;
  publish: (request: Request, context: RouteContext) => Promise<Response>;
  imageUpload: (request: Request, context: RouteContext) => Promise<Response>;
  attachImage: (request: Request, context: RouteContext) => Promise<Response>;
};

const staffLane: Lane = {
  create: staffCreateRoute,
  publish: staffPublishRoute,
  imageUpload: staffImageUploadRoute,
  attachImage: staffAttachImageRoute,
};

const manualLane: Lane = {
  create: manualCreateRoute,
  publish: manualPublishRoute,
  imageUpload: manualImageUploadRoute,
  attachImage: manualAttachImageRoute,
};

const attachOneImage = async (lane: Lane, competitionId: string): Promise<void> => {
  const grant = await reply(
    await lane.imageUpload(
      jsonRequest("POST", { mimeType: "image/png", sizeBytes: 2000 }),
      paramsOf(competitionId),
    ),
  );
  expect(grant.status).toBe(201);
  routeState.storedObjects.set(grant.body.fileKey, { sizeBytes: 2000, contentType: "image/png" });
  const attached = await lane.attachImage(
    jsonRequest("POST", { fileKey: grant.body.fileKey }),
    paramsOf(competitionId),
  );
  expect(attached.status).toBe(201);
};

// The poster or staff session is staged by the caller.
const createPublished = async (lane: Lane, fields: Body = lombaFields()): Promise<string> => {
  const created = await reply(await lane.create(jsonRequest("POST", fields)));
  expect(created.status).toBe(201);
  const competitionId = created.body.repost.id;
  await attachOneImage(lane, competitionId);
  const published = await reply(await lane.publish(jsonRequest("POST"), paramsOf(competitionId)));
  expect(published.status).toBe(200);
  return competitionId;
};

// A published staff repost. The session is left on the staff member who posted it.
const createStaffRepost = async (tx: Database, fields: Body = lombaFields()): Promise<string> => {
  const poster = await seedStaff(tx, "penulis");
  actAs(poster, "platform_ops");
  return createPublished(staffLane, fields);
};

const categoryRowsOf = (tx: Database, competitionId: string) =>
  tx
    .select()
    .from(schema.competitionCategories)
    .where(eq(schema.competitionCategories.competitionId, competitionId))
    .orderBy(asc(schema.competitionCategories.position));

const cabangIdAt = async (tx: Database, competitionId: string, position: number) => {
  const cabang = (await categoryRowsOf(tx, competitionId))[position];
  if (!cabang) throw new Error("No cabang row");
  return cabang.id;
};

const oneCabang = (title: string, overrides: Body = {}): Body => ({
  title,
  registrationEnd: { date: futureDate(10), time: null },
  audience: ["sma_smk"],
  mode: "individual",
  feeState: "free",
  topics: ["olympiad"],
  ...overrides,
});

// A repost saved with its values on the cabang, so the row holds no sign-up link of its own.
const movedListingFields = (): Body =>
  lombaFields({
    categories: [
      oneCabang("Cabang Olimpiade", {
        registrationUrl: `https://lomba.example/daftar/${freshPart()}`,
        location: undefined,
        guidebookFileId: null,
      }),
    ],
  });

// A published manual repost. The session is left on the poster.
const createManualRepost = async (
  tx: Database,
  fields: Body = lombaFields(),
): Promise<{ competitionId: string; poster: SeededUser }> => {
  const poster = await seedUser(tx, "pengunggah");
  actAs(poster);
  return { competitionId: await createPublished(manualLane, fields), poster };
};

// Moves the repost.updated audit rows of a repost to the given time, except the rows already at
// `leaveAt`.
const moveUpdateAuditRowsTo = async (
  tx: Database,
  competitionId: string,
  movedTo: Date,
  leaveAt?: Date,
): Promise<void> => {
  await tx
    .update(schema.institutionAuditLogs)
    .set({ createdAt: movedTo })
    .where(
      and(
        eq(schema.institutionAuditLogs.action, "repost.updated"),
        sql`${schema.institutionAuditLogs.metadata}->>'competitionId' = ${competitionId}`,
        leaveAt === undefined ? undefined : ne(schema.institutionAuditLogs.createdAt, leaveAt),
      ),
    );
};

type WaitingClaim = { claimId: string; claimant: Claimant };

const fileWaitingMove = async (
  tx: Database,
  competitionId: string,
  label: string,
  method = "staff_check",
): Promise<WaitingClaim> => {
  const claimant = await seedClaimant(tx, label);
  actAs(claimant.user);
  const filed = await fileClaim(competitionId, moveClaimBody(method, claimant.workspaceId));
  expect(filed.status).toBe(201);
  return { claimId: filed.body.claimId, claimant };
};

type Dispute = {
  competitionId: string;
  first: Claimant;
  firstClaimId: string;
  second: Claimant;
  secondClaimId: string;
};

// The first claim passes at once and moves the repost. The second is stored disputed.
const buildMovedThenDisputed = async (
  tx: Database,
  fields: Body = lombaFields(),
): Promise<Dispute> => {
  const competitionId = await createStaffRepost(tx, fields);
  const first = await seedClaimant(tx, "pertama");
  actAs(first.user);
  const moved = await fileClaim(
    competitionId,
    moveClaimBody("organization_email", first.workspaceId),
  );
  expect(moved.body.outcome).toBe("moved");
  const second = await seedClaimant(tx, "kedua");
  actAs(second.user);
  const disputed = await fileClaim(competitionId, moveClaimBody("staff_check", second.workspaceId));
  expect(disputed.body.outcome).toBe("disputed");
  return {
    competitionId,
    first,
    firstClaimId: moved.body.claimId,
    second,
    secondClaimId: disputed.body.claimId,
  };
};

// Planted directly: the origin the Instagram worker writes on its draft. Posting empties the worker's
// notes, so a published repost of the reader holds the origin alone.
const createReaderRepost = async (tx: Database): Promise<string> => {
  const competitionId = await createStaffRepost(tx);
  await tx
    .update(schema.competitions)
    .set({ repostOrigin: "instagram_worker" })
    .where(eq(schema.competitions.id, competitionId));
  return competitionId;
};

// Planted directly: the transaction clock of a test is frozen at its start, so each claim is given a
// sending time of its own. The year lies before any row a shared database may hold.
const setClaimSentOnDay = async (tx: Database, claimId: string, day: number): Promise<void> => {
  await tx
    .update(schema.repostClaims)
    .set({ createdAt: new Date(Date.UTC(2000, 0, day)) })
    .where(eq(schema.repostClaims.id, claimId));
};

// A pending claim on a manual repost of its own, sent on the given day.
const fileWaitingClaimSentOnDay = async (
  tx: Database,
  label: string,
  method: "organization_email" | "staff_check",
  day: number,
): Promise<string> => {
  const { competitionId } = await createManualRepost(tx);
  const { claimId } = await fileWaitingMove(tx, competitionId, label, method);
  await setClaimSentOnDay(tx, claimId, day);
  return claimId;
};

const idsAmong = (claims: { id: string }[], planted: string[]): string[] =>
  claims.map((claim) => claim.id).filter((id) => planted.includes(id));

// Planted directly: a guidebook file and the pointer a save writes. No takedown case here uploads one.
const plantNamedGuidebookFile = async (tx: Database, competitionId: string): Promise<string> => {
  const [file] = await tx
    .insert(schema.repostGuidebookFiles)
    .values({
      competitionId,
      r2Key: `repost-guidebooks/${competitionId}/panduan.pdf`,
      fileName: "panduan.pdf",
      contentType: "application/pdf",
      byteSize: 1000,
    })
    .returning({ id: schema.repostGuidebookFiles.id });
  if (!file) throw new Error("No file row");
  await tx
    .update(schema.competitionCategories)
    .set({ guidebookFileId: file.id })
    .where(eq(schema.competitionCategories.competitionId, competitionId));
  return file.id;
};

const guidebookHoldingsOf = async (tx: Database, competitionId: string) => {
  const files = await tx
    .select({ id: schema.repostGuidebookFiles.id })
    .from(schema.repostGuidebookFiles)
    .where(eq(schema.repostGuidebookFiles.competitionId, competitionId));
  const cabang = await tx
    .select({ fileId: schema.competitionCategories.guidebookFileId })
    .from(schema.competitionCategories)
    .where(eq(schema.competitionCategories.competitionId, competitionId));
  return { fileIds: files.map((row) => row.id), namedIds: cabang.map((row) => row.fileId) };
};

// Planted directly: the takedown of a take_down claim as old as the given number of days. The claim
// stamps both columns with one time, so both move together.
const ageClaimTakedown = async (
  tx: Database,
  competitionId: string,
  days: number,
): Promise<void> => {
  const takenDownAt = new Date(Date.now() - days * DAY_MS);
  await tx
    .update(schema.competitions)
    .set({ takenDownAt, claimedAt: takenDownAt })
    .where(eq(schema.competitions.id, competitionId));
};

const describeDb = describe.skipIf(skipWithoutDatabase);

// ── Approval and refusal ─────────────────────────────────────────────────────────────────────

describeDb("the approval and refusal of a waiting claim (real database)", () => {
  it("the count of waiting claims rises with a filed claim, falls with its approval, and is refused to a member", async () => {
    await inRollback(async (tx) => {
      const competitionId = await createStaffRepost(tx);
      const staff = await seedStaff(tx);
      const countBefore = await countPendingClaims(staff.id, tx);

      const { claimId, claimant } = await fileWaitingMove(tx, competitionId, "penyelenggara");
      const countWhileWaiting = await countPendingClaims(staff.id, tx);
      actAs(staff, "platform_ops");
      const approved = await decideClaim(claimId, { action: "approve", note: STAFF_NOTE });
      const countAfterApproval = await countPendingClaims(staff.id, tx);

      expect(approved.status).toBe(200);
      expect(countWhileWaiting).toBe(countBefore + 1);
      expect(countAfterApproval).toBe(countBefore);
      await expect(countPendingClaims(claimant.user.id, tx)).rejects.toThrow();
    });
  });

  it("staff approve a pending claim", async () => {
    await inRollback(async (tx) => {
      const competitionId = await createStaffRepost(tx);
      const before = await rowOf(tx, competitionId);
      const house = await houseWorkspaceOf(tx);
      const { claimId, claimant } = await fileWaitingMove(tx, competitionId, "penyelenggara");
      expect((await claimRowOf(tx, claimId)).status).toBe("pending");
      const staff = await seedStaff(tx);
      actAs(staff, "platform_ops");
      vi.mocked(enqueueCompetitionSearchSync).mockClear();

      const approved = await decideClaim(claimId, { action: "approve", note: STAFF_NOTE });

      expect(approved.status).toBe(200);
      expect(approved.body.claim.outcome).toBe("moved");
      const after = await rowOf(tx, competitionId);
      expect(after.institutionId).toBe(claimant.workspaceId);
      expect(after.claimedByUserId).toBe(claimant.user.id);
      const redirect = await findRedirectTarget(house.slug, before.slug, tx);
      expect(redirect).toEqual({
        institutionSlug: await workspaceSlugOf(tx, claimant.workspaceId),
        competitionSlug: after.slug,
      });
      const claim = await claimRowOf(tx, claimId);
      expect(claim.status).toBe("approved");
      expect(claim.decidedByUserId).toBe(staff.id);
      expect(enqueueCompetitionSearchSync).toHaveBeenCalledWith({
        competitionId,
        action: "upsert",
      });
      const audit = await auditRowsOf(tx, CLAIM_STAFF_AUDIT_EVENTS.approved, competitionId);
      expect(audit).toHaveLength(1);
      expect(audit[0]?.targetInstitutionId).toBe(claimant.workspaceId);
      expect(audit[0]?.reason).toBe(STAFF_NOTE);
    });
  });

  it("staff approve a matching claim on a reader repost", async () => {
    await inRollback(async (tx) => {
      const competitionId = await createReaderRepost(tx);
      const { claimId, claimant } = await fileWaitingMove(
        tx,
        competitionId,
        "penyelenggara",
        "organization_email",
      );
      expect((await claimRowOf(tx, claimId)).status).toBe("pending");
      const staff = await seedStaff(tx);
      actAs(staff, "platform_ops");

      const approved = await decideClaim(claimId, { action: "approve", note: STAFF_NOTE });

      expect(approved.status).toBe(200);
      expect(approved.body.claim.outcome).toBe("moved");
      const after = await rowOf(tx, competitionId);
      expect(after.institutionId).toBe(claimant.workspaceId);
      expect(after.claimedByUserId).toBe(claimant.user.id);
      const claim = await claimRowOf(tx, claimId);
      expect(claim.status).toBe("approved");
      expect(claim.decidedByUserId).toBe(staff.id);
    });
  });

  it("staff approval runs the same checks", async () => {
    await inRollback(async (tx) => {
      const competitionId = await createStaffRepost(tx);
      const before = await rowOf(tx, competitionId);
      const { claimId, claimant } = await fileWaitingMove(tx, competitionId, "penyelenggara");
      // Planted directly: the claimant leaves the workspace through a screen this step does not touch.
      await tx
        .update(schema.institutionMemberships)
        .set({ status: "inactive" })
        .where(eq(schema.institutionMemberships.userId, claimant.user.id));
      const staff = await seedStaff(tx);
      actAs(staff, "platform_ops");

      const refused = await decideClaim(claimId, { action: "approve", note: null });

      expect(refused.status).toBe(409);
      expect(refused.body.error.code).toBe("repost_claim_target_invalid");
      const after = await rowOf(tx, competitionId);
      expect(after.institutionId).toBe(before.institutionId);
      expect(after.claimedAt).toBeNull();
      expect((await claimRowOf(tx, claimId)).status).toBe("pending");
      expect(await auditRowsOf(tx, CLAIM_STAFF_AUDIT_EVENTS.approved, competitionId)).toHaveLength(
        0,
      );
    });
  });

  it("staff refuse", async () => {
    await inRollback(async (tx) => {
      const competitionId = await createStaffRepost(tx);
      const before = await rowOf(tx, competitionId);
      const { claimId } = await fileWaitingMove(tx, competitionId, "penyelenggara");
      const staff = await seedStaff(tx);
      actAs(staff, "platform_ops");
      vi.mocked(enqueueCompetitionSearchSync).mockClear();

      const refused = await decideClaim(claimId, { action: "refuse", note: STAFF_NOTE });

      expect(refused.status).toBe(200);
      const claim = await claimRowOf(tx, claimId);
      expect(claim.status).toBe("refused");
      expect(claim.decidedByUserId).toBe(staff.id);
      expect(claim.decidedAt).not.toBeNull();
      const after = await rowOf(tx, competitionId);
      expect(after.institutionId).toBe(before.institutionId);
      expect(after.claimedAt).toBeNull();
      expect(enqueueCompetitionSearchSync).not.toHaveBeenCalled();
      expect(await auditRowsOf(tx, CLAIM_STAFF_AUDIT_EVENTS.refused, competitionId)).toHaveLength(
        1,
      );
      const again = await decideClaim(claimId, { action: "refuse", note: null });
      expect(again.status).toBe(409);
      expect(again.body.error.code).toBe("repost_claim_not_open");
    });
  });

  it("operator conflicts are refused", async () => {
    const expectNothingChanged = async (
      tx: Database,
      competitionId: string,
      claimId: string,
      institutionId: string,
      expectedStatus = "pending",
    ) => {
      expect((await rowOf(tx, competitionId)).institutionId).toBe(institutionId);
      const claim = await claimRowOf(tx, claimId);
      expect(claim.status).toBe(expectedStatus);
      expect(claim.decidedByUserId).toBeNull();
      expect(await auditRowsOf(tx, CLAIM_STAFF_AUDIT_EVENTS.approved, competitionId)).toHaveLength(
        0,
      );
    };

    await inRollback(async (tx) => {
      const competitionId = await createStaffRepost(tx);
      const before = await rowOf(tx, competitionId);
      const staffClaimant = await seedStaff(tx, "staf_pemohon");
      actAs(staffClaimant, "platform_ops");
      const filed = await fileClaim(competitionId, takeDownClaimBody("staff_check"));
      expect(filed.status).toBe(201);

      const refused = await decideClaim(filed.body.claimId, { action: "approve", note: null });

      expect(refused.status).toBe(403);
      expect(refused.body.error.code).toBe("operator_actor_is_target");
      await expectNothingChanged(tx, competitionId, filed.body.claimId, before.institutionId);
    });

    await inRollback(async (tx) => {
      const { competitionId, poster } = await createManualRepost(tx);
      const before = await rowOf(tx, competitionId);
      const { claimId } = await fileWaitingMove(tx, competitionId, "penyelenggara");
      // Planted directly: the poster becomes staff after posting, which no route in this step does.
      await tx
        .update(schema.users)
        .set({ role: "platform_ops" })
        .where(eq(schema.users.id, poster.id));
      actAs(poster, "platform_ops");

      const refused = await decideClaim(claimId, { action: "approve", note: null });

      expect(refused.status).toBe(403);
      expect(refused.body.error.code).toBe("operator_actor_is_target");
      await expectNothingChanged(tx, competitionId, claimId, before.institutionId);
    });

    await inRollback(async (tx) => {
      const competitionId = await createStaffRepost(tx);
      const before = await rowOf(tx, competitionId);
      const { claimId, claimant } = await fileWaitingMove(tx, competitionId, "penyelenggara");
      const staff = await seedStaff(tx);
      await seedMembership(tx, claimant.workspaceId, staff.id, "institution_member");
      actAs(staff, "platform_ops");

      const refused = await decideClaim(claimId, { action: "approve", note: null });

      expect(refused.status).toBe(403);
      expect(refused.body.error.code).toBe("operator_actor_conflicted");
      await expectNothingChanged(tx, competitionId, claimId, before.institutionId);
    });

    // The house workspace takes no member, so the current workspace is one the repost moved into.
    await inRollback(async (tx) => {
      const dispute = await buildMovedThenDisputed(tx);
      const staff = await seedStaff(tx);
      await seedMembership(tx, dispute.first.workspaceId, staff.id, "institution_member");
      actAs(staff, "platform_ops");

      const refused = await decideClaim(dispute.secondClaimId, { action: "approve", note: null });

      expect(refused.status).toBe(403);
      expect(refused.body.error.code).toBe("operator_actor_conflicted");
      await expectNothingChanged(
        tx,
        dispute.competitionId,
        dispute.secondClaimId,
        dispute.first.workspaceId,
        "disputed",
      );
    });
  });
});

describeDb("the decision of a dispute (real database)", () => {
  it("keep the first claim", async () => {
    await inRollback(async (tx) => {
      const dispute = await buildMovedThenDisputed(tx);
      const before = await rowOf(tx, dispute.competitionId);
      const staff = await seedStaff(tx);
      actAs(staff, "platform_ops");

      const kept = await decideClaim(dispute.secondClaimId, { action: "keep", note: STAFF_NOTE });

      expect(kept.status).toBe(200);
      const second = await claimRowOf(tx, dispute.secondClaimId);
      expect(second.status).toBe("refused");
      expect(second.decidedByUserId).toBe(staff.id);
      expect((await claimRowOf(tx, dispute.firstClaimId)).status).toBe("approved");
      const after = await rowOf(tx, dispute.competitionId);
      expect(after.institutionId).toBe(dispute.first.workspaceId);
      expect(after.claimedByUserId).toBe(dispute.first.user.id);
      expect(after.slug).toBe(before.slug);
      expect(
        await auditRowsOf(tx, CLAIM_STAFF_AUDIT_EVENTS.disputeKept, dispute.competitionId),
      ).toHaveLength(1);
    });
  });

  it("keep and overturn refuse a claim that is not disputed", async () => {
    await inRollback(async (tx) => {
      const competitionId = await createStaffRepost(tx);
      const { claimId } = await fileWaitingMove(tx, competitionId, "penyelenggara");
      const staff = await seedStaff(tx);
      actAs(staff, "platform_ops");

      const kept = await decideClaim(claimId, { action: "keep", note: null });
      const overturned = await decideClaim(claimId, { action: "overturn", note: STAFF_NOTE });

      expect(kept.status).toBe(409);
      expect(kept.body.error.code).toBe("repost_claim_not_disputed");
      expect(overturned.status).toBe(409);
      expect(overturned.body.error.code).toBe("repost_claim_not_disputed");
      expect((await claimRowOf(tx, claimId)).status).toBe("pending");
    });
  });

  it("overturn a move", async () => {
    await inRollback(async (tx) => {
      const dispute = await buildMovedThenDisputed(tx);
      const house = await houseWorkspaceOf(tx);
      const before = await rowOf(tx, dispute.competitionId);
      expect(await contactCountOf(tx, dispute.competitionId)).toBe(1);
      const staff = await seedStaff(tx);
      actAs(staff, "platform_ops");
      vi.mocked(enqueueCompetitionSearchSync).mockClear();

      const cabangId = await cabangIdAt(tx, dispute.competitionId, 0);
      const overturned = await decideClaim(dispute.secondClaimId, {
        action: "overturn",
        note: STAFF_NOTE,
        corrections: { categories: { [cabangId]: { registrationUrl: NEW_REGISTRATION_URL } } },
      });

      expect(overturned.status).toBe(200);
      const first = await claimRowOf(tx, dispute.firstClaimId);
      expect(first.status).toBe("overturned");
      expect(first.decidedByUserId).toBe(staff.id);
      expect(first.decidedAt).not.toBeNull();
      const second = await claimRowOf(tx, dispute.secondClaimId);
      expect(second.status).toBe("approved");
      expect(second.decidedByUserId).toBe(staff.id);
      const after = await rowOf(tx, dispute.competitionId);
      expect(after.institutionId).toBe(dispute.second.workspaceId);
      expect(after.claimedByUserId).toBe(dispute.second.user.id);
      expect(after.registrationUrl).toBe(NEW_REGISTRATION_URL);
      expect(await contactCountOf(tx, dispute.competitionId)).toBe(0);
      const target = {
        institutionSlug: await workspaceSlugOf(tx, dispute.second.workspaceId),
        competitionSlug: after.slug,
      };
      const firstAddress = await findRedirectTarget(
        await workspaceSlugOf(tx, dispute.first.workspaceId),
        before.slug,
        tx,
      );
      const originalAddress = await findRedirectTarget(house.slug, before.slug, tx);
      expect(firstAddress).toEqual(target);
      expect(originalAddress).toEqual(target);
      expect(enqueueCompetitionSearchSync).toHaveBeenCalledWith({
        competitionId: dispute.competitionId,
        action: "upsert",
      });
      const audit = await auditRowsOf(
        tx,
        CLAIM_STAFF_AUDIT_EVENTS.overturned,
        dispute.competitionId,
      );
      expect(audit).toHaveLength(1);
      expect(audit[0]?.targetInstitutionId).toBe(dispute.second.workspaceId);
    });
  });

  it("an overturn corrects the sign-up link of one cabang and leaves an old listing with no correction unmoved", async () => {
    await inRollback(async (tx) => {
      const buildUnmovedThenDisputed = async (): Promise<Dispute> => {
        const values = {
          registrationUrl: `https://lomba.example/daftar/${freshPart()}`,
          location: "online" as const,
          description: LOMBA_DESCRIPTION,
        };
        const fields = lombaFields({
          signUpUrl: values.registrationUrl,
          description: values.description,
          categories: [oneCabang("Cabang Olimpiade"), oneCabang("Cabang Debat")],
        });
        const dispute = await buildMovedThenDisputed(tx, fields);
        await plantUnmovedRepost(tx, dispute.competitionId, values);
        return dispute;
      };
      const corrected = await buildUnmovedThenDisputed();
      const storedUrl = (await rowOf(tx, corrected.competitionId)).registrationUrl;
      const secondCabangId = await cabangIdAt(tx, corrected.competitionId, 1);
      actAs(await seedStaff(tx), "platform_ops");

      const overturned = await decideClaim(corrected.secondClaimId, {
        action: "overturn",
        note: STAFF_NOTE,
        corrections: {
          categories: { [secondCabangId]: { registrationUrl: NEW_REGISTRATION_URL } },
        },
      });

      expect(overturned.status).toBe(200);
      expect((await rowOf(tx, corrected.competitionId)).cabangFieldsMovedAt).not.toBeNull();
      const cabang = await categoryRowsOf(tx, corrected.competitionId);
      expect(cabang.map((row) => row.registrationUrl)).toEqual([storedUrl, NEW_REGISTRATION_URL]);

      const untouched = await buildUnmovedThenDisputed();
      actAs(await seedStaff(tx), "platform_ops");

      const overturnedWithNone = await decideClaim(untouched.secondClaimId, {
        action: "overturn",
        note: STAFF_NOTE,
        corrections: {},
      });

      expect(overturnedWithNone.status).toBe(200);
      const row = await rowOf(tx, untouched.competitionId);
      expect(row.cabangFieldsMovedAt).toBeNull();
      expect(row.description).toBe("");
    });
  });

  it("an overturn empties the general description and guidebook link of the row once the cabang hold the values", async () => {
    await inRollback(async (tx) => {
      const guidebookUrl = `https://lomba.example/panduan/${freshPart()}`;
      const buildUnmovedThenDisputed = async (): Promise<Dispute> => {
        const registrationUrl = `https://lomba.example/daftar/${freshPart()}`;
        const fields = lombaFields({ signUpUrl: registrationUrl, description: LOMBA_DESCRIPTION });
        const dispute = await buildMovedThenDisputed(tx, fields);
        await plantUnmovedRepost(tx, dispute.competitionId, {
          registrationUrl,
          guidebookUrl,
          location: "online",
          description: LOMBA_DESCRIPTION,
        });
        return dispute;
      };
      const corrected = await buildUnmovedThenDisputed();
      const cabangId = await cabangIdAt(tx, corrected.competitionId, 0);
      actAs(await seedStaff(tx), "platform_ops");

      const overturned = await decideClaim(corrected.secondClaimId, {
        action: "overturn",
        note: STAFF_NOTE,
        corrections: { categories: { [cabangId]: { registrationUrl: NEW_REGISTRATION_URL } } },
      });

      expect(overturned.status).toBe(200);
      const emptied = await rowOf(tx, corrected.competitionId);
      expect(emptied.description).toBe("");
      expect(emptied.guidebookUrl).toBeNull();

      const untouched = await buildUnmovedThenDisputed();
      actAs(await seedStaff(tx), "platform_ops");

      const overturnedWithNone = await decideClaim(untouched.secondClaimId, {
        action: "overturn",
        note: STAFF_NOTE,
      });

      expect(overturnedWithNone.status).toBe(200);
      const kept = await rowOf(tx, untouched.competitionId);
      expect(kept.description).toBe("");
      expect(kept.guidebookUrl).toBe(guidebookUrl);
    });
  });

  // An unmoved repost of two cabang, overturned with no correction. Each cabang holds the
  // description given for it.
  const overturnUnmovedRepost = async (tx: Database, cabangDescriptions: string[]) => {
    const registrationUrl = `https://lomba.example/daftar/${freshPart()}`;
    const fields = lombaFields({
      signUpUrl: registrationUrl,
      categories: cabangDescriptions.map((description, at) =>
        oneCabang(`Cabang ${at}`, { description }),
      ),
    });
    const dispute = await buildMovedThenDisputed(tx, fields);
    await plantUnmovedRepost(tx, dispute.competitionId, {
      registrationUrl,
      location: "online",
      description: LOMBA_DESCRIPTION,
    });
    actAs(await seedStaff(tx), "platform_ops");
    const overturned = await decideClaim(dispute.secondClaimId, {
      action: "overturn",
      note: STAFF_NOTE,
    });
    expect(overturned.status).toBe(200);
    return rowOf(tx, dispute.competitionId);
  };

  it("an overturn empties the general description once every cabang has its own", async () => {
    await inRollback(async (tx) => {
      const row = await overturnUnmovedRepost(tx, ["Uraian olimpiade.", "Uraian debat."]);

      expect(row.description).toBe("");
      expect(row.cabangFieldsMovedAt).toBeNull();
      expect(row.location).toBe("online");
    });
  });

  it("an overturn keeps the general description while one cabang has none of its own", async () => {
    await inRollback(async (tx) => {
      const row = await overturnUnmovedRepost(tx, ["Uraian olimpiade.", "   "]);

      expect(row.description).toBe(LOMBA_DESCRIPTION);
    });
  });

  it("an overturn that takes the repost down may leave a cabang with no link", async () => {
    await inRollback(async (tx) => {
      const competitionId = await createStaffRepost(tx);
      const first = await seedClaimant(tx, "pertama");
      actAs(first.user);
      const moved = await fileClaim(
        competitionId,
        moveClaimBody("organization_email", first.workspaceId),
      );
      expect(moved.body.outcome).toBe("moved");
      const second = await seedClaimant(tx, "kedua");
      actAs(second.user);
      const disputed = await fileClaim(competitionId, takeDownClaimBody("staff_check"));
      expect(disputed.body.outcome).toBe("disputed");
      actAs(await seedStaff(tx), "platform_ops");
      const cabangId = await cabangIdAt(tx, competitionId, 0);

      const overturned = await decideClaim(disputed.body.claimId, {
        action: "overturn",
        note: STAFF_NOTE,
        corrections: { categories: { [cabangId]: { registrationUrl: "" } } },
      });

      expect(overturned.status).toBe(200);
      expect((await rowOf(tx, competitionId)).takenDownAt).not.toBeNull();
      const cabang = await categoryRowsOf(tx, competitionId);
      expect(cabang.map((row) => row.registrationUrl)).toEqual([null]);
    });
  });

  it("an overturn that moves a live repost refuses the same correction", async () => {
    await inRollback(async (tx) => {
      const dispute = await buildMovedThenDisputed(tx);
      actAs(await seedStaff(tx), "platform_ops");
      const cabangId = await cabangIdAt(tx, dispute.competitionId, 0);

      const refused = await decideClaim(dispute.secondClaimId, {
        action: "overturn",
        note: STAFF_NOTE,
        corrections: { categories: { [cabangId]: { registrationUrl: "" } } },
      });

      expect(refused.status).toBe(409);
      expect(refused.body.error.code).toBe("repost_cabang_link_required");
      expect((await claimRowOf(tx, dispute.firstClaimId)).status).toBe("approved");
      expect((await claimRowOf(tx, dispute.secondClaimId)).status).toBe("disputed");
    });
  });

  it("an overturn deletes the guidebook file it corrects", async () => {
    await inRollback(async (tx) => {
      const dispute = await buildMovedThenDisputed(tx, movedListingFields());
      expect((await rowOf(tx, dispute.competitionId)).cabangFieldsMovedAt).not.toBeNull();
      await plantNamedGuidebookFile(tx, dispute.competitionId);
      actAs(await seedStaff(tx), "platform_ops");
      const [fileId] = (await guidebookHoldingsOf(tx, dispute.competitionId)).fileIds;

      const overturned = await decideClaim(dispute.secondClaimId, {
        action: "overturn",
        note: STAFF_NOTE,
        corrections: { guidebooks: [{ fileId, remove: true }] },
      });

      expect(overturned.status).toBe(200);
      expect(await guidebookHoldingsOf(tx, dispute.competitionId)).toEqual({
        fileIds: [],
        namedIds: [null],
      });
      expect(routeState.deletedKeys).toContain(
        `repost-guidebooks/${dispute.competitionId}/panduan.pdf`,
      );
    });
  });

  it("an overturn empties the notes of the reader", async () => {
    await inRollback(async (tx) => {
      const dispute = await buildMovedThenDisputed(tx, lombaFields());
      // Planted directly: only the reader writes its notes.
      await tx
        .update(schema.competitions)
        .set({ workerReviewNotes: { checks: [], notes: ["Nomor di postingan: 081234567890"] } })
        .where(eq(schema.competitions.id, dispute.competitionId));
      actAs(await seedStaff(tx), "platform_ops");

      const overturned = await decideClaim(dispute.secondClaimId, {
        action: "overturn",
        note: STAFF_NOTE,
      });

      expect(overturned.status).toBe(200);
      expect((await rowOf(tx, dispute.competitionId)).workerReviewNotes).toBeNull();
    });
  });

  it("an overturn that corrects only the list stores it", async () => {
    await inRollback(async (tx) => {
      const url = `https://lomba.example/panduan/${freshPart()}`;
      const fields = lombaFields({ categories: [oneCabang("Cabang Olimpiade")] });
      const dispute = await buildMovedThenDisputed(tx, fields);
      // Planted directly: an old listing holds its guidebook on the cabang, which no save writes.
      await tx
        .update(schema.competitionCategories)
        .set({ guidebookUrl: url })
        .where(eq(schema.competitionCategories.competitionId, dispute.competitionId));
      actAs(await seedStaff(tx), "platform_ops");

      const overturned = await decideClaim(dispute.secondClaimId, {
        action: "overturn",
        note: STAFF_NOTE,
        corrections: { guidebooks: [{ url, name: "Panduan resmi" }] },
      });

      expect(overturned.status).toBe(200);
      expect(await loadRepostGuidebooks(tx, dispute.competitionId)).toEqual([
        { name: "Panduan resmi", url, fileId: null },
      ]);
      const audit = await auditRowsOf(
        tx,
        CLAIM_STAFF_AUDIT_EVENTS.overturned,
        dispute.competitionId,
      );
      expect(audit[0]?.metadata).toMatchObject({ cabangFields: [], guidebookListChanged: true });
    });
  });

  it("overturn a take down by a move dispute moves the repost and tells the claimant it moved", async () => {
    await inRollback(async (tx) => {
      const competitionId = await createStaffRepost(tx);
      const house = await houseWorkspaceOf(tx);
      const before = await rowOf(tx, competitionId);
      const first = await seedClaimant(tx, "pertama");
      actAs(first.user);
      const takenDown = await fileClaim(competitionId, takeDownClaimBody("organization_email"));
      expect(takenDown.body.outcome).toBe("taken_down");
      const second = await seedClaimant(tx, "kedua");
      actAs(second.user);
      const disputed = await fileClaim(
        competitionId,
        moveClaimBody("staff_check", second.workspaceId),
      );
      expect(disputed.body.outcome).toBe("disputed");
      const staff = await seedStaff(tx);
      actAs(staff, "platform_ops");
      vi.mocked(enqueueCompetitionSearchSync).mockClear();
      vi.mocked(enqueueRepostNotice).mockClear();

      const overturned = await decideClaim(disputed.body.claimId, {
        action: "overturn",
        note: STAFF_NOTE,
      });

      expect(overturned.status).toBe(200);
      expect((await claimRowOf(tx, takenDown.body.claimId)).status).toBe("overturned");
      expect((await claimRowOf(tx, disputed.body.claimId)).status).toBe("approved");
      const moved = await rowOf(tx, competitionId);
      expect(moved.takenDownAt).toBeNull();
      expect(moved.takenDownKind).toBeNull();
      expect(moved.takenDownByUserId).toBeNull();
      expect(moved.institutionId).toBe(second.workspaceId);
      expect(moved.claimedByUserId).toBe(second.user.id);
      expect(await contactCountOf(tx, competitionId)).toBe(0);
      const redirect = await findRedirectTarget(house.slug, before.slug, tx);
      expect(redirect).toEqual({
        institutionSlug: await workspaceSlugOf(tx, second.workspaceId),
        competitionSlug: moved.slug,
      });
      expect(enqueueCompetitionSearchSync).toHaveBeenCalledWith({
        competitionId,
        action: "upsert",
      });
      expect(enqueueRepostNotice).toHaveBeenCalledWith(
        expect.objectContaining({
          recipientUserId: second.user.id,
          competitionId,
          kind: "claimant_approved_move",
        }),
      );
      const restoreOfLiveRepost = await restore(competitionId);
      expect(restoreOfLiveRepost.status).toBe(409);
      expect(restoreOfLiveRepost.body.error.code).toBe("repost_not_restorable");
    });
  });

  it("overturn a take down by a take down dispute leaves the repost down in the second claimant's name", async () => {
    await inRollback(async (tx) => {
      const competitionId = await createStaffRepost(tx);
      const first = await seedClaimant(tx, "pertama");
      actAs(first.user);
      const takenDown = await fileClaim(competitionId, takeDownClaimBody("organization_email"));
      expect(takenDown.body.outcome).toBe("taken_down");
      const second = await seedClaimant(tx, "kedua");
      actAs(second.user);
      const disputed = await fileClaim(competitionId, takeDownClaimBody("staff_check"));
      expect(disputed.body.outcome).toBe("disputed");
      const staff = await seedStaff(tx);
      actAs(staff, "platform_ops");

      const overturned = await decideClaim(disputed.body.claimId, {
        action: "overturn",
        note: STAFF_NOTE,
      });

      expect(overturned.status).toBe(200);
      const down = await rowOf(tx, competitionId);
      expect(down.takenDownKind).toBe("organizer_request");
      expect(down.takenDownByUserId).toBe(second.user.id);
      expect(down.claimedByUserId).toBe(second.user.id);
      expect(down.takenDownAt?.getTime()).toBe(down.claimedAt?.getTime());
    });
  });

  it("overturn a move by a take down dispute puts the repost back in the house workspace, claimed and taken down, with a redirect from the first claimant's address", async () => {
    await inRollback(async (tx) => {
      const competitionId = await createStaffRepost(tx);
      const house = await houseWorkspaceOf(tx);
      const before = await rowOf(tx, competitionId);
      const first = await seedClaimant(tx, "pertama");
      actAs(first.user);
      const moved = await fileClaim(
        competitionId,
        moveClaimBody("organization_email", first.workspaceId),
      );
      expect(moved.body.outcome).toBe("moved");
      const second = await seedClaimant(tx, "kedua");
      actAs(second.user);
      const disputed = await fileClaim(competitionId, takeDownClaimBody("staff_check"));
      expect(disputed.body.outcome).toBe("disputed");
      const staff = await seedStaff(tx);
      actAs(staff, "platform_ops");
      vi.mocked(enqueueCompetitionSearchSync).mockClear();

      const overturned = await decideClaim(disputed.body.claimId, {
        action: "overturn",
        note: STAFF_NOTE,
      });

      expect(overturned.status).toBe(200);
      expect((await claimRowOf(tx, moved.body.claimId)).status).toBe("overturned");
      expect((await claimRowOf(tx, disputed.body.claimId)).status).toBe("approved");
      const down = await rowOf(tx, competitionId);
      expect(down.institutionId).toBe(house.id);
      expect(down.takenDownKind).toBe("organizer_request");
      expect(down.takenDownByUserId).toBe(second.user.id);
      expect(down.claimedByUserId).toBe(second.user.id);
      expect(down.takenDownAt?.getTime()).toBe(down.claimedAt?.getTime());
      const target = { institutionSlug: house.slug, competitionSlug: down.slug };
      const firstAddress = await findRedirectTarget(
        await workspaceSlugOf(tx, first.workspaceId),
        before.slug,
        tx,
      );
      expect(firstAddress).toEqual(target);
      expect(enqueueCompetitionSearchSync).toHaveBeenCalledWith({
        competitionId,
        action: "remove",
      });
      const audit = await auditRowsOf(tx, CLAIM_STAFF_AUDIT_EVENTS.overturned, competitionId);
      expect(audit).toHaveLength(1);
      expect(audit[0]?.metadata).toMatchObject({ previousInstitutionId: first.workspaceId });
    });
  });

  it("overturn after a staff takedown of a moved repost answers repost_claim_restore_first", async () => {
    await inRollback(async (tx) => {
      const dispute = await buildMovedThenDisputed(tx);
      const staff = await seedStaff(tx);
      actAs(staff, "platform_ops");
      const takenDown = await takeDownAsStaff(dispute.competitionId);
      expect(takenDown.status).toBe(200);
      expect((await rowOf(tx, dispute.competitionId)).takenDownKind).toBe("staff");

      const refused = await decideClaim(dispute.secondClaimId, {
        action: "overturn",
        note: STAFF_NOTE,
      });

      expect(refused.status).toBe(409);
      expect(refused.body.error.code).toBe("repost_claim_restore_first");
      expect((await claimRowOf(tx, dispute.firstClaimId)).status).toBe("approved");
      expect((await claimRowOf(tx, dispute.secondClaimId)).status).toBe("disputed");
      expect((await rowOf(tx, dispute.competitionId)).institutionId).toBe(
        dispute.first.workspaceId,
      );
    });
  });

  it("overturn after a takedown on a request answers repost_claim_takedown_final, since restore would refuse it", async () => {
    await inRollback(async (tx) => {
      const dispute = await buildMovedThenDisputed(tx);
      const requested = await requestWholeTakedown(dispute.competitionId);
      expect(requested.status).toBe(201);
      const staff = await seedStaff(tx);
      actAs(staff, "platform_ops");
      const decided = await decideTakedown(requested.body.id);
      expect(decided.status).toBe(200);
      expect((await restore(dispute.competitionId)).body.error.code).toBe("repost_not_restorable");

      const refused = await decideClaim(dispute.secondClaimId, {
        action: "overturn",
        note: STAFF_NOTE,
      });

      expect(refused.status).toBe(409);
      expect(refused.body.error.code).toBe("repost_claim_takedown_final");
      expect(refused.body.error.message).toBe(
        "Repost ini diturunkan atas permintaan. Klaim pertama hanya bisa dipertahankan atau ditolak.",
      );
      expect((await claimRowOf(tx, dispute.firstClaimId)).status).toBe("approved");
      expect((await claimRowOf(tx, dispute.secondClaimId)).status).toBe("disputed");
      expect((await rowOf(tx, dispute.competitionId)).institutionId).toBe(
        dispute.first.workspaceId,
      );
    });
  });

  it("overturn of a move into a workspace that is suspended now moves the repost to the target", async () => {
    await inRollback(async (tx) => {
      const dispute = await buildMovedThenDisputed(tx);
      // Planted directly: the suspension screen is not a route of this step.
      await tx
        .update(schema.institutions)
        .set({ suspendedAt: new Date() })
        .where(eq(schema.institutions.id, dispute.first.workspaceId));
      const staff = await seedStaff(tx);
      actAs(staff, "platform_ops");

      const overturned = await decideClaim(dispute.secondClaimId, {
        action: "overturn",
        note: STAFF_NOTE,
      });

      expect(overturned.status).toBe(200);
      const moved = await rowOf(tx, dispute.competitionId);
      expect(moved.institutionId).toBe(dispute.second.workspaceId);
      expect(moved.claimedByUserId).toBe(dispute.second.user.id);
      expect((await claimRowOf(tx, dispute.firstClaimId)).status).toBe("overturned");
      expect((await claimRowOf(tx, dispute.secondClaimId)).status).toBe("approved");
    });
  });

  it("overturn of a move into a target that is suspended is still refused", async () => {
    await inRollback(async (tx) => {
      const dispute = await buildMovedThenDisputed(tx);
      // Planted directly: the suspension screen is not a route of this step.
      await tx
        .update(schema.institutions)
        .set({ suspendedAt: new Date() })
        .where(eq(schema.institutions.id, dispute.second.workspaceId));
      const staff = await seedStaff(tx);
      actAs(staff, "platform_ops");

      const refused = await decideClaim(dispute.secondClaimId, {
        action: "overturn",
        note: STAFF_NOTE,
      });

      expect(refused.status).toBe(409);
      expect(refused.body.error.code).toBe("repost_claim_target_invalid");
      expect((await rowOf(tx, dispute.competitionId)).institutionId).toBe(
        dispute.first.workspaceId,
      );
    });
  });

  it("a repost moved back to the house workspace keeps its address when it is free there", async () => {
    await inRollback(async (tx) => {
      const competitionId = await createStaffRepost(tx);
      const house = await houseWorkspaceOf(tx);
      const before = await rowOf(tx, competitionId);
      const first = await seedClaimant(tx, "pertama");
      actAs(first.user);
      const moved = await fileClaim(
        competitionId,
        moveClaimBody("organization_email", first.workspaceId),
      );
      expect(moved.body.outcome).toBe("moved");
      const second = await seedClaimant(tx, "kedua");
      actAs(second.user);
      const disputed = await fileClaim(competitionId, takeDownClaimBody("staff_check"));
      expect(disputed.body.outcome).toBe("disputed");
      const staff = await seedStaff(tx);
      actAs(staff, "platform_ops");

      const overturned = await decideClaim(disputed.body.claimId, {
        action: "overturn",
        note: STAFF_NOTE,
      });

      expect(overturned.status).toBe(200);
      const down = await rowOf(tx, competitionId);
      expect(down.institutionId).toBe(house.id);
      expect(down.slug).toBe(before.slug);
    });
  });

  it("a move into the workspace the repost is in writes no new redirect and keeps the address", async () => {
    await inRollback(async (tx) => {
      const dispute = await buildMovedThenDisputed(tx);
      const before = await rowOf(tx, dispute.competitionId);
      const third = await seedClaimant(tx, "ketiga");
      // Planted directly: the third claimant joins the workspace the repost already stands in.
      await seedMembership(tx, dispute.first.workspaceId, third.user.id, "institution_staff");
      actAs(third.user);
      const sameWorkspace = await fileClaim(
        dispute.competitionId,
        moveClaimBody("staff_check", dispute.first.workspaceId),
      );
      expect(sameWorkspace.body.outcome).toBe("disputed");
      const redirectsBefore = await tx
        .select()
        .from(schema.competitionAddressRedirects)
        .where(eq(schema.competitionAddressRedirects.competitionId, dispute.competitionId));
      const staff = await seedStaff(tx);
      actAs(staff, "platform_ops");

      const overturned = await decideClaim(sameWorkspace.body.claimId, {
        action: "overturn",
        note: STAFF_NOTE,
      });

      expect(overturned.status).toBe(200);
      const after = await rowOf(tx, dispute.competitionId);
      expect(after.institutionId).toBe(dispute.first.workspaceId);
      expect(after.slug).toBe(before.slug);
      const redirectsAfter = await tx
        .select()
        .from(schema.competitionAddressRedirects)
        .where(eq(schema.competitionAddressRedirects.competitionId, dispute.competitionId));
      expect(redirectsAfter).toHaveLength(redirectsBefore.length);
    });
  });

  it("a take down claim, a restore and a request takedown leave the repost down for good and closed to claims", async () => {
    await inRollback(async (tx) => {
      const competitionId = await createStaffRepost(tx);
      const claimant = await seedClaimant(tx, "pertama");
      actAs(claimant.user);
      const takenDown = await fileClaim(competitionId, takeDownClaimBody("organization_email"));
      expect(takenDown.body.outcome).toBe("taken_down");
      const staff = await seedStaff(tx);
      actAs(staff, "platform_ops");

      const restored = await restore(competitionId);

      expect(restored.status).toBe(200);
      const live = await rowOf(tx, competitionId);
      expect(live.takenDownAt).toBeNull();
      expect(live.claimedAt).toBeNull();
      expect(live.claimedByUserId).toBeNull();
      expect((await claimRowOf(tx, takenDown.body.claimId)).status).toBe("approved");

      const requested = await requestWholeTakedown(competitionId);
      expect(requested.status).toBe(201);
      const decided = await decideTakedown(requested.body.id);
      expect(decided.status).toBe(200);
      expect((await rowOf(tx, competitionId)).takenDownKind).toBe("organizer_request");

      const refusedRestore = await restore(competitionId);
      const newcomer = await seedClaimant(tx, "baru");
      actAs(newcomer.user);
      const refusedClaim = await fileClaim(
        competitionId,
        moveClaimBody("staff_check", newcomer.workspaceId),
      );

      expect(refusedRestore.status).toBe(409);
      expect(refusedRestore.body.error.code).toBe("repost_not_restorable");
      expect(refusedClaim.status).toBe(404);
      expect(refusedClaim.body.error.code).toBe("repost_not_found");
    });
  });

  it("a take down claim keeps the guidebook file, and a restore shows it on its cabang again", async () => {
    await inRollback(async (tx) => {
      const competitionId = await createStaffRepost(tx);
      const fileId = await plantNamedGuidebookFile(tx, competitionId);
      const claimant = await seedClaimant(tx, "pertama");
      actAs(claimant.user);
      const takenDown = await fileClaim(competitionId, takeDownClaimBody("organization_email"));
      expect(takenDown.body.outcome).toBe("taken_down");
      const held = { fileIds: [fileId], namedIds: [fileId] };
      expect(await guidebookHoldingsOf(tx, competitionId)).toEqual(held);
      const staff = await seedStaff(tx);
      actAs(staff, "platform_ops");

      const restored = await restore(competitionId);

      expect(restored.status).toBe(200);
      expect((await rowOf(tx, competitionId)).takenDownAt).toBeNull();
      expect(await guidebookHoldingsOf(tx, competitionId)).toEqual(held);
    });
  });

  const takeDownByClaimWithAFile = async (
    tx: Database,
  ): Promise<{ competitionId: string; claimId: string; fileId: string }> => {
    const competitionId = await createStaffRepost(tx);
    const fileId = await plantNamedGuidebookFile(tx, competitionId);
    const claimant = await seedClaimant(tx, "pertama");
    actAs(claimant.user);
    const takenDown = await fileClaim(competitionId, takeDownClaimBody("organization_email"));
    expect(takenDown.body.outcome).toBe("taken_down");
    return { competitionId, claimId: takenDown.body.claimId, fileId };
  };

  it("a restore 29 days after a take down claim goes through and shows the file on its cabang", async () => {
    await inRollback(async (tx) => {
      const { competitionId, fileId } = await takeDownByClaimWithAFile(tx);
      await ageClaimTakedown(tx, competitionId, 29);
      actAs(await seedStaff(tx), "platform_ops");

      const restored = await restore(competitionId);

      expect(restored.status).toBe(200);
      expect((await rowOf(tx, competitionId)).takenDownAt).toBeNull();
      expect(await guidebookHoldingsOf(tx, competitionId)).toEqual({
        fileIds: [fileId],
        namedIds: [fileId],
      });
    });
  });

  it("a restore 30 days after a take down claim is refused and changes nothing", async () => {
    await inRollback(async (tx) => {
      const { competitionId } = await takeDownByClaimWithAFile(tx);
      await ageClaimTakedown(tx, competitionId, 30);
      actAs(await seedStaff(tx), "platform_ops");
      const before = await rowOf(tx, competitionId);
      const heldBefore = await guidebookHoldingsOf(tx, competitionId);

      const refused = await restore(competitionId);

      expect(await rowOf(tx, competitionId)).toEqual(before);
      expect(await guidebookHoldingsOf(tx, competitionId)).toEqual(heldBefore);
      expect(refused.status).toBe(409);
      expect(refused.body.error.code).toBe("repost_not_restorable");
    });
  });

  it("an overturn 30 days after a take down claim is refused and changes nothing", async () => {
    await inRollback(async (tx) => {
      const { competitionId, claimId } = await takeDownByClaimWithAFile(tx);
      const second = await seedClaimant(tx, "kedua");
      actAs(second.user);
      const disputed = await fileClaim(
        competitionId,
        moveClaimBody("staff_check", second.workspaceId),
      );
      expect(disputed.body.outcome).toBe("disputed");
      await ageClaimTakedown(tx, competitionId, 30);
      actAs(await seedStaff(tx), "platform_ops");
      const before = await rowOf(tx, competitionId);

      const refused = await decideClaim(disputed.body.claimId, {
        action: "overturn",
        note: STAFF_NOTE,
      });

      expect(await rowOf(tx, competitionId)).toEqual(before);
      expect((await claimRowOf(tx, claimId)).status).toBe("approved");
      expect((await claimRowOf(tx, disputed.body.claimId)).status).toBe("disputed");
      expect(refused.status).toBe(409);
      expect(refused.body.error.code).toBe("repost_claim_takedown_final");
    });
  });

  it("a takedown for the organiser that a claim made keeps them while it can be undone", async () => {
    await inRollback(async (tx) => {
      const chatLink = "https://wa.me/6281200000000";
      const howToRegister = "Kirim email ke panitia.";
      const fields = lombaFields({
        categories: [
          oneCabang("Cabang Olimpiade", {
            registrationUrl: chatLink,
            registrationInstructions: howToRegister,
          }),
        ],
      });
      const competitionId = await createStaffRepost(tx, fields);
      const claimant = await seedClaimant(tx, "pertama");
      actAs(claimant.user);
      const takenDown = await fileClaim(competitionId, takeDownClaimBody("organization_email"));
      expect(takenDown.body.outcome).toBe("taken_down");
      const contactsOf = async () =>
        (await categoryRowsOf(tx, competitionId)).map((row) => [
          row.registrationUrl,
          row.registrationInstructions,
        ]);
      await ageClaimTakedown(tx, competitionId, 29);

      await purgeUnusedGuidebookFiles(tx, new Date());

      expect(await contactsOf()).toEqual([[chatLink, howToRegister]]);

      await ageClaimTakedown(tx, competitionId, 30);
      await purgeUnusedGuidebookFiles(tx, new Date());

      expect(await contactsOf()).toEqual([[null, null]]);
    });
  });

  it("the nightly step finds a repost that holds only a chat guidebook", async () => {
    await inRollback(async (tx) => {
      const chatLink = "https://wa.me/6281200000000";
      const listed = { name: "Chat panitia", url: chatLink, fileId: null };
      const withList = await createStaffRepost(tx, lombaFields({ guidebooks: [listed] }));
      const withColumn = await createStaffRepost(tx);
      // Planted directly: no route writes the old guidebook column.
      await tx
        .update(schema.competitionCategories)
        .set({ guidebookUrl: chatLink })
        .where(eq(schema.competitionCategories.competitionId, withColumn));
      for (const competitionId of [withList, withColumn]) {
        const claimant = await seedClaimant(tx, "pertama");
        actAs(claimant.user);
        const takenDown = await fileClaim(competitionId, takeDownClaimBody("organization_email"));
        expect(takenDown.body.outcome).toBe("taken_down");
        await ageClaimTakedown(tx, competitionId, 30);
      }
      const columnLinks = async () =>
        (await categoryRowsOf(tx, withColumn)).map((row) => row.guidebookUrl);
      expect(await loadRepostGuidebooks(tx, withList)).toEqual([listed]);
      expect(await columnLinks()).toEqual([chatLink]);

      await purgeUnusedGuidebookFiles(tx, new Date());

      expect(await loadRepostGuidebooks(tx, withList)).toEqual([]);
      expect(await columnLinks()).toEqual([null]);
    });
  });

  it("a restored take down claim leaves the repost unclaimed, so its poster can edit it again", async () => {
    await inRollback(async (tx) => {
      const fields = lombaFields();
      const { competitionId, poster } = await createManualRepost(tx, fields);
      const claimant = await seedClaimant(tx, "pertama");
      actAs(claimant.user);
      const filed = await fileClaim(competitionId, takeDownClaimBody("staff_check"));
      expect(filed.body.outcome).toBe("pending");
      const staff = await seedStaff(tx);
      actAs(staff, "platform_ops");
      const approved = await decideClaim(filed.body.claimId, { action: "approve", note: null });
      expect(approved.body.claim.outcome).toBe("taken_down");
      const down = await rowOf(tx, competitionId);
      expect(down.claimedByUserId).toBe(claimant.user.id);

      const restored = await restore(competitionId);

      expect(restored.status).toBe(200);
      const live = await rowOf(tx, competitionId);
      expect(live.takenDownAt).toBeNull();
      expect(live.claimedAt).toBeNull();
      expect(live.claimedByUserId).toBeNull();
      actAs(poster);
      const description = "Deskripsi setelah dipulihkan.";
      const categories = (fields.categories as Body[]).map((cabang) => ({
        ...cabang,
        description,
      }));
      const edited = await reply(
        await manualPatchRoute(jsonRequest("PATCH", { categories }), paramsOf(competitionId)),
      );
      expect(edited.status).toBe(200);
      const saved = await categoryRowsOf(tx, competitionId);
      expect(saved.map((row) => row.description)).toEqual([description]);
    });
  });

  it("a staff takedown of a claimed repost keeps its claim when it is restored", async () => {
    await inRollback(async (tx) => {
      const dispute = await buildMovedThenDisputed(tx);
      const staff = await seedStaff(tx);
      actAs(staff, "platform_ops");
      expect((await takeDownAsStaff(dispute.competitionId)).status).toBe(200);

      const restored = await restore(dispute.competitionId);

      expect(restored.status).toBe(200);
      const live = await rowOf(tx, dispute.competitionId);
      expect(live.takenDownAt).toBeNull();
      expect(live.claimedByUserId).toBe(dispute.first.user.id);
      expect(live.institutionId).toBe(dispute.first.workspaceId);
    });
  });

  it("an approved take down claim leaves claim columns and takedown columns that agree, and an audit row", async () => {
    await inRollback(async (tx) => {
      const competitionId = await createStaffRepost(tx);
      const house = await houseWorkspaceOf(tx);
      const claimant = await seedClaimant(tx, "pertama");
      actAs(claimant.user);
      const takenDown = await fileClaim(competitionId, takeDownClaimBody("organization_email"));
      expect(takenDown.body.outcome).toBe("taken_down");

      const down = await rowOf(tx, competitionId);

      expect(down.claimedByUserId).toBe(claimant.user.id);
      expect(down.takenDownByUserId).toBe(claimant.user.id);
      expect(down.takenDownAt?.getTime()).toBe(down.claimedAt?.getTime());
      const audit = await tx
        .select()
        .from(schema.institutionAuditLogs)
        .where(
          and(
            eq(schema.institutionAuditLogs.institutionId, house.id),
            eq(schema.institutionAuditLogs.action, "repost.claimed"),
            sql`${schema.institutionAuditLogs.metadata}->>'competitionId' = ${competitionId}`,
          ),
        );
      expect(audit).toHaveLength(1);
      expect(audit[0]?.metadata).toEqual({ competitionId, claimId: takenDown.body.claimId });
    });
  });

  it("a claim, an approval and a request refuse a repost in a suspended workspace", async () => {
    await inRollback(async (tx) => {
      const dispute = await buildMovedThenDisputed(tx);
      // Planted directly: the suspension screen is not a route of this step.
      await tx
        .update(schema.institutions)
        .set({ suspendedAt: new Date() })
        .where(eq(schema.institutions.id, dispute.first.workspaceId));
      const newcomer = await seedClaimant(tx, "baru");
      actAs(newcomer.user);
      const refusedClaim = await fileClaim(
        dispute.competitionId,
        moveClaimBody("staff_check", newcomer.workspaceId),
      );
      const refusedRequest = await requestWholeTakedown(dispute.competitionId);
      const staff = await seedStaff(tx);
      actAs(staff, "platform_ops");

      const refusedApproval = await decideClaim(dispute.secondClaimId, {
        action: "approve",
        note: null,
      });

      expect(refusedClaim.status).toBe(404);
      expect(refusedRequest.status).toBe(404);
      expect(refusedApproval.status).toBe(404);
      expect((await claimRowOf(tx, dispute.secondClaimId)).status).toBe("disputed");
    });
  });

  it("restore refuses a repost in a suspended workspace", async () => {
    await inRollback(async (tx) => {
      const competitionId = await createStaffRepost(tx);
      const house = await houseWorkspaceOf(tx);
      const claimant = await seedClaimant(tx, "pertama");
      actAs(claimant.user);
      const takenDown = await fileClaim(competitionId, takeDownClaimBody("organization_email"));
      expect(takenDown.body.outcome).toBe("taken_down");
      // Planted directly: the suspension screen is not a route of this step.
      await tx
        .update(schema.institutions)
        .set({ suspendedAt: new Date() })
        .where(eq(schema.institutions.id, house.id));
      const staff = await seedStaff(tx);
      actAs(staff, "platform_ops");

      const refused = await restore(competitionId);

      expect(refused.status).toBe(404);
      expect((await rowOf(tx, competitionId)).takenDownAt).not.toBeNull();
    });
  });

  it("restore refuses a takedown on a request", async () => {
    await inRollback(async (tx) => {
      const competitionId = await createStaffRepost(tx);
      const requested = await reply(
        await requestTakedownRoute(
          jsonRequest(
            "POST",
            { requesterEmail: REQUESTER_EMAIL, reason: REQUEST_REASON, scope: "whole_listing" },
            { "x-forwarded-for": REQUESTER_IP },
          ),
          paramsOf(competitionId),
        ),
      );
      expect(requested.status).toBe(201);
      const staff = await seedStaff(tx);
      actAs(staff, "platform_ops");
      const decided = await reply(
        await decideTakedownRoute(
          jsonRequest("POST", { action: "take_down", note: STAFF_NOTE, releaseLinks: false }),
          { params: Promise.resolve({ requestId: requested.body.id }) },
        ),
      );
      expect(decided.status).toBe(200);
      expect((await rowOf(tx, competitionId)).takenDownKind).toBe("organizer_request");

      const refused = await restore(competitionId);

      expect(refused.status).toBe(409);
      expect(refused.body.error.code).toBe("repost_not_restorable");
      expect((await rowOf(tx, competitionId)).takenDownAt).not.toBeNull();
    });
  });
});

// ── Documents ────────────────────────────────────────────────────────────────────────────────

describeDb("the documents of a claim (real database)", () => {
  it("documents", async () => {
    await inRollback(async (tx) => {
      const competitionId = await createStaffRepost(tx);
      const { claimId, claimant } = await fileWaitingMove(tx, competitionId, "penyelenggara");
      actAs(claimant.user);
      const { fileKey } = await attachOneDocument(competitionId, claimId);
      const stranger = await seedUser(tx, "orang_lain");
      actAs(stranger);

      const refusedForCandidate = await readDocument(claimId, "0");

      expect(refusedForCandidate.status).toBe(403);
      expect(refusedForCandidate.body.url).toBeUndefined();

      actAs(claimant.user);
      const refusedForClaimant = await readDocument(claimId, "0");
      expect(refusedForClaimant.status).toBe(403);

      const staff = await seedStaff(tx);
      actAs(staff, "platform_ops");
      const opened = await readDocument(claimId, "0");
      const missing = await readDocument(claimId, "2");
      const outOfRange = await readDocument(claimId, "3");
      const notANumber = await readDocument(claimId, "abc");

      expect(opened.status).toBe(200);
      expect(opened.body.url).toBe(`https://r2.test/get/${fileKey}?signed=1`);
      for (const refused of [missing, outOfRange, notANumber]) {
        expect(refused.status).toBe(404);
        expect(refused.body.error.code).toBe("repost_claim_document_not_found");
      }
      const audit = await auditRowsOf(tx, CLAIM_STAFF_AUDIT_EVENTS.documentOpened, competitionId);
      expect(audit).toHaveLength(1);
      expect(audit[0]?.metadata).toEqual({ competitionId, claimId, documentIndex: 0 });
    });
  });

  it("the queue lists a waiting claim and a disputed one for staff only", async () => {
    await inRollback(async (tx) => {
      const dispute = await buildMovedThenDisputed(tx);
      const { competitionId: manualId } = await createManualRepost(tx);
      const waiting = await fileWaitingMove(tx, manualId, "pemohon");
      const candidate = await seedUser(tx, "bukan_staf");
      actAs(candidate);
      const refused = await reply(
        await claimQueueRoute(
          new Request("https://lombakita.test/api/platform-ops/reposts/claims"),
        ),
      );
      const staff = await seedStaff(tx);
      actAs(staff, "platform_ops");

      const queue = await reply(
        await claimQueueRoute(
          new Request("https://lombakita.test/api/platform-ops/reposts/claims"),
        ),
      );
      const pendingPage = await reply(
        await claimQueueRoute(
          new Request(
            "https://lombakita.test/api/platform-ops/reposts/claims?section=pending&page=1",
          ),
        ),
      );

      expect(refused.status).toBe(403);
      expect(pendingPage.body).toEqual({
        claims: (queue.body as { claims: { status: string }[] }).claims
          .filter((claim) => claim.status === "pending")
          .slice(0, 20),
        total: (queue.body as { claims: { status: string }[] }).claims.filter(
          (claim) => claim.status === "pending",
        ).length,
      });
      expect(queue.status).toBe(200);
      const byId = new Map(queue.body.claims.map((claim) => [claim.id, claim]));
      expect(byId.get(waiting.claimId)?.status).toBe("pending");
      expect(byId.get(dispute.secondClaimId)?.status).toBe("disputed");
      expect(byId.has(dispute.firstClaimId)).toBe(false);
    });
  });

  it("a claim on a repost that staff made gets the staff check line", async () => {
    await inRollback(async (tx) => {
      const competitionId = await createStaffRepost(tx);
      const { claimId } = await fileWaitingMove(tx, competitionId, "penyelenggara");
      const staff = await seedStaff(tx);

      const queue = await listClaimQueue(staff.id, tx);

      const claim = queue.find((item) => item.id === claimId);
      expect(claim?.staffCheck).toBe(
        "Hubungi penyelenggara hanya lewat kanal yang Anda temukan sendiri, bukan yang disebut di listing atau di dokumen klaim.",
      );
    });
  });

  it("the staff line names a website that nobody typed", async () => {
    await inRollback(async (tx) => {
      const competitionId = await createStaffRepost(
        tx,
        lombaFields({ organizerWebsiteTyped: false }),
      );
      const { claimId } = await fileWaitingMove(
        tx,
        competitionId,
        "penyelenggara",
        "organization_email",
      );
      const staff = await seedStaff(tx);

      const queue = await listClaimQueue(staff.id, tx);

      const claim = queue.find((item) => item.id === claimId);
      expect(claim?.staffCheck).toBe(
        "Situs penyelenggara belum tercatat diketik orang, bisa saja diisi Isian AI. Pastikan situs itu milik penyelenggara sebelum menyetujui.",
      );
    });
  });

  it("an overturn empties the typed website", async () => {
    await inRollback(async (tx) => {
      const dispute = await buildMovedThenDisputed(tx);
      const before = await rowOf(tx, dispute.competitionId);
      expect(before.organizerWebsiteTypedUrl).toBe(ORGANIZER_SITE);
      const staff = await seedStaff(tx);
      actAs(staff, "platform_ops");

      const cabangId = await cabangIdAt(tx, dispute.competitionId, 0);
      const overturned = await decideClaim(dispute.secondClaimId, {
        action: "overturn",
        note: STAFF_NOTE,
        corrections: { categories: { [cabangId]: { registrationUrl: NEW_REGISTRATION_URL } } },
      });

      expect(overturned.status).toBe(200);
      const after = await rowOf(tx, dispute.competitionId);
      expect(after.organizerWebsiteTypedUrl).toBeNull();
    });
  });

  // The staff line of a move with a matching email on a repost whose typed website is the given one.
  const staffLineFor = async (
    tx: Database,
    organizerWebsiteUrl: string,
    organizationDomain: string,
  ): Promise<string | null | undefined> => {
    const competitionId = await createStaffRepost(tx, lombaFields({ organizerWebsiteUrl }));
    const claimant = await seedClaimant(tx, "penyelenggara", organizationDomain);
    actAs(claimant.user);
    const filed = await fileClaim(
      competitionId,
      moveClaimBody("organization_email", claimant.workspaceId),
    );
    expect(filed.body.outcome).toBe("pending");
    const staff = await seedStaff(tx);
    const queue = await listClaimQueue(staff.id, tx);
    return queue.find((item) => item.id === filed.body.claimId)?.staffCheck;
  };

  it("the staff line names a typed website on a shared host", async () => {
    await inRollback(async (tx) => {
      const line = await staffLineFor(tx, "https://goers.co", "goers.co");

      expect(line).toBe(
        "Situs penyelenggara ada di layanan yang dipakai banyak pihak. Email yang cocok belum membuktikan pemiliknya.",
      );
    });
  });

  it("a claim that waits for another reason about the website gets no line", async () => {
    await inRollback(async (tx) => {
      const line = await staffLineFor(tx, `${ORGANIZER_SITE}/lomba`, ORGANIZER_DOMAIN);

      expect(line).toBeNull();
    });
  });

  it("an overturn whose corrections hold stages is refused and nothing changes", async () => {
    await inRollback(async (tx) => {
      const dispute = await buildMovedThenDisputed(tx);
      const before = await rowOf(tx, dispute.competitionId);
      actAs(await seedStaff(tx), "platform_ops");

      const refused = await decideClaim(dispute.secondClaimId, {
        action: "overturn",
        note: STAFF_NOTE,
        corrections: { stages: [] },
      });

      expect(refused.status).toBe(400);
      expect(refused.body.error.message).toBe(
        "Halaman ini sudah berubah. Muat ulang halaman lalu coba lagi.",
      );
      expect(await rowOf(tx, dispute.competitionId)).toEqual(before);
      expect((await claimRowOf(tx, dispute.secondClaimId)).status).toBe("disputed");
    });
  });

  it.each([
    { name: "a typed address", organizerWebsiteTyped: true, emptied: true },
    { name: "no typed address", organizerWebsiteTyped: false, emptied: undefined },
  ])(
    "the audit of an overturn of a repost with $name records whether one was emptied",
    async ({ organizerWebsiteTyped, emptied }) => {
      await inRollback(async (tx) => {
        const competitionId = await createStaffRepost(tx, lombaFields({ organizerWebsiteTyped }));
        const first = await fileWaitingMove(tx, competitionId, "pertama", "organization_email");
        const staff = await seedStaff(tx);
        actAs(staff, "platform_ops");
        // A claim that passed at once needs no approval.
        if ((await claimRowOf(tx, first.claimId)).status === "pending") {
          const approved = await decideClaim(first.claimId, { action: "approve", note: null });
          expect(approved.status).toBe(200);
        }
        const second = await fileWaitingMove(tx, competitionId, "kedua");

        actAs(staff, "platform_ops");
        const overturned = await decideClaim(second.claimId, {
          action: "overturn",
          note: STAFF_NOTE,
          corrections: {},
        });

        expect(overturned.status).toBe(200);
        const [audit] = await auditRowsOf(tx, CLAIM_STAFF_AUDIT_EVENTS.overturned, competitionId);
        expect((audit?.metadata as Body).typedWebsiteEmptied).toBe(emptied);
      });
    },
  );

  it("the staff line names the reader's website", async () => {
    await inRollback(async (tx) => {
      const readerRepostId = await createReaderRepost(tx);
      const onReaderRepost = await fileWaitingMove(
        tx,
        readerRepostId,
        "pemohon_satu",
        "organization_email",
      );
      const { competitionId: manualRepostId } = await createManualRepost(tx);
      const onManualRepost = await fileWaitingMove(
        tx,
        manualRepostId,
        "pemohon_dua",
        "organization_email",
      );
      const staff = await seedStaff(tx);

      const queue = await listClaimQueue(staff.id, tx);

      const readerClaim = queue.find((item) => item.id === onReaderRepost.claimId);
      expect(readerClaim?.staffCheck).toBe(
        "Situs penyelenggara diisi pembaca Instagram dari postingan. Pastikan situs itu milik penyelenggara sebelum menyetujui.",
      );
      const manualClaim = queue.find((item) => item.id === onManualRepost.claimId);
      expect(manualClaim?.staffCheck).toBeNull();
    });
  });

  it("a claim by the Instagram bio gets the bio check line", async () => {
    await inRollback(async (tx) => {
      const competitionId = await createStaffRepost(tx);
      const { claimId } = await fileWaitingMove(tx, competitionId, "pemohon", "instagram_bio");
      const staff = await seedStaff(tx);

      const queue = await listClaimQueue(staff.id, tx);

      const claim = queue.find((item) => item.id === claimId);
      expect(claim?.staffCheck).toBe(
        "Pastikan sendiri lewat pencarian bahwa akun sumber milik penyelenggara, lalu buka bio akun itu.",
      );
    });
  });

  it("the claim queue returns the last source field change after publish", async () => {
    await inRollback(async (tx) => {
      const { competitionId: editedId, poster: editor } = await createManualRepost(tx);
      const { competitionId: titleOnlyId, poster: titleEditor } = await createManualRepost(tx);
      // Planted directly: the transaction clock of this test is frozen at its start, so the
      // publish time is moved back to leave the saves below after it, as they are in a real run.
      await tx
        .update(schema.competitions)
        .set({ publishedAt: new Date(Date.now() - 60 * 60 * 1000) })
        .where(inArray(schema.competitions.id, [editedId, titleOnlyId]));
      actAs(editor);
      const sourceEdit = await reply(
        await manualPatchRoute(
          jsonRequest("PATCH", { sourceAccount: "@akunbaru" }),
          paramsOf(editedId),
        ),
      );
      // Planted directly: both saves would carry the frozen transaction time, so each save's audit
      // row is moved to its own time to tell the first change from the last.
      const firstChangeAt = new Date(Date.now() - 30 * 60 * 1000);
      await moveUpdateAuditRowsTo(tx, editedId, firstChangeAt);
      const websiteEdit = await reply(
        await manualPatchRoute(
          jsonRequest("PATCH", { organizerWebsiteUrl: "https://situs.example/baru" }),
          paramsOf(editedId),
        ),
      );
      const lastChangeAt = new Date(Date.now() - 10 * 60 * 1000);
      await moveUpdateAuditRowsTo(tx, editedId, lastChangeAt, firstChangeAt);
      actAs(titleEditor);
      const titleEdit = await reply(
        await manualPatchRoute(
          jsonRequest("PATCH", { title: "Judul yang diperbaiki" }),
          paramsOf(titleOnlyId),
        ),
      );
      const edited = await fileWaitingMove(tx, editedId, "pemohon_satu");
      const titleOnly = await fileWaitingMove(tx, titleOnlyId, "pemohon_dua");
      const staff = await seedStaff(tx);
      actAs(staff, "platform_ops");

      const queue = await reply(
        await claimQueueRoute(
          new Request("https://lombakita.test/api/platform-ops/reposts/claims"),
        ),
      );

      expect(sourceEdit.status).toBe(200);
      expect(websiteEdit.status).toBe(200);
      expect(titleEdit.status).toBe(200);
      const byId = new Map(queue.body.claims.map((claim) => [claim.id, claim]));
      const changedAt = byId.get(edited.claimId)?.sourceChangedAfterPublishAt;
      expect(changedAt).toBe(lastChangeAt.toISOString());
      expect(byId.get(titleOnly.claimId)?.sourceChangedAfterPublishAt).toBeNull();
    });
  });
});

// ── The audit trail ──────────────────────────────────────────────────────────────────────────

describeDb("the audit of a staff action on a claim (real database)", () => {
  it("audit holds ids only", async () => {
    await inRollback(async (tx) => {
      const allowedKeys = new Set([
        "competitionId",
        "claimId",
        "overturnedClaimId",
        "previousInstitutionId",
        "documentIndex",
        "cabangFields",
        "typedWebsiteEmptied",
      ]);
      const staff = await seedStaff(tx);

      // One repost walks through approve, keep, overturn and a document read.
      const competitionId = await createStaffRepost(tx);
      const first = await seedClaimant(tx, "pertama", null);
      actAs(first.user);
      const firstFiled = await fileClaim(
        competitionId,
        moveClaimBody("instagram_bio", first.workspaceId),
      );
      const { fileKey } = await attachOneDocument(competitionId, firstFiled.body.claimId);
      const second = await seedClaimant(tx, "kedua", null);
      actAs(second.user);
      const secondFiled = await fileClaim(
        competitionId,
        moveClaimBody("staff_check", second.workspaceId),
      );
      const third = await seedClaimant(tx, "ketiga", null);
      actAs(third.user);
      const thirdFiled = await fileClaim(
        competitionId,
        moveClaimBody("staff_check", third.workspaceId),
      );
      expect([firstFiled.body.outcome, secondFiled.body.outcome, thirdFiled.body.outcome]).toEqual([
        "pending",
        "pending",
        "pending",
      ]);
      actAs(staff, "platform_ops");
      expect(
        (await decideClaim(firstFiled.body.claimId, { action: "approve", note: STAFF_NOTE }))
          .status,
      ).toBe(200);
      expect(
        (await decideClaim(secondFiled.body.claimId, { action: "keep", note: STAFF_NOTE })).status,
      ).toBe(200);
      expect((await readDocument(firstFiled.body.claimId, "0")).status).toBe(200);
      const cabangId = await cabangIdAt(tx, competitionId, 0);
      expect(
        (
          await decideClaim(thirdFiled.body.claimId, {
            action: "overturn",
            note: STAFF_NOTE,
            corrections: { categories: { [cabangId]: { registrationUrl: NEW_REGISTRATION_URL } } },
          })
        ).status,
      ).toBe(200);

      // A second repost for the refusal.
      const refusedRepostId = await createStaffRepost(tx);
      const waiting = await fileWaitingMove(tx, refusedRepostId, "penolakan");
      actAs(staff, "platform_ops");
      expect(
        (await decideClaim(waiting.claimId, { action: "refuse", note: STAFF_NOTE })).status,
      ).toBe(200);

      const events: [string, string][] = [
        [CLAIM_STAFF_AUDIT_EVENTS.approved, competitionId],
        [CLAIM_STAFF_AUDIT_EVENTS.disputeKept, competitionId],
        [CLAIM_STAFF_AUDIT_EVENTS.overturned, competitionId],
        [CLAIM_STAFF_AUDIT_EVENTS.documentOpened, competitionId],
        [CLAIM_STAFF_AUDIT_EVENTS.refused, refusedRepostId],
      ];
      const forbidden = [
        INSTAGRAM_HANDLE,
        ORGANIZER_DOMAIN,
        fileKey,
        "repost-claims/",
        CONTACT_NAME,
        first.user.email,
        second.user.email,
        third.user.email,
        waiting.claimant.user.email,
        NEW_REGISTRATION_URL,
        STAFF_NOTE,
      ];
      for (const [eventType, repostId] of events) {
        const rows = await auditRowsOf(tx, eventType, repostId);
        expect(rows, eventType).toHaveLength(1);
        const metadataText = JSON.stringify(rows[0]?.metadata);
        for (const text of forbidden) expect(metadataText, eventType).not.toContain(text);
        for (const key of Object.keys(rows[0]?.metadata as Body)) {
          expect(allowedKeys.has(key), `${eventType} ${key}`).toBe(true);
        }
        if (eventType !== CLAIM_STAFF_AUDIT_EVENTS.documentOpened) {
          expect(rows[0]?.reason, eventType).toBe(STAFF_NOTE);
        }
      }
    });
  });
});

describeDb("one page of one list of the claim queue (real database)", () => {
  it("a matching email stands above older claims without one", async () => {
    await inRollback(async (tx) => {
      const olderWithout = await fileWaitingClaimSentOnDay(tx, "satu", "staff_check", 1);
      const oldWithout = await fileWaitingClaimSentOnDay(tx, "dua", "staff_check", 2);
      const newerMatch = await fileWaitingClaimSentOnDay(tx, "tiga", "organization_email", 3);
      const staff = await seedStaff(tx);

      const page = await listClaimQueueSection(staff.id, "pending", 1, tx, 100);

      const planted = [olderWithout, oldWithout, newerMatch];
      expect(idsAmong(page.claims, planted)).toEqual([newerMatch, olderWithout, oldWithout]);
    });
  });

  it("a match with a website the repost no longer has stands by age", async () => {
    await inRollback(async (tx) => {
      const olderWithout = await fileWaitingClaimSentOnDay(tx, "satu", "staff_check", 1);
      const competitionId = await createReaderRepost(tx);
      const stale = await fileWaitingMove(tx, competitionId, "dua", "organization_email");
      await setClaimSentOnDay(tx, stale.claimId, 2);
      const editor = await seedStaff(tx, "penyunting");
      actAs(editor, "platform_ops");
      const websiteEdit = await reply(
        await staffPatchRoute(
          jsonRequest("PATCH", { organizerWebsiteUrl: "https://situs.example/baru" }),
          paramsOf(competitionId),
        ),
      );
      expect(websiteEdit.status).toBe(200);
      const newerMatch = await fileWaitingClaimSentOnDay(tx, "tiga", "organization_email", 3);
      const staff = await seedStaff(tx);

      const page = await listClaimQueueSection(staff.id, "pending", 1, tx, 100);

      const planted = [olderWithout, stale.claimId, newerMatch];
      expect(idsAmong(page.claims, planted)).toEqual([newerMatch, olderWithout, stale.claimId]);
      const staleClaim = page.claims.find((claim) => claim.id === stale.claimId);
      expect(staleClaim?.staffCheck).toBe(
        "Hubungi penyelenggara hanya lewat kanal yang Anda temukan sendiri, bukan yang disebut di listing atau di dokumen klaim.",
      );
    });
  });

  it("says for each claim whether its email domain still matches the website", async () => {
    await inRollback(async (tx) => {
      const competitionId = await createReaderRepost(tx);
      const stale = await fileWaitingMove(tx, competitionId, "satu", "organization_email");
      const editor = await seedStaff(tx, "penyunting");
      actAs(editor, "platform_ops");
      const websiteEdit = await reply(
        await staffPatchRoute(
          jsonRequest("PATCH", { organizerWebsiteUrl: "https://situs.example/baru" }),
          paramsOf(competitionId),
        ),
      );
      expect(websiteEdit.status).toBe(200);
      const match = await fileWaitingClaimSentOnDay(tx, "dua", "organization_email", 1);
      const staff = await seedStaff(tx);

      const page = await listClaimQueueSection(staff.id, "pending", 1, tx, 100);

      const saidFor = (claimId: string): boolean | undefined =>
        page.claims.find((claim) => claim.id === claimId)?.emailDomainMatchesWebsite;
      expect(saidFor(match)).toBe(true);
      expect(saidFor(stale.claimId)).toBe(false);
    });
  });

  it("two matching claims stay oldest first", async () => {
    await inRollback(async (tx) => {
      const newerMatch = await fileWaitingClaimSentOnDay(tx, "satu", "organization_email", 2);
      const olderMatch = await fileWaitingClaimSentOnDay(tx, "dua", "organization_email", 1);
      const staff = await seedStaff(tx);

      const page = await listClaimQueueSection(staff.id, "pending", 1, tx, 100);

      expect(idsAmong(page.claims, [newerMatch, olderMatch])).toEqual([olderMatch, newerMatch]);
    });
  });

  it("a match beyond the first page comes to the first page", async () => {
    await inRollback(async (tx) => {
      await fileWaitingClaimSentOnDay(tx, "satu", "staff_check", 1);
      const newerMatch = await fileWaitingClaimSentOnDay(tx, "dua", "organization_email", 2);
      const staff = await seedStaff(tx);

      const firstPage = await listClaimQueueSection(staff.id, "pending", 1, tx, 1);

      expect(firstPage.claims.map((claim) => claim.id)).toEqual([newerMatch]);
    });
  });

  it("disputed claims keep their order", async () => {
    await inRollback(async (tx) => {
      const olderDispute = await buildMovedThenDisputed(tx);
      const claimedAgain = await buildMovedThenDisputed(tx);
      const third = await seedClaimant(tx, "ketiga");
      actAs(third.user);
      const newerDispute = await fileClaim(
        claimedAgain.competitionId,
        moveClaimBody("organization_email", third.workspaceId),
      );
      expect(newerDispute.body.outcome).toBe("disputed");
      await setClaimSentOnDay(tx, olderDispute.secondClaimId, 1);
      await setClaimSentOnDay(tx, newerDispute.body.claimId, 2);
      const staff = await seedStaff(tx);

      const page = await listClaimQueueSection(staff.id, "disputed", 1, tx, 100);

      const planted = [olderDispute.secondClaimId, newerDispute.body.claimId];
      expect(idsAmong(page.claims, planted)).toEqual(planted);
    });
  });

  it("holds one claim of that status on a page of 1, the next claim on page 2, and counts the whole list", async () => {
    await inRollback(async (tx) => {
      const waitingOne = await fileWaitingMove(
        tx,
        (await createManualRepost(tx)).competitionId,
        "satu",
      );
      const waitingTwo = await fileWaitingMove(
        tx,
        (await createManualRepost(tx)).competitionId,
        "dua",
      );
      const disputeOne = await buildMovedThenDisputed(tx);
      const disputeTwo = await buildMovedThenDisputed(tx);
      const staff = await seedStaff(tx);
      const whole = await listClaimQueue(staff.id, tx);
      const plantedIdsOf = {
        pending: [waitingOne.claimId, waitingTwo.claimId],
        disputed: [disputeOne.secondClaimId, disputeTwo.secondClaimId],
      };

      for (const section of ["pending", "disputed"] as const) {
        const ofStatus = whole.filter((claim) => claim.status === section);
        const first = await listClaimQueueSection(staff.id, section, 1, tx, 1);
        const second = await listClaimQueueSection(staff.id, section, 2, tx, 1);

        expect(ofStatus.map((claim) => claim.id)).toEqual(
          expect.arrayContaining(plantedIdsOf[section]),
        );
        expect({
          ids: [first, second].map((page) => page.claims.map((claim) => claim.id)),
          total: first.total,
        }).toEqual({
          ids: [[ofStatus[0]?.id], [ofStatus[1]?.id]],
          total: ofStatus.length,
        });
      }
    });
  });
});
