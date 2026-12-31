// @vitest-environment node

// The claim of a repost through the real route handlers, against real rows. The session and the
// connection are staged per request (this process has neither a cookie nor a pooled client), and the
// role gate is the real assertSessionRole. Every test runs in a transaction that is rolled back.
// Every repost is built through the staff routes or the manual routes, and every claim through the
// claim routes. A row is written directly only for the accounts, workspaces and memberships, for the
// organisation email of a claimant, for a removed host trust, for the removal of a membership and of
// a user row, for a hosted competition, for the origin of a reader repost, and for the two address
// holds of the slug test. Each such place says so.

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
import { asSentByRepostForm } from "@/server/testing/repost-cabang-seed";

const routeState = vi.hoisted(() => ({
  transaction: null as Database | null,
  actorUserId: null as string | null,
  actorRole: "candidate" as string,
  // Undefined sends the acting user's id in X-Expected-User-Id, as the form does. A string sends
  // that id instead, and null sends no header.
  expectedUserIdOverride: undefined as string | null | undefined,
  storedObjects: new Map<string, { sizeBytes: number; contentType: string | null }>(),
  signedSizes: new Map<string, number | undefined>(),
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
  generatePresignedPutUrl: async (
    fileKey: string,
    _contentType: string,
    _expirySeconds: number,
    declaredByteLength?: number,
  ) => {
    routeState.signedSizes.set(fileKey, declaredByteLength);
    return `https://r2.test/${fileKey}?signed=1`;
  },
  generatePresignedGetUrl: async (fileKey: string) => `https://r2.test/get/${fileKey}?signed=1`,
  headObject: async (fileKey: string) => routeState.storedObjects.get(fileKey) ?? null,
  deleteObject: async () => undefined,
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
import { POST as claimRoute } from "@/app/api/v1/reposts/[competitionId]/claims/route";
import { POST as claimUploadRoute } from "@/app/api/v1/reposts/[competitionId]/claims/[claimId]/document-upload-url/route";
import { POST as claimAttachRoute } from "@/app/api/v1/reposts/[competitionId]/claims/[claimId]/documents/route";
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
import { POST as staffRestoreRoute } from "@/app/api/platform-ops/reposts/[competitionId]/restore/route";
import { POST as staffPublishRoute } from "@/app/api/platform-ops/reposts/[competitionId]/publish/route";
import { POST as staffTakedownRoute } from "@/app/api/platform-ops/reposts/[competitionId]/takedown/route";
import { POST as staffImageUploadRoute } from "@/app/api/platform-ops/reposts/[competitionId]/image-upload-url/route";
import { POST as staffAttachImageRoute } from "@/app/api/platform-ops/reposts/[competitionId]/images/route";
import { createCompetitionDraft } from "@/server/competitions/competition-service";
import { listPublicCompetitions } from "@/server/competitions/competition-public-service";
import { approveClaimInTransaction } from "@/server/reposts/repost-claim-approval";
import { findRedirectTarget } from "@/server/reposts/repost-public-read";

const DAY_MS = 24 * 60 * 60 * 1000;
const BASE_TITLE = "Lomba Uji Klaim";
const ORGANIZER_DOMAIN = "himti.org";
const ORGANIZER_SITE = `https://${ORGANIZER_DOMAIN}`;
const TAKEDOWN_REASON = "Diturunkan atas permintaan penyelenggara.";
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
  routeState.storedObjects.clear();
  routeState.signedSizes.clear();
});

const freshPart = (): string => randomUUID().slice(0, 8);

// ── Planted rows ─────────────────────────────────────────────────────────────────────────────

type SeededUser = { id: string; email: string };

// Planted directly: the account seeds. An elevated account is the one fact isPublishTrustSatisfied
// reads for a workspace the account runs.
const seedUser = async (
  tx: Database,
  label: string,
  options: { role?: AppRole; isElevated?: boolean } = {},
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
      ...(options.isElevated
        ? { recruiterVerifiedAt: now, recruiterVerificationTier: "elevated" as const }
        : {}),
    })
    .returning({ id: schema.users.id });
  if (!row) throw new Error("No user row");
  return { id: row.id, email };
};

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

// A claimant who runs a workspace of their own and holds an organisation email on the given domain.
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

const claimRowsOf = (tx: Database, competitionId: string) =>
  tx.select().from(schema.repostClaims).where(eq(schema.repostClaims.competitionId, competitionId));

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

const claimAuditRowsOf = (tx: Database, competitionId: string) =>
  tx
    .select()
    .from(schema.institutionAuditLogs)
    .where(
      and(
        eq(schema.institutionAuditLogs.action, "repost.claimed"),
        sql`${schema.institutionAuditLogs.metadata}->>'competitionId' = ${competitionId}`,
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
  error: { code: string; message: string; details: { fields: string[] } };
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

const requestDocumentUrl = async (
  competitionId: string,
  claimId: string,
  body: Body,
): Promise<Reply> =>
  reply(await claimUploadRoute(jsonRequest("POST", body), claimParamsOf(competitionId, claimId)));

const attachDocument = async (
  competitionId: string,
  claimId: string,
  fileKey: unknown,
): Promise<Reply> =>
  reply(
    await claimAttachRoute(jsonRequest("POST", { fileKey }), claimParamsOf(competitionId, claimId)),
  );

// The staff decision runs under the lock of the competition row, as the staff service will run it.
const approveUnderLock = (tx: Database, claimId: string, staffId: string) =>
  tx.transaction(async (inner) => {
    const claim = await claimRowOf(tx, claimId);
    await inner
      .select({ id: schema.competitions.id })
      .from(schema.competitions)
      .where(eq(schema.competitions.id, claim.competitionId))
      .for("update");
    return approveClaimInTransaction(inner, claimId, staffId, new Date());
  });

// ── A complete repost, written through the create, save and image routes ─────────────────────

const futureDate = (days: number): string =>
  new Date(Date.now() + days * DAY_MS).toISOString().slice(0, 10);

const lombaFields = (overrides: Body = {}): Body => ({
  title: BASE_TITLE,
  organizerDisplayName: "Himpunan Uji",
  organizerWebsiteUrl: ORGANIZER_SITE,
  organizerWebsiteTyped: true,
  sourcePlatform: "instagram",
  sourceAccount: "@himpunanuji",
  originalPostUrl: `https://instagram.com/p/${freshPart()}`,
  contacts: [{ name: "Panitia Uji", phone: "081234567890", roleLabel: "Ketua" }],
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

const createDraft = async (lane: Lane, fields: Body): Promise<string> => {
  const created = await reply(await lane.create(jsonRequest("POST", fields)));
  expect(created.status).toBe(201);
  return created.body.repost.id;
};

// The poster or staff session is staged by the caller.
const createPublished = async (lane: Lane, fields: Body = lombaFields()): Promise<string> => {
  const competitionId = await createDraft(lane, fields);
  await attachOneImage(lane, competitionId);
  const published = await reply(await lane.publish(jsonRequest("POST"), paramsOf(competitionId)));
  expect(published.status).toBe(200);
  return competitionId;
};

type StaffRepost = { competitionId: string; staff: SeededUser };

// A published staff repost. The session is left on the staff member who posted it.
const createStaffRepost = async (
  tx: Database,
  fields: Body = lombaFields(),
): Promise<StaffRepost> => {
  const staff = await seedUser(tx, "staf", { role: "platform_ops" });
  actAs(staff, "platform_ops");
  const competitionId = await createPublished(staffLane, fields);
  return { competitionId, staff };
};

// Planted directly: the origin the Instagram worker writes on its draft. Posting empties the worker's
// notes, so a published repost of the reader holds the origin alone.
const markAsReaderRepost = async (tx: Database, competitionId: string): Promise<void> => {
  await tx
    .update(schema.competitions)
    .set({ repostOrigin: "instagram_worker" })
    .where(eq(schema.competitions.id, competitionId));
};

const expectNoAtSignInProofs = async (tx: Database, competitionId: string): Promise<void> => {
  const claims = await claimRowsOf(tx, competitionId);
  for (const claim of claims) expect(claim.proofValue ?? "").not.toContain("@");
};

const describeDb = describe.skipIf(skipWithoutDatabase);

// ── What may be claimed ──────────────────────────────────────────────────────────────────────

describeDb("what a claim may be filed on (real database)", () => {
  it("claim on a hosted competition is refused before any write", async () => {
    await inRollback(async (tx) => {
      const claimant = await seedClaimant(tx, "penyelenggara");
      // Planted directly: a hosted competition has no route in this step.
      const [hosted] = await tx
        .insert(schema.competitions)
        .values({
          institutionId: claimant.workspaceId,
          createdByUserId: claimant.user.id,
          slug: `hosted-${freshPart()}`,
          title: "Lomba Hosted Uji",
          status: "published",
          publishedAt: new Date(),
        })
        .returning({ id: schema.competitions.id });
      if (!hosted) throw new Error("No hosted row");
      actAs(claimant.user);

      const refused = await fileClaim(hosted.id, takeDownClaimBody("staff_check"));

      expect(refused.status).toBe(404);
      expect(refused.body.error.code).toBe("repost_not_hosted");
      expect(await claimRowsOf(tx, hosted.id)).toHaveLength(0);
    });
  });

  it("claim on a draft, a deleted repost and a staff takedown is refused", async () => {
    await inRollback(async (tx) => {
      const claimant = await seedClaimant(tx, "penyelenggara");
      const { competitionId: takenDownId, staff } = await createStaffRepost(tx);
      const draftId = await createDraft(staffLane, lombaFields());
      const deletedId = await createDraft(staffLane, lombaFields());
      const deleted = await reply(
        await staffDeleteRoute(jsonRequest("DELETE"), paramsOf(deletedId)),
      );
      expect(deleted.status).toBe(200);
      const takenDown = await reply(
        await staffTakedownRoute(
          jsonRequest("POST", { reason: "Diturunkan staf." }),
          paramsOf(takenDownId),
        ),
      );
      expect(takenDown.status).toBe(200);
      actAs(claimant.user);

      for (const competitionId of [draftId, deletedId, takenDownId]) {
        const refused = await fileClaim(competitionId, takeDownClaimBody("staff_check"));
        expect(refused.status).toBe(404);
        expect(refused.body.error.code).toBe("repost_not_found");
        expect(await claimRowsOf(tx, competitionId)).toHaveLength(0);
      }
      expect(staff.id).not.toBe(claimant.user.id);
    });
  });

  it("claim on a workspace post is refused", async () => {
    await inRollback(async (tx) => {
      const owner = await seedUser(tx, "pemilik", { isElevated: true });
      const workspaceId = await seedWorkspace(tx, WORKSPACE_NAME);
      await seedMembership(tx, workspaceId, owner.id, "institution_owner");
      actAs(owner);
      const competitionId = await createPublished(
        manualLane,
        lombaFields({ postAsInstitutionId: workspaceId, organizerDisplayName: WORKSPACE_NAME }),
      );
      const claimant = await seedClaimant(tx, "penyelenggara");
      actAs(claimant.user);

      const refused = await fileClaim(competitionId, takeDownClaimBody("staff_check"));

      expect(refused.status).toBe(409);
      expect(refused.body.error.code).toBe("repost_not_claimable");
      expect(await claimRowsOf(tx, competitionId)).toHaveLength(0);
    });
  });

  it("trust-removed claimant is refused", async () => {
    await inRollback(async (tx) => {
      const { competitionId } = await createStaffRepost(tx);
      const claimant = await seedClaimant(tx, "penyelenggara");
      // Planted directly: staff remove host trust through a screen this step does not touch.
      await tx
        .update(schema.users)
        .set({ hostTrustRemovedAt: new Date() })
        .where(eq(schema.users.id, claimant.user.id));
      actAs(claimant.user);

      const refused = await fileClaim(
        competitionId,
        moveClaimBody("staff_check", claimant.workspaceId),
      );

      expect(refused.status).toBe(403);
      expect(refused.body.error.code).toBe("host_trust_removed");
      expect(await claimRowsOf(tx, competitionId)).toHaveLength(0);
    });
  });

  it("second open claim of the same claimant is refused", async () => {
    await inRollback(async (tx) => {
      const { competitionId } = await createStaffRepost(tx);
      const claimant = await seedClaimant(tx, "penyelenggara");
      actAs(claimant.user);
      const first = await fileClaim(
        competitionId,
        moveClaimBody("staff_check", claimant.workspaceId),
      );
      expect(first.status).toBe(201);

      const second = await fileClaim(competitionId, takeDownClaimBody("staff_check"));

      expect(second.status).toBe(409);
      expect(second.body.error.code).toBe("repost_claim_open_exists");
      expect(await claimRowsOf(tx, competitionId)).toHaveLength(1);
    });
  });

  it("move into a workspace the claimant does not run is refused", async () => {
    await inRollback(async (tx) => {
      const { competitionId } = await createStaffRepost(tx);
      const claimant = await seedClaimant(tx, "penyelenggara");
      const foreignWorkspaceId = await seedWorkspace(tx, "Ruang Orang Lain");
      const house = await houseWorkspaceOf(tx);
      actAs(claimant.user);

      for (const targetId of [foreignWorkspaceId, house.id]) {
        const refused = await fileClaim(competitionId, moveClaimBody("staff_check", targetId));
        expect(refused.status).toBe(409);
        expect(refused.body.error.code).toBe("repost_claim_target_invalid");
      }
      expect(await claimRowsOf(tx, competitionId)).toHaveLength(0);
    });
  });
});

// ── The proof of a claim ─────────────────────────────────────────────────────────────────────

describeDb("the proof of a claim (real database)", () => {
  it("exact domain passes at once and moves", async () => {
    await inRollback(async (tx) => {
      const { competitionId } = await createStaffRepost(tx);
      const before = await rowOf(tx, competitionId);
      const house = await houseWorkspaceOf(tx);
      const claimant = await seedClaimant(tx, "penyelenggara");
      actAs(claimant.user);

      const filed = await fileClaim(
        competitionId,
        moveClaimBody("organization_email", claimant.workspaceId),
      );

      expect(filed.status).toBe(201);
      expect(filed.body.outcome).toBe("moved");
      const after = await rowOf(tx, competitionId);
      expect(after.institutionId).toBe(claimant.workspaceId);
      expect(after.claimedAt).not.toBeNull();
      expect(after.claimedByUserId).toBe(claimant.user.id);
      expect(after.channel).toBe("staff_repost");
      expect(after.createdByUserId).toBe(before.createdByUserId);
      const redirect = await findRedirectTarget(house.slug, before.slug, tx);
      expect(redirect).toEqual({
        institutionSlug: await workspaceSlugOf(tx, claimant.workspaceId),
        competitionSlug: after.slug,
      });
      expect(await claimAuditRowsOf(tx, competitionId)).toHaveLength(1);
      expect(enqueueCompetitionSearchSync).toHaveBeenCalledWith({
        competitionId,
        action: "upsert",
      });
      const claim = await claimRowOf(tx, filed.body.claimId);
      expect(claim.status).toBe("approved");
      expect(claim.proofValue).toBe(ORGANIZER_DOMAIN);
      expect(claim.decidedByUserId).toBeNull();
      await expectNoAtSignInProofs(tx, competitionId);
    });
  });

  it("university email against a subdomain site goes pending", async () => {
    await inRollback(async (tx) => {
      const { competitionId } = await createStaffRepost(
        tx,
        lombaFields({ organizerWebsiteUrl: "https://himti.cs.ui.ac.id" }),
      );
      const before = await rowOf(tx, competitionId);
      const claimant = await seedClaimant(tx, "mahasiswa", "ui.ac.id");
      actAs(claimant.user);

      const filed = await fileClaim(
        competitionId,
        moveClaimBody("organization_email", claimant.workspaceId),
      );

      expect(filed.status).toBe(201);
      expect(filed.body.outcome).toBe("pending");
      const claim = await claimRowOf(tx, filed.body.claimId);
      expect(claim.status).toBe("pending");
      expect(claim.proofValue).toBe("ui.ac.id");
      const after = await rowOf(tx, competitionId);
      expect(after.institutionId).toBe(before.institutionId);
      expect(after.claimedAt).toBeNull();
      await expectNoAtSignInProofs(tx, competitionId);
    });
  });

  it("claim on a manual repost goes pending", async () => {
    await inRollback(async (tx) => {
      const poster = await seedUser(tx, "pengunggah");
      actAs(poster);
      const competitionId = await createPublished(manualLane);
      const before = await rowOf(tx, competitionId);
      const claimant = await seedClaimant(tx, "penyelenggara");
      actAs(claimant.user);

      const filed = await fileClaim(
        competitionId,
        moveClaimBody("organization_email", claimant.workspaceId),
      );

      expect(filed.status).toBe(201);
      expect(filed.body.outcome).toBe("pending");
      expect((await claimRowOf(tx, filed.body.claimId)).proofValue).toBe(ORGANIZER_DOMAIN);
      expect((await rowOf(tx, competitionId)).institutionId).toBe(before.institutionId);
      await expectNoAtSignInProofs(tx, competitionId);
    });
  });

  it("a matching email on a reader repost waits for staff and moves nothing", async () => {
    await inRollback(async (tx) => {
      const { competitionId: moveId } = await createStaffRepost(tx);
      const { competitionId: takeDownId } = await createStaffRepost(tx);
      await markAsReaderRepost(tx, moveId);
      await markAsReaderRepost(tx, takeDownId);
      const before = await rowOf(tx, moveId);
      const claimant = await seedClaimant(tx, "penyelenggara");
      actAs(claimant.user);

      const move = await fileClaim(
        moveId,
        moveClaimBody("organization_email", claimant.workspaceId),
      );
      const takeDown = await fileClaim(takeDownId, takeDownClaimBody("organization_email"));

      for (const filed of [move, takeDown]) {
        expect(filed.status).toBe(201);
        expect(filed.body.outcome).toBe("pending");
        const claim = await claimRowOf(tx, filed.body.claimId);
        expect(claim.status).toBe("pending");
        expect(claim.proofValue).toBe(ORGANIZER_DOMAIN);
      }
      for (const competitionId of [moveId, takeDownId]) {
        const after = await rowOf(tx, competitionId);
        expect(after.institutionId).toBe(before.institutionId);
        expect(after.claimedByUserId).toBeNull();
        expect(after.claimedAt).toBeNull();
      }
      const stillPublished = await rowOf(tx, takeDownId);
      expect(stillPublished.status).toBe("published");
      expect(stillPublished.takenDownAt).toBeNull();
    });
  });

  it("claim by the poster goes pending", async () => {
    await inRollback(async (tx) => {
      const { competitionId, staff } = await createStaffRepost(tx);
      const before = await rowOf(tx, competitionId);
      await seedOrganizationEmail(tx, staff.id, ORGANIZER_DOMAIN);
      const workspaceId = await seedWorkspace(tx, WORKSPACE_NAME);
      await seedMembership(tx, workspaceId, staff.id, "institution_owner");
      actAs(staff, "platform_ops");

      const filed = await fileClaim(
        competitionId,
        moveClaimBody("organization_email", workspaceId),
      );

      expect(filed.status).toBe(201);
      expect(filed.body.outcome).toBe("pending");
      expect((await rowOf(tx, competitionId)).institutionId).toBe(before.institutionId);
    });
  });

  it("organisation email that does not match the site is refused and stores nothing", async () => {
    await inRollback(async (tx) => {
      const { competitionId } = await createStaffRepost(tx);
      const claimant = await seedClaimant(tx, "penyelenggara", "organisasi-lain.org");
      actAs(claimant.user);

      const refused = await fileClaim(
        competitionId,
        moveClaimBody("organization_email", claimant.workspaceId),
      );

      expect(refused.status).toBe(422);
      expect(refused.body.error.code).toBe("repost_claim_email_mismatch");
      expect(await claimRowsOf(tx, competitionId)).toHaveLength(0);
    });
  });

  it("method that is not offered is refused", async () => {
    await inRollback(async (tx) => {
      const { competitionId } = await createStaffRepost(
        tx,
        lombaFields({ sourcePlatform: "tiktok", sourceAccount: "himpunanuji" }),
      );
      const claimant = await seedClaimant(tx, "penyelenggara", null);
      actAs(claimant.user);

      const noInstagram = await fileClaim(
        competitionId,
        moveClaimBody("instagram_bio", claimant.workspaceId),
      );
      const noEmail = await fileClaim(
        competitionId,
        moveClaimBody("organization_email", claimant.workspaceId),
      );

      for (const refused of [noInstagram, noEmail]) {
        expect(refused.status).toBe(400);
        expect(refused.body.error.code).toBe("repost_claim_method_unavailable");
      }
      expect(await claimRowsOf(tx, competitionId)).toHaveLength(0);
    });
  });

  it("proof never holds an email address", async () => {
    await inRollback(async (tx) => {
      const { competitionId: instagramId } = await createStaffRepost(tx);
      const { competitionId: emailId } = await createStaffRepost(tx);
      const { competitionId: staffCheckId } = await createStaffRepost(tx);
      const claimant = await seedClaimant(tx, "penyelenggara");
      actAs(claimant.user);

      const byInstagram = await fileClaim(instagramId, takeDownClaimBody("instagram_bio"));
      const byEmail = await fileClaim(emailId, takeDownClaimBody("organization_email"));
      const byStaffCheck = await fileClaim(staffCheckId, takeDownClaimBody("staff_check"));

      expect((await claimRowOf(tx, byInstagram.body.claimId)).proofValue).toBe("himpunanuji");
      expect((await claimRowOf(tx, byEmail.body.claimId)).proofValue).toBe(ORGANIZER_DOMAIN);
      expect((await claimRowOf(tx, byStaffCheck.body.claimId)).proofValue).toBeNull();
      for (const competitionId of [instagramId, emailId, staffCheckId]) {
        await expectNoAtSignInProofs(tx, competitionId);
      }
    });
  });
});

// ── The website a claim rests on ─────────────────────────────────────────────────────────────

describeDb("the typed website of a claim (real database)", () => {
  // Files a move by a claimant on the given domain and expects it to wait for staff.
  const expectClaimWaits = async (
    tx: Database,
    competitionId: string,
    organizationDomain: string = ORGANIZER_DOMAIN,
  ): Promise<void> => {
    const before = await rowOf(tx, competitionId);
    const claimant = await seedClaimant(tx, "penyelenggara", organizationDomain);
    actAs(claimant.user);

    const filed = await fileClaim(
      competitionId,
      moveClaimBody("organization_email", claimant.workspaceId),
    );

    expect(filed.status).toBe(201);
    expect(filed.body.outcome).toBe("pending");
    expect((await claimRowOf(tx, filed.body.claimId)).status).toBe("pending");
    const after = await rowOf(tx, competitionId);
    expect(after.institutionId).toBe(before.institutionId);
    expect(after.claimedByUserId).toBeNull();
  };

  const saveAsStaff = async (tx: Database, competitionId: string, body: Body): Promise<void> => {
    const staff = await seedUser(tx, "staf", { role: "platform_ops" });
    actAs(staff, "platform_ops");
    const saved = await staffPatchRoute(jsonRequest("PATCH", body), paramsOf(competitionId));
    expect(saved.status).toBe(200);
  };

  it("a website nobody typed does not pass a claim at once", async () => {
    await inRollback(async (tx) => {
      const { competitionId } = await createStaffRepost(
        tx,
        lombaFields({ organizerWebsiteTyped: false }),
      );

      expect((await rowOf(tx, competitionId)).organizerWebsiteTypedUrl).toBeNull();
      await expectClaimWaits(tx, competitionId);
    });
  });

  it("a repost that holds no typed value does not pass a claim at once", async () => {
    await inRollback(async (tx) => {
      // JSON drops an undefined value, so the request holds no such key.
      const { competitionId } = await createStaffRepost(
        tx,
        lombaFields({ organizerWebsiteTyped: undefined }),
      );

      expect((await rowOf(tx, competitionId)).organizerWebsiteTypedUrl).toBeNull();
      await expectClaimWaits(tx, competitionId);
    });
  });

  it("a website changed by a save without the key does not pass a claim at once", async () => {
    await inRollback(async (tx) => {
      const { competitionId } = await createStaffRepost(tx);
      await saveAsStaff(tx, competitionId, { organizerWebsiteUrl: "https://example.com" });

      expect((await rowOf(tx, competitionId)).organizerWebsiteTypedUrl).toBe(ORGANIZER_SITE);
      await expectClaimWaits(tx, competitionId, "example.com");
    });
  });

  it("a typed website on a shared host does not pass a claim at once", async () => {
    await inRollback(async (tx) => {
      const { competitionId } = await createStaffRepost(
        tx,
        lombaFields({ organizerWebsiteUrl: "https://goers.co" }),
      );

      expect((await rowOf(tx, competitionId)).organizerWebsiteTypedUrl).toBe("https://goers.co");
      await expectClaimWaits(tx, competitionId, "goers.co");
    });
  });

  it("an undo of a claim empties the typed website and the next claim does not pass", async () => {
    await inRollback(async (tx) => {
      const { competitionId, staff } = await createStaffRepost(tx);
      const first = await seedClaimant(tx, "penyelenggara");
      actAs(first.user);
      const filed = await fileClaim(competitionId, takeDownClaimBody("organization_email"));
      expect(filed.body.outcome).toBe("taken_down");
      actAs(staff, "platform_ops");

      const restored = await staffRestoreRoute(jsonRequest("POST"), paramsOf(competitionId));

      expect(restored.status).toBe(200);
      expect((await rowOf(tx, competitionId)).organizerWebsiteTypedUrl).toBeNull();
      // The row of the first claim stays approved, so the next one is stored as a dispute.
      const next = await seedClaimant(tx, "kedua");
      actAs(next.user);
      const later = await fileClaim(
        competitionId,
        moveClaimBody("organization_email", next.workspaceId),
      );
      expect(later.body.outcome).toBe("disputed");
    });
  });

  const patchAsStaff = async (competitionId: string, body: Body): Promise<Reply> =>
    reply(await staffPatchRoute(jsonRequest("PATCH", body), paramsOf(competitionId)));

  it("a save that says typed and sends no website is refused", async () => {
    await inRollback(async (tx) => {
      const { competitionId } = await createStaffRepost(
        tx,
        lombaFields({ organizerWebsiteTyped: false }),
      );

      const refused = await patchAsStaff(competitionId, { organizerWebsiteTyped: true });

      expect((await rowOf(tx, competitionId)).organizerWebsiteTypedUrl).toBeNull();
      expect(refused.status).toBe(400);
      expect(refused.body.error.details.fields).toEqual(["organizerWebsiteTyped"]);
    });
  });

  it("a new repost that says typed and sends no website is refused and nothing is written", async () => {
    await inRollback(async (tx) => {
      const staff = await seedUser(tx, "staf", { role: "platform_ops" });
      actAs(staff, "platform_ops");
      const title = `${BASE_TITLE} ${freshPart()}`;

      const refused = await reply(
        await staffCreateRoute(
          jsonRequest("POST", lombaFields({ title, organizerWebsiteUrl: undefined })),
        ),
      );

      expect(refused.status).toBe(400);
      expect(refused.body.error.details.fields).toEqual(["organizerWebsiteTyped"]);
      const stored = await tx
        .select({ id: schema.competitions.id })
        .from(schema.competitions)
        .where(eq(schema.competitions.title, title));
      expect(stored).toHaveLength(0);
    });
  });

  it("a save that says not typed and sends no website empties only the typed address", async () => {
    await inRollback(async (tx) => {
      const { competitionId } = await createStaffRepost(tx);
      const before = await rowOf(tx, competitionId);

      const saved = await patchAsStaff(competitionId, { organizerWebsiteTyped: false });

      expect(saved.status).toBe(200);
      const after = await rowOf(tx, competitionId);
      expect(after.organizerWebsiteTypedUrl).toBeNull();
      expect({ ...after, organizerWebsiteTypedUrl: ORGANIZER_SITE, updatedAt: null }).toEqual({
        ...before,
        updatedAt: null,
      });
    });
  });
});

// ── The audit entries of the typed website ───────────────────────────────────────────────────

describeDb("the audit entries of the typed website (real database)", () => {
  const staffAuditOf = async (tx: Database, eventType: string, competitionId: string) => {
    const [row] = await tx
      .select({ metadata: schema.platformOpsAuditLogs.metadata })
      .from(schema.platformOpsAuditLogs)
      .where(
        and(
          eq(schema.platformOpsAuditLogs.eventType, eventType),
          sql`${schema.platformOpsAuditLogs.metadata}->>'competitionId' = ${competitionId}`,
        ),
      );
    if (!row) throw new Error("No staff audit row");
    return row.metadata as { fields?: string[]; typedWebsiteEmptied?: boolean };
  };

  const posterAuditFieldsOf = async (tx: Database, competitionId: string): Promise<string[]> => {
    const [row] = await tx
      .select({ metadata: schema.institutionAuditLogs.metadata })
      .from(schema.institutionAuditLogs)
      .where(
        and(
          eq(schema.institutionAuditLogs.action, "repost.created"),
          sql`${schema.institutionAuditLogs.metadata}->>'competitionId' = ${competitionId}`,
        ),
      );
    if (!row) throw new Error("No poster audit row");
    return (row.metadata as { fields: string[] }).fields;
  };

  it("a new staff repost lists the typed website only when one was stored", async () => {
    await inRollback(async (tx) => {
      const { competitionId: typedId } = await createStaffRepost(tx);
      const { competitionId: untypedId } = await createStaffRepost(
        tx,
        lombaFields({ title: `${BASE_TITLE} Lain`, organizerWebsiteTyped: false }),
      );

      const typed = await staffAuditOf(tx, "platform_ops_repost_created", typedId);
      const untyped = await staffAuditOf(tx, "platform_ops_repost_created", untypedId);

      expect(typed.fields).toContain("organizerWebsiteTyped");
      expect(untyped.fields).toContain("organizerWebsiteUrl");
      expect(untyped.fields).not.toContain("organizerWebsiteTyped");
    });
  });

  it("a new repost by hand stores no typed website and does not list one", async () => {
    await inRollback(async (tx) => {
      const poster = await seedUser(tx, "pengunggah");
      actAs(poster);
      const competitionId = await createDraft(manualLane, lombaFields());

      const fields = await posterAuditFieldsOf(tx, competitionId);

      expect((await rowOf(tx, competitionId)).organizerWebsiteTypedUrl).toBeNull();
      expect(fields).toContain("organizerWebsiteUrl");
      expect(fields).not.toContain("organizerWebsiteTyped");
    });
  });

  it.each([
    { name: "a typed address", organizerWebsiteTyped: true, emptied: true },
    { name: "no typed address", organizerWebsiteTyped: false, emptied: undefined },
  ])(
    "the restore of a claim takedown with $name records whether one was emptied",
    async ({ organizerWebsiteTyped, emptied }) => {
      await inRollback(async (tx) => {
        const { competitionId, staff } = await createStaffRepost(
          tx,
          lombaFields({ organizerWebsiteTyped }),
        );
        const claimant = await seedClaimant(tx, "penyelenggara");
        actAs(claimant.user);
        const filed = await fileClaim(competitionId, takeDownClaimBody("organization_email"));
        // A claim on a repost with no typed website waits for staff, who approve it here.
        if (filed.body.outcome === "pending") {
          await approveUnderLock(tx, filed.body.claimId, staff.id);
        }
        expect((await rowOf(tx, competitionId)).takenDownAt).not.toBeNull();
        actAs(staff, "platform_ops");

        const restored = await staffRestoreRoute(jsonRequest("POST"), paramsOf(competitionId));

        expect(restored.status).toBe(200);
        const metadata = await staffAuditOf(tx, "platform_ops_repost_restored", competitionId);
        expect(metadata.typedWebsiteEmptied).toBe(emptied);
      });
    },
  );
});

// ── Claims against a claimed or removed repost ───────────────────────────────────────────────

describeDb("a second claim of a claimed repost (real database)", () => {
  it("claim on a claimed repost is stored disputed", async () => {
    await inRollback(async (tx) => {
      const { competitionId } = await createStaffRepost(tx);
      const first = await seedClaimant(tx, "pertama");
      actAs(first.user);
      const moved = await fileClaim(
        competitionId,
        moveClaimBody("organization_email", first.workspaceId),
      );
      expect(moved.body.outcome).toBe("moved");
      const second = await seedClaimant(tx, "kedua");
      actAs(second.user);

      const filed = await fileClaim(
        competitionId,
        moveClaimBody("staff_check", second.workspaceId),
      );

      expect(filed.status).toBe(201);
      expect(filed.body.outcome).toBe("disputed");
      expect((await claimRowOf(tx, filed.body.claimId)).status).toBe("disputed");
      expect((await rowOf(tx, competitionId)).institutionId).toBe(first.workspaceId);
    });
  });

  it("take_down claim", async () => {
    await inRollback(async (tx) => {
      const { competitionId } = await createStaffRepost(tx);
      const house = await houseWorkspaceOf(tx);
      const listedBefore = await listPublicCompetitions(
        { institutionSlug: house.slug, q: BASE_TITLE, status: "all" },
        tx,
      );
      expect(listedBefore.data.map((item) => item.id)).toContain(competitionId);
      const claimant = await seedClaimant(tx, "penyelenggara");
      actAs(claimant.user);
      vi.mocked(enqueueCompetitionSearchSync).mockClear();

      const filed = await fileClaim(competitionId, takeDownClaimBody("organization_email"));

      expect(filed.status).toBe(201);
      expect(filed.body.outcome).toBe("taken_down");
      const row = await rowOf(tx, competitionId);
      expect(row.takenDownKind).toBe("organizer_request");
      expect(row.takenDownReason).toBe(TAKEDOWN_REASON);
      expect(row.takenDownByUserId).toBe(claimant.user.id);
      expect(row.institutionId).toBe(house.id);
      expect(await contactCountOf(tx, competitionId)).toBe(0);
      const listedAfter = await listPublicCompetitions(
        { institutionSlug: house.slug, q: BASE_TITLE, status: "all" },
        tx,
      );
      expect(listedAfter.data.map((item) => item.id)).not.toContain(competitionId);
      expect(enqueueCompetitionSearchSync).toHaveBeenCalledWith({
        competitionId,
        action: "remove",
      });

      const other = await seedClaimant(tx, "lain");
      actAs(other.user);
      const later = await fileClaim(competitionId, moveClaimBody("staff_check", other.workspaceId));

      expect(later.status).toBe(201);
      expect(later.body.outcome).toBe("disputed");
    });
  });

  it("a new claim 30 days after a take_down claim gets repost_not_found", async () => {
    await inRollback(async (tx) => {
      const { competitionId } = await createStaffRepost(tx);
      const claimant = await seedClaimant(tx, "penyelenggara");
      actAs(claimant.user);
      const filed = await fileClaim(competitionId, takeDownClaimBody("organization_email"));
      expect(filed.body.outcome).toBe("taken_down");
      // Planted directly: the claim stamps both columns with one time, so both move together.
      const takenDownAt = new Date(Date.now() - 30 * DAY_MS);
      await tx
        .update(schema.competitions)
        .set({ takenDownAt, claimedAt: takenDownAt })
        .where(eq(schema.competitions.id, competitionId));
      const other = await seedClaimant(tx, "lain");
      actAs(other.user);

      const later = await fileClaim(competitionId, moveClaimBody("staff_check", other.workspaceId));

      expect(later.status).toBe(404);
      expect(later.body.error.code).toBe("repost_not_found");
      expect(await claimRowsOf(tx, competitionId)).toHaveLength(1);
    });
  });

  it("approved claimant deleted, new passing claim is disputed", async () => {
    await inRollback(async (tx) => {
      const { competitionId } = await createStaffRepost(tx);
      const first = await seedClaimant(tx, "pertama");
      actAs(first.user);
      const moved = await fileClaim(
        competitionId,
        moveClaimBody("organization_email", first.workspaceId),
      );
      expect(moved.body.outcome).toBe("moved");
      // Planted directly: the hand deletion of the approving claimant's user row.
      await tx.delete(schema.users).where(eq(schema.users.id, first.user.id));
      const second = await seedClaimant(tx, "kedua");
      actAs(second.user);

      const filed = await fileClaim(
        competitionId,
        moveClaimBody("organization_email", second.workspaceId),
      );

      expect(filed.status).toBe(201);
      expect(filed.body.outcome).toBe("disputed");
      const row = await rowOf(tx, competitionId);
      expect(row.institutionId).toBe(first.workspaceId);
      expect(row.claimedByUserId).toBeNull();
    });
  });
});

// ── The decision of staff ────────────────────────────────────────────────────────────────────

describeDb("the approval of a waiting claim (real database)", () => {
  it("approval for a claimant whose trust was removed after filing is refused", async () => {
    await inRollback(async (tx) => {
      const { competitionId, staff } = await createStaffRepost(tx);
      const before = await rowOf(tx, competitionId);
      const claimant = await seedClaimant(tx, "penyelenggara");
      actAs(claimant.user);
      const filed = await fileClaim(
        competitionId,
        moveClaimBody("staff_check", claimant.workspaceId),
      );
      expect(filed.body.outcome).toBe("pending");
      // Planted directly: staff remove host trust through a screen this step does not touch.
      await tx
        .update(schema.users)
        .set({ hostTrustRemovedAt: new Date() })
        .where(eq(schema.users.id, claimant.user.id));

      await expect(approveUnderLock(tx, filed.body.claimId, staff.id)).rejects.toMatchObject({
        code: "host_trust_removed",
      });

      expect((await rowOf(tx, competitionId)).institutionId).toBe(before.institutionId);
      expect((await claimRowOf(tx, filed.body.claimId)).status).toBe("pending");
    });
  });

  it("approval of a claimant who left the target is refused", async () => {
    await inRollback(async (tx) => {
      const { competitionId, staff } = await createStaffRepost(tx);
      const before = await rowOf(tx, competitionId);
      const claimant = await seedClaimant(tx, "penyelenggara");
      actAs(claimant.user);
      const filed = await fileClaim(
        competitionId,
        moveClaimBody("staff_check", claimant.workspaceId),
      );
      expect(filed.body.outcome).toBe("pending");
      // Planted directly: the claimant leaves the workspace through a screen this step does not touch.
      await tx
        .update(schema.institutionMemberships)
        .set({ status: "inactive" })
        .where(eq(schema.institutionMemberships.userId, claimant.user.id));

      await expect(approveUnderLock(tx, filed.body.claimId, staff.id)).rejects.toMatchObject({
        code: "repost_claim_target_invalid",
      });

      expect((await rowOf(tx, competitionId)).institutionId).toBe(before.institutionId);
      expect((await claimRowOf(tx, filed.body.claimId)).status).toBe("pending");
    });
  });

  it("approval by staff moves the repost and disputes the other waiting claim", async () => {
    await inRollback(async (tx) => {
      const { competitionId, staff } = await createStaffRepost(tx);
      const first = await seedClaimant(tx, "pertama");
      const second = await seedClaimant(tx, "kedua");
      actAs(first.user);
      const firstFiled = await fileClaim(
        competitionId,
        moveClaimBody("staff_check", first.workspaceId),
      );
      actAs(second.user);
      const secondFiled = await fileClaim(
        competitionId,
        moveClaimBody("staff_check", second.workspaceId),
      );
      expect([firstFiled.body.outcome, secondFiled.body.outcome]).toEqual(["pending", "pending"]);

      const outcome = await approveUnderLock(tx, firstFiled.body.claimId, staff.id);

      expect(outcome).toBe("moved");
      const approved = await claimRowOf(tx, firstFiled.body.claimId);
      expect(approved.status).toBe("approved");
      expect(approved.decidedByUserId).toBe(staff.id);
      expect((await claimRowOf(tx, secondFiled.body.claimId)).status).toBe("disputed");
      expect((await rowOf(tx, competitionId)).institutionId).toBe(first.workspaceId);
    });
  });

  it("poster edit after a move changes nothing", async () => {
    await inRollback(async (tx) => {
      const poster = await seedUser(tx, "pengunggah");
      actAs(poster);
      const competitionId = await createPublished(manualLane);
      const claimant = await seedClaimant(tx, "penyelenggara");
      const staff = await seedUser(tx, "staf", { role: "platform_ops" });
      actAs(claimant.user);
      const filed = await fileClaim(
        competitionId,
        moveClaimBody("staff_check", claimant.workspaceId),
      );
      expect(await approveUnderLock(tx, filed.body.claimId, staff.id)).toBe("moved");
      const before = await rowOf(tx, competitionId);
      actAs(poster);

      const edited = await reply(
        await manualPatchRoute(
          jsonRequest("PATCH", { title: "Diubah pengunggah" }),
          paramsOf(competitionId),
        ),
      );

      expect(edited.status).toBe(409);
      expect(edited.body.error.code).toBe("repost_claimed");
      const after = await rowOf(tx, competitionId);
      expect(after.title).toBe(before.title);
      expect(after.updatedAt).toEqual(before.updatedAt);
    });
  });
});

// ── The address of a moved repost ────────────────────────────────────────────────────────────

describeDb("the address of a moved repost (real database)", () => {
  it("move onto a held slug picks a free one", async () => {
    await inRollback(async (tx) => {
      const house = await houseWorkspaceOf(tx);
      const claimant = await seedUser(tx, "penyelenggara");
      await seedOrganizationEmail(tx, claimant.id, ORGANIZER_DOMAIN);
      const deletedHoldWorkspaceId = await seedWorkspace(tx, "Ruang Bekas Hapus");
      const redirectHoldWorkspaceId = await seedWorkspace(tx, "Ruang Bekas Pindah");
      await seedMembership(tx, deletedHoldWorkspaceId, claimant.id, "institution_owner");
      await seedMembership(tx, redirectHoldWorkspaceId, claimant.id, "institution_staff");

      const { competitionId: heldByDeletedId } = await createStaffRepost(tx);
      const { competitionId: heldByRedirectId } = await createStaffRepost(
        tx,
        lombaFields({ title: `${BASE_TITLE} Dua` }),
      );
      const heldByDeleted = await rowOf(tx, heldByDeletedId);
      const heldByRedirect = await rowOf(tx, heldByRedirectId);
      // Planted directly: a deleted competition of the first target that holds the slug.
      await tx.insert(schema.competitions).values({
        institutionId: deletedHoldWorkspaceId,
        slug: heldByDeleted.slug,
        title: "Lomba Terhapus",
        status: "draft",
        deletedAt: new Date(),
      });
      // Planted directly: an old address of the second target that holds the slug.
      await tx.insert(schema.competitionAddressRedirects).values({
        oldInstitutionSlug: await workspaceSlugOf(tx, redirectHoldWorkspaceId),
        oldCompetitionSlug: heldByRedirect.slug,
        competitionId: heldByDeletedId,
      });
      actAs(claimant);

      const first = await fileClaim(
        heldByDeletedId,
        moveClaimBody("organization_email", deletedHoldWorkspaceId),
      );
      const second = await fileClaim(
        heldByRedirectId,
        moveClaimBody("organization_email", redirectHoldWorkspaceId),
      );

      expect(first.body.outcome).toBe("moved");
      expect(second.body.outcome).toBe("moved");
      const movedFirst = await rowOf(tx, heldByDeletedId);
      const movedSecond = await rowOf(tx, heldByRedirectId);
      expect(movedFirst.slug).not.toBe(heldByDeleted.slug);
      expect(movedSecond.slug).not.toBe(heldByRedirect.slug);
      expect(await findRedirectTarget(house.slug, heldByDeleted.slug, tx)).toEqual({
        institutionSlug: await workspaceSlugOf(tx, deletedHoldWorkspaceId),
        competitionSlug: movedFirst.slug,
      });
      expect(await findRedirectTarget(house.slug, heldByRedirect.slug, tx)).toEqual({
        institutionSlug: await workspaceSlugOf(tx, redirectHoldWorkspaceId),
        competitionSlug: movedSecond.slug,
      });
    });
  });

  it("slug picks treat a redirect as taken", async () => {
    await inRollback(async (tx) => {
      const house = await houseWorkspaceOf(tx);
      const { competitionId, staff } = await createStaffRepost(tx);
      const claimant = await seedClaimant(tx, "penyelenggara");
      actAs(claimant.user);
      const moved = await fileClaim(
        competitionId,
        moveClaimBody("organization_email", claimant.workspaceId),
      );
      expect(moved.body.outcome).toBe("moved");
      const movedSlug = (await rowOf(tx, competitionId)).slug;
      actAs(staff, "platform_ops");

      const staffDraftId = await createDraft(staffLane, lombaFields());

      const staffDraft = await rowOf(tx, staffDraftId);
      expect(staffDraft.institutionId).toBe(house.id);
      expect(staffDraft.slug).not.toBe(movedSlug);
      expect(staffDraft.slug).toMatch(/-2$/);
    });
  });

  it("hosted create treats a redirect as taken", async () => {
    await inRollback(async (tx) => {
      const { competitionId } = await createStaffRepost(tx);
      const hostedMember = await seedUser(tx, "tuan_rumah");
      const workspaceId = await seedWorkspace(tx, WORKSPACE_NAME);
      await seedMembership(tx, workspaceId, hostedMember.id, "institution_staff");
      const workspaceSlug = await workspaceSlugOf(tx, workspaceId);
      const heldSlug = "lomba-alamat-lama";
      // Planted directly: an old address of this workspace that points at a competition now elsewhere.
      await tx.insert(schema.competitionAddressRedirects).values({
        oldInstitutionSlug: workspaceSlug,
        oldCompetitionSlug: heldSlug,
        competitionId,
      });
      const hostedInput = {
        institutionSlug: workspaceSlug,
        title: "Lomba Alamat Lama",
        description: "Deskripsi lomba hosted uji.",
        topics: [],
      };

      const derived = await createCompetitionDraft(
        hostedMember.id,
        { ...hostedInput, slug: null },
        tx,
      );
      const chosen = createCompetitionDraft(
        hostedMember.id,
        { ...hostedInput, slug: heldSlug },
        tx,
      );

      expect(derived.slug).toBe(`${heldSlug}-2`);
      await expect(chosen).rejects.toMatchObject({ code: "competition_slug_taken" });
    });
  });
});

// ── Claim documents ──────────────────────────────────────────────────────────────────────────

const storePdf = (fileKey: string): void => {
  routeState.storedObjects.set(fileKey, { sizeBytes: 2000, contentType: "application/pdf" });
};

describeDb("the documents of a claim (real database)", () => {
  it("claim documents", async () => {
    await inRollback(async (tx) => {
      const { competitionId } = await createStaffRepost(tx);
      const claimant = await seedClaimant(tx, "penyelenggara");
      const stranger = await seedUser(tx, "orang_lain");
      actAs(claimant.user);
      const filed = await fileClaim(
        competitionId,
        moveClaimBody("staff_check", claimant.workspaceId),
      );
      const { claimId } = filed.body;
      const body = { mimeType: "application/pdf", sizeBytes: 2000 };

      actAs(stranger);
      const foreignGrant = await requestDocumentUrl(competitionId, claimId, body);
      expect(foreignGrant.status).toBe(404);
      expect(foreignGrant.body.error.code).toBe("repost_not_found");

      actAs(claimant.user);
      const outsideKeys = [
        `repost-claims/${stranger.id}/${claimId}/${randomUUID()}.pdf`,
        `repost-claims/${claimant.user.id}/${randomUUID()}/${randomUUID()}.pdf`,
        `repost-posters/${competitionId}/${randomUUID()}.pdf`,
      ];
      for (const key of outsideKeys) {
        storePdf(key);
        const refused = await attachDocument(competitionId, claimId, key);
        expect(refused.status).toBe(400);
        expect(refused.body.error.code).toBe("repost_invalid_value");
        expect(refused.body.error.details.fields).toEqual(["fileKey"]);
      }
      expect((await claimRowOf(tx, claimId)).documentR2Keys).toEqual([]);

      for (let attached = 1; attached <= 3; attached += 1) {
        const grant = await requestDocumentUrl(competitionId, claimId, body);
        expect(grant.status).toBe(201);
        expect(grant.body.fileKey.startsWith(`repost-claims/${claimant.user.id}/${claimId}/`)).toBe(
          true,
        );
        expect(routeState.signedSizes.get(grant.body.fileKey)).toBe(2000);
        storePdf(grant.body.fileKey);
        const added = await attachDocument(competitionId, claimId, grant.body.fileKey);
        expect(added.status).toBe(201);
        expect(added.body.documentCount).toBe(attached);
      }

      const fourthKey = `repost-claims/${claimant.user.id}/${claimId}/${randomUUID()}.pdf`;
      storePdf(fourthKey);
      const fourth = await attachDocument(competitionId, claimId, fourthKey);
      const fourthGrant = await requestDocumentUrl(competitionId, claimId, body);

      expect(fourth.status).toBe(409);
      expect(fourth.body.error.code).toBe("repost_claim_document_limit");
      expect(fourthGrant.status).toBe(409);
      expect(fourthGrant.body.error.code).toBe("repost_claim_document_limit");
      expect((await claimRowOf(tx, claimId)).documentR2Keys).toHaveLength(3);
    });
  });
});

// ── The session match ────────────────────────────────────────────────────────────────────────

describeDb("the session match of the claim routes (real database)", () => {
  it("session mismatch is refused on every claim route", async () => {
    await inRollback(async (tx) => {
      const { competitionId } = await createStaffRepost(tx);
      const claimant = await seedClaimant(tx, "penyelenggara");
      const other = await seedUser(tx, "akun_lain");
      actAs(claimant.user);
      const filed = await fileClaim(
        competitionId,
        moveClaimBody("staff_check", claimant.workspaceId),
      );
      expect(filed.status).toBe(201);
      const { claimId } = filed.body;
      const claimRowsBefore = await claimRowsOf(tx, competitionId);
      routeState.expectedUserIdOverride = other.id;
      const documentKey = `repost-claims/${claimant.user.id}/${claimId}/${randomUUID()}.pdf`;
      storePdf(documentKey);

      const calls = [
        await fileClaim(competitionId, takeDownClaimBody("staff_check")),
        await requestDocumentUrl(competitionId, claimId, {
          mimeType: "application/pdf",
          sizeBytes: 2000,
        }),
        await attachDocument(competitionId, claimId, documentKey),
      ];

      for (const refused of calls) {
        expect(refused.status).toBe(409);
        expect(refused.body.error.code).toBe("session_user_mismatch");
      }
      expect(await claimRowsOf(tx, competitionId)).toEqual(claimRowsBefore);
    });
  });
});
