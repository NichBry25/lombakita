// @vitest-environment node
//
// What the de-identification of an account does to the reposts and the claims around it, against a
// real Postgres. Every test runs inside a transaction that is always rolled back, and the action is
// handed a shim whose `transaction` opens a savepoint on that same connection, as
// `account-deidentification-db.integration.test.ts` does (that file says why). Every repost is built
// through the staff routes or the manual routes, and every claim through the claim routes. A row is
// written directly only for the accounts, workspaces and memberships, for the organisation email of
// a claimant, for a hosted competition, and for the redirect row of a workspace address. Each such
// place says so.

import { randomUUID } from "node:crypto";
import { TransactionRollbackError, and, eq, sql } from "drizzle-orm";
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
  actorRole: "candidate" as string,
  storedObjects: new Map<string, { sizeBytes: number; contentType: string | null }>(),
  bucket: [] as string[],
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

// The bucket answers the storage stage of the action from memory, so a key that left it was deleted.
vi.mock("@/server/storage/r2.client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/storage/r2.client")>()),
  isR2Available: () => true,
  generatePresignedPutUrl: async (fileKey: string) => `https://r2.test/${fileKey}?signed=1`,
  generatePresignedGetUrl: async (fileKey: string) => `https://r2.test/get/${fileKey}?signed=1`,
  headObject: async (fileKey: string) => routeState.storedObjects.get(fileKey) ?? null,
  listObjects: async (prefix: string) =>
    routeState.bucket
      .filter((key) => key.startsWith(prefix))
      .map((key) => ({ key, lastModified: null })),
  deleteObject: async (key: string) => {
    const at = routeState.bucket.indexOf(key);
    if (at !== -1) routeState.bucket.splice(at, 1);
  },
  readObjectHead: async () =>
    new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a]),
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

import { enqueueCompetitionSearchSync } from "@/server/async/enqueue";
import { deidentifyAccount } from "@/server/accounts/account-deidentification-service";
import { POST as claimRoute } from "@/app/api/v1/reposts/[competitionId]/claims/route";
import { POST as requestTakedownRoute } from "@/app/api/v1/reposts/[competitionId]/takedown-requests/route";
import { POST as claimUploadRoute } from "@/app/api/v1/reposts/[competitionId]/claims/[claimId]/document-upload-url/route";
import { POST as claimAttachRoute } from "@/app/api/v1/reposts/[competitionId]/claims/[claimId]/documents/route";
import { POST as decideClaimRoute } from "@/app/api/platform-ops/reposts/claims/[claimId]/route";
import { POST as manualCreateRoute } from "@/app/api/v1/reposts/route";
import { POST as manualPublishRoute } from "@/app/api/v1/reposts/[competitionId]/publish/route";
import { POST as manualImageUploadRoute } from "@/app/api/v1/reposts/[competitionId]/image-upload-url/route";
import { POST as manualAttachImageRoute } from "@/app/api/v1/reposts/[competitionId]/images/route";
import { POST as staffCreateRoute } from "@/app/api/platform-ops/reposts/route";
import { POST as staffPublishRoute } from "@/app/api/platform-ops/reposts/[competitionId]/publish/route";
import { POST as staffImageUploadRoute } from "@/app/api/platform-ops/reposts/[competitionId]/image-upload-url/route";
import { POST as staffAttachImageRoute } from "@/app/api/platform-ops/reposts/[competitionId]/images/route";

const DAY_MS = 24 * 60 * 60 * 1000;
const ORGANIZER_DOMAIN = "himti.org";
const WORKSPACE_TAKEDOWN_REASON = "Pemilik institusi menghapus akunnya.";
const DELETION_REASON = "Permintaan penghapusan akun dari pemilik akun.";
const REQUESTER_EMAIL = "penyelenggara.nyata@contoh.test";
const REQUEST_REASON = "Kami penyelenggara asli dan tidak mengizinkan unggahan ulang ini.";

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
  routeState.bucket.length = 0;
});

const freshPart = (): string => randomUUID().slice(0, 8);

// ── Planted rows ─────────────────────────────────────────────────────────────────────────────

type SeededUser = { id: string; email: string; username: string };

// Planted directly: the account seeds. An elevated account is the one fact a workspace needs to
// post a repost as itself.
const seedUser = async (
  tx: Database,
  label: string,
  options: { role?: AppRole; isElevated?: boolean } = {},
): Promise<SeededUser> => {
  const suffix = freshPart();
  const email = `${label}_${suffix}@example.test`;
  const username = `${label}_${suffix}`;
  const now = new Date();
  const [row] = await tx
    .insert(schema.users)
    .values({
      name: `Nama ${label} ${suffix}`,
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
  return { id: row.id, email, username };
};

// Planted directly: the confirmed organisation email of a claimant, which no route in this step writes.
const seedOrganizationEmail = async (tx: Database, userId: string): Promise<void> => {
  await tx.insert(schema.hostOrganizationEmails).values({
    userId,
    email: `pengurus_${freshPart()}@${ORGANIZER_DOMAIN}`,
    domain: ORGANIZER_DOMAIN,
    confirmedAt: new Date(),
  });
};

// Planted directly: a workspace seed with its owners.
const seedWorkspaceOwnedBy = async (
  tx: Database,
  owners: readonly SeededUser[],
): Promise<{ id: string; slug: string; displayName: string }> => {
  const slug = `ruang-${freshPart()}`;
  const displayName = `Ruang ${slug}`;
  const [row] = await tx
    .insert(schema.institutions)
    .values({ displayName, slug, institutionType: "company" })
    .returning({ id: schema.institutions.id });
  if (!row) throw new Error("No workspace row");
  for (const owner of owners) {
    await tx.insert(schema.institutionMemberships).values({
      institutionId: row.id,
      userId: owner.id,
      membershipRole: "institution_owner",
    });
  }
  return { id: row.id, slug, displayName };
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

const redirectRowsNaming = (tx: Database, institutionSlug: string) =>
  tx
    .select()
    .from(schema.competitionAddressRedirects)
    .where(eq(schema.competitionAddressRedirects.oldInstitutionSlug, institutionSlug));

// ── Calls through the real handlers ──────────────────────────────────────────────────────────

type ReplyBody = {
  claimId: string;
  id: string;
  outcome: string;
  fileKey: string;
  repost: { id: string };
  claim: { outcome: string };
};

type Reply = { status: number; body: ReplyBody };

const reply = async (response: Response): Promise<Reply> => ({
  status: response.status,
  body: (await response.json()) as ReplyBody,
});

const jsonRequest = (method: string, body?: unknown) =>
  new Request("http://localhost/api/test", {
    method,
    headers: {
      "content-type": "application/json",
      ...(routeState.actorUserId === null ? {} : { "x-expected-user-id": routeState.actorUserId }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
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

const takeDownClaimBody = (method: string): Body => ({ method, claimAction: "take_down" });

const decideClaim = async (claimId: string, body: Body): Promise<Reply> =>
  reply(
    await decideClaimRoute(jsonRequest("POST", body), { params: Promise.resolve({ claimId }) }),
  );

// Files a claim as the signed-in claimant and has staff approve it, answering what the approval did.
// The session is left on the staff account.
const fileApprovedClaim = async (
  tx: Database,
  competitionId: string,
  body: Body,
): Promise<{ claimId: string; outcome: string }> => {
  const filed = await fileClaim(competitionId, body);
  actAs(await seedUser(tx, "penyetuju", { role: "platform_ops" }), "platform_ops");
  const approved = await decideClaim(filed.body.claimId, { action: "approve", note: null });
  return { claimId: filed.body.claimId, outcome: approved.body.claim.outcome };
};

const moveClaimBody = (method: string, targetInstitutionId: string): Body => ({
  method,
  claimAction: "move",
  targetInstitutionId,
});

const requestWholeListingTakedown = async (competitionId: string): Promise<Reply> =>
  reply(
    await requestTakedownRoute(
      jsonRequest("POST", {
        requesterEmail: REQUESTER_EMAIL,
        reason: REQUEST_REASON,
        scope: "whole_listing",
      }),
      paramsOf(competitionId),
    ),
  );

const takedownRequestRowOf = async (tx: Database, requestId: string) => {
  const [row] = await tx
    .select()
    .from(schema.repostTakedownRequests)
    .where(eq(schema.repostTakedownRequests.id, requestId));
  if (!row) throw new Error("No takedown request row");
  return row;
};

const deletionCountersOf = async (tx: Database, ownerId: string) => {
  const [audit] = await tx
    .select()
    .from(schema.platformOpsAuditLogs)
    .where(
      and(
        eq(schema.platformOpsAuditLogs.targetUserId, ownerId),
        sql`${schema.platformOpsAuditLogs.metadata} ? 'rowsScrubbed'`,
      ),
    );
  return audit?.metadata as {
    rowsDeleted: Record<string, number>;
    rowsScrubbed: Record<string, number>;
  };
};

// The claimant's session is staged by the caller. The object is stored in the bucket, as the upload
// would have left it.
const attachOneDocument = async (competitionId: string, claimId: string): Promise<string> => {
  const grant = await reply(
    await claimUploadRoute(
      jsonRequest("POST", { mimeType: "application/pdf", sizeBytes: 2000 }),
      claimParamsOf(competitionId, claimId),
    ),
  );
  expect(grant.status).toBe(201);
  routeState.storedObjects.set(grant.body.fileKey, {
    sizeBytes: 2000,
    contentType: "application/pdf",
  });
  routeState.bucket.push(grant.body.fileKey);
  const attached = await reply(
    await claimAttachRoute(
      jsonRequest("POST", { fileKey: grant.body.fileKey }),
      claimParamsOf(competitionId, claimId),
    ),
  );
  expect(attached.status).toBe(201);
  return grant.body.fileKey;
};

// ── A complete repost, written through the create, save and image routes ─────────────────────

const futureDate = (days: number): string =>
  new Date(Date.now() + days * DAY_MS).toISOString().slice(0, 10);

const lombaFields = (overrides: Body = {}): Body => ({
  title: "Lomba Uji Penghapusan Akun",
  organizerDisplayName: "Himpunan Uji",
  organizerWebsiteUrl: `https://${ORGANIZER_DOMAIN}`,
  sourcePlatform: "instagram",
  sourceAccount: "@himpunanuji",
  originalPostUrl: `https://instagram.com/p/${freshPart()}`,
  contacts: [{ name: "Panitia Uji", phone: "081234567890", roleLabel: "Ketua" }],
  stages: [],
  categories: [
    {
      title: "Cabang Olimpiade",
      registrationEnd: { date: futureDate(10), time: null },
      audience: ["sma_smk"],
      mode: "individual",
      feeState: "free",
      topics: ["olympiad"],
      registrationUrl: `https://lomba.example/daftar/${freshPart()}`,
      location: "online",
    },
  ],
  ...overrides,
});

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
  expect(created.status, JSON.stringify(created.body)).toBe(201);
  const competitionId = created.body.repost.id;
  await attachOneImage(lane, competitionId);
  const published = await reply(await lane.publish(jsonRequest("POST"), paramsOf(competitionId)));
  expect(published.status).toBe(200);
  return competitionId;
};

// A published staff repost in the house workspace.
const createStaffRepost = async (tx: Database): Promise<string> => {
  const staff = await seedUser(tx, "penulis", { role: "platform_ops" });
  actAs(staff, "platform_ops");
  return createPublished(staffLane);
};

// A repost an elevated owner posted as their own workspace, published. The session stays on the owner.
const createWorkspaceRepost = async (
  owner: SeededUser,
  workspace: { id: string; displayName: string },
): Promise<string> => {
  actAs(owner);
  const fields = lombaFields({
    postAsInstitutionId: workspace.id,
    organizerDisplayName: workspace.displayName,
  });
  return createPublished(manualLane, fields);
};

// Planted directly: a hosted competition, which no route in this step writes.
const seedHostedCompetition = async (
  tx: Database,
  institutionId: string,
  createdByUserId: string,
): Promise<string> => {
  const [row] = await tx
    .insert(schema.competitions)
    .values({
      institutionId,
      createdByUserId,
      slug: `hosted-${freshPart()}`,
      title: "Lomba Hosted Uji",
      status: "published",
      publishedAt: new Date(),
    })
    .returning({ id: schema.competitions.id });
  if (!row) throw new Error("No hosted row");
  return row.id;
};

const deleteAccount = (tx: Database, operator: SeededUser, target: SeededUser) =>
  deidentifyAccount(
    operator.id,
    target.id,
    { confirmUsername: target.username, reason: DELETION_REASON },
    {
      transaction: (fn: (nested: Tx) => Promise<unknown>) => (tx as unknown as Tx).transaction(fn),
      select: tx.select.bind(tx),
    } as unknown as Parameters<typeof deidentifyAccount>[3],
  );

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

const describeDb = describe.skipIf(skipWithoutDatabase);

describeDb("the de-identification of a claimant (real database)", () => {
  it("empties the documents of its claims, refuses its open claims and deletes its objects", async () => {
    await inRollback(async (tx) => {
      const operator = await seedUser(tx, "operator", { role: "platform_ops" });
      const claimant = await seedUser(tx, "penuntut");
      const firstClaimant = await seedUser(tx, "pertama");
      await seedOrganizationEmail(tx, firstClaimant.id);
      const pendingRepostId = await createStaffRepost(tx);
      const takenDownRepostId = await createStaffRepost(tx);
      actAs(firstClaimant);
      const takeDownBody = takeDownClaimBody("organization_email");
      const tookDown = await fileApprovedClaim(tx, takenDownRepostId, takeDownBody);
      expect(tookDown.outcome).toBe("taken_down");
      actAs(claimant);
      const pending = await fileClaim(pendingRepostId, takeDownClaimBody("staff_check"));
      expect(pending.body.outcome).toBe("pending");
      const disputed = await fileClaim(takenDownRepostId, takeDownClaimBody("staff_check"));
      expect(disputed.body.outcome).toBe("disputed");
      const pendingKey = await attachOneDocument(pendingRepostId, pending.body.claimId);
      const disputedKey = await attachOneDocument(takenDownRepostId, disputed.body.claimId);
      expect(routeState.bucket).toEqual([pendingKey, disputedKey]);

      await deleteAccount(tx, operator, claimant);

      for (const claimId of [pending.body.claimId, disputed.body.claimId]) {
        const claim = await claimRowOf(tx, claimId);
        expect(claim.documentR2Keys).toEqual([]);
        expect(claim.status).toBe("refused");
        expect(claim.decidedByUserId).toBe(operator.id);
        expect(claim.decidedAt).not.toBeNull();
      }
      expect(routeState.bucket).toEqual([]);
      const approved = await claimRowOf(tx, tookDown.claimId);
      expect(approved.status).toBe("approved");
    });
  });
});

describeDb("the de-identification of a sole owner (real database)", () => {
  it("takes down the reposts of its workspace, frees their links, deletes their contacts and leaves a hosted competition", async () => {
    await inRollback(async (tx) => {
      const operator = await seedUser(tx, "operator", { role: "platform_ops" });
      const owner = await seedUser(tx, "pemilik", { isElevated: true });
      const workspace = await seedWorkspaceOwnedBy(tx, [owner]);
      const repostId = await createWorkspaceRepost(owner, workspace);
      const hostedId = await seedHostedCompetition(tx, workspace.id, owner.id);
      expect(await contactCountOf(tx, repostId)).toBe(1);

      await deleteAccount(tx, operator, owner);

      const taken = await rowOf(tx, repostId);
      expect(taken.takenDownAt).not.toBeNull();
      expect(taken.takenDownKind).toBe("staff");
      expect(taken.takenDownReason).toBe(WORKSPACE_TAKEDOWN_REASON);
      expect(taken.takenDownByUserId).toBe(operator.id);
      expect(taken.linksReleasedAt).not.toBeNull();
      expect(taken.linksReleasedByUserId).toBe(operator.id);
      expect(await contactCountOf(tx, repostId)).toBe(0);
      expect((await rowOf(tx, hostedId)).takenDownAt).toBeNull();
      expect(enqueueCompetitionSearchSync).toHaveBeenCalledWith(
        expect.objectContaining({ competitionId: repostId }),
      );
      const [audit] = await tx
        .select()
        .from(schema.platformOpsAuditLogs)
        .where(
          and(
            eq(schema.platformOpsAuditLogs.targetUserId, owner.id),
            sql`${schema.platformOpsAuditLogs.metadata} ? 'rowsScrubbed'`,
          ),
        );
      const counters = audit?.metadata as {
        rowsDeleted: Record<string, number>;
        rowsScrubbed: Record<string, number>;
      };
      expect(counters.rowsScrubbed.competitions_reposts_taken_down).toBe(1);
      expect(counters.rowsDeleted.competition_contacts).toBe(1);
    });
  });

  it("keeps the guidebook file of a repost it takes down", async () => {
    await inRollback(async (tx) => {
      const operator = await seedUser(tx, "operator", { role: "platform_ops" });
      const owner = await seedUser(tx, "pemilik", { isElevated: true });
      const workspace = await seedWorkspaceOwnedBy(tx, [owner]);
      const repostId = await createWorkspaceRepost(owner, workspace);
      const fileId = await plantNamedGuidebookFile(tx, repostId);

      await deleteAccount(tx, operator, owner);

      expect((await rowOf(tx, repostId)).takenDownAt).not.toBeNull();
      expect(await guidebookHoldingsOf(tx, repostId)).toEqual({
        fileIds: [fileId],
        namedIds: [fileId],
      });
    });
  });

  it("closes the open takedown request and refuses the open claim of another account on a repost it takes down", async () => {
    await inRollback(async (tx) => {
      const operator = await seedUser(tx, "operator", { role: "platform_ops" });
      const owner = await seedUser(tx, "pemilik", { isElevated: true });
      const claimant = await seedUser(tx, "penuntut");
      const workspace = await seedWorkspaceOwnedBy(tx, [owner]);
      await seedOrganizationEmail(tx, owner.id);
      const repostId = await createStaffRepost(tx);
      actAs(owner);
      const moveBody = moveClaimBody("organization_email", workspace.id);
      const moved = await fileApprovedClaim(tx, repostId, moveBody);
      expect(moved.outcome).toBe("moved");
      actAs(owner);
      const requested = await requestWholeListingTakedown(repostId);
      expect(requested.status).toBe(201);
      actAs(claimant);
      const claim = await fileClaim(repostId, takeDownClaimBody("staff_check"));
      expect(claim.body.outcome).toBe("disputed");

      await deleteAccount(tx, operator, owner);

      const closedRequest = await takedownRequestRowOf(tx, requested.body.id);
      expect(closedRequest.status).toBe("done");
      expect(closedRequest.decidedByUserId).toBe(operator.id);
      expect(closedRequest.decidedAt).not.toBeNull();
      const refusedClaim = await claimRowOf(tx, claim.body.claimId);
      expect(refusedClaim.status).toBe("refused");
      expect(refusedClaim.decidedByUserId).toBe(operator.id);
      const counters = await deletionCountersOf(tx, owner.id);
      expect(counters.rowsScrubbed.repost_takedown_requests).toBe(1);
      expect(counters.rowsScrubbed.repost_claims_refused_on_taken_down_reposts).toBe(1);
    });
  });

  it("leaves no redirect row naming the slug the workspace had before its rename", async () => {
    await inRollback(async (tx) => {
      const operator = await seedUser(tx, "operator", { role: "platform_ops" });
      const owner = await seedUser(tx, "pemilik", { isElevated: true });
      const workspace = await seedWorkspaceOwnedBy(tx, [owner]);
      const movedRepostId = await createStaffRepost(tx);
      // Planted directly: no route in this step leaves a redirect from a workspace address.
      await tx.insert(schema.competitionAddressRedirects).values({
        oldInstitutionSlug: workspace.slug,
        oldCompetitionSlug: "alamat-lama",
        competitionId: movedRepostId,
      });
      expect(await redirectRowsNaming(tx, workspace.slug)).toHaveLength(1);

      await deleteAccount(tx, operator, owner);

      expect(await redirectRowsNaming(tx, workspace.slug)).toHaveLength(0);
    });
  });

  it("leaves the reposts, contacts and redirects of a workspace it did not own alone", async () => {
    await inRollback(async (tx) => {
      const operator = await seedUser(tx, "operator", { role: "platform_ops" });
      const leaving = await seedUser(tx, "pergi", { isElevated: true });
      const staying = await seedUser(tx, "tinggal", { isElevated: true });
      const sharedWorkspace = await seedWorkspaceOwnedBy(tx, [leaving, staying]);
      const sharedRepostId = await createWorkspaceRepost(staying, sharedWorkspace);
      const houseRepostId = await createStaffRepost(tx);
      // Planted directly: see the redirect test above.
      await tx.insert(schema.competitionAddressRedirects).values({
        oldInstitutionSlug: sharedWorkspace.slug,
        oldCompetitionSlug: "alamat-lama",
        competitionId: houseRepostId,
      });

      await deleteAccount(tx, operator, leaving);

      for (const competitionId of [sharedRepostId, houseRepostId]) {
        const untouched = await rowOf(tx, competitionId);
        expect(untouched.takenDownAt).toBeNull();
        expect(untouched.linksReleasedAt).toBeNull();
        expect(await contactCountOf(tx, competitionId)).toBe(1);
      }
      expect(await redirectRowsNaming(tx, sharedWorkspace.slug)).toHaveLength(1);
      const counters = await deletionCountersOf(tx, leaving.id);
      expect(counters.rowsScrubbed.repost_takedown_requests).toBe(0);
      expect(counters.rowsScrubbed.repost_claims_refused_on_taken_down_reposts).toBe(0);
    });
  });
});
