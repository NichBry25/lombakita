// @vitest-environment node

// The guidebook list of a repost and the text on how to register of a cabang, through the real route
// handlers against real rows. The session and the connection are staged per request, and storage is
// replaced by a map where it is imported. Every test runs in a transaction that is rolled back. A row
// is written directly only for the accounts, workspaces and memberships, for the organisation email
// of a claimant, for the age of a file, and for the last step of a live repost that holds a guidebook
// alone. Each such place says so.

import { randomUUID } from "node:crypto";
import { TransactionRollbackError, asc, eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/server/db/schema";
import type { Database } from "@/server/db/client";
import { assertSessionRole, type AuthenticatedSession } from "@/server/auth/access-core";
import type { AppRole } from "@/lib/access/roles";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";
import { asSentByRepostForm } from "@/server/testing/repost-cabang-seed";

type StoredObject = {
  sizeBytes: number;
  contentType: string | null;
  lastModified: Date;
  bytes: Uint8Array;
};

const routeState = vi.hoisted(() => ({
  transaction: null as Database | null,
  actorUserId: null as string | null,
  actorRole: "platform_ops" as string,
  viewerSession: null as unknown,
  objects: new Map<string, StoredObject>(),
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
  headObject: async (fileKey: string) => routeState.objects.get(fileKey) ?? null,
  readObjectHead: async (fileKey: string) =>
    routeState.objects.get(fileKey)?.bytes ?? new Uint8Array(0),
  listObjects: async (prefix: string) =>
    [...routeState.objects]
      .filter(([fileKey]) => fileKey.startsWith(prefix))
      .map(([key, object]) => ({ key, lastModified: object.lastModified })),
  deleteObject: async (fileKey: string) => {
    routeState.objects.delete(fileKey);
  },
}));

vi.mock("@/server/db/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/db/client")>();
  return { ...actual, getDb: () => routeState.transaction ?? actual.getDb() };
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

import { POST as claimRoute } from "@/app/api/v1/reposts/[competitionId]/claims/route";
import { POST as manualCreateRoute } from "@/app/api/v1/reposts/route";
import {
  DELETE as manualDeleteRoute,
  PATCH as manualPatchRoute,
} from "@/app/api/v1/reposts/[competitionId]/route";
import { POST as manualPublishRoute } from "@/app/api/v1/reposts/[competitionId]/publish/route";
import { POST as manualTakedownRoute } from "@/app/api/v1/reposts/[competitionId]/takedown/route";
import { POST as manualGuidebookUploadRoute } from "@/app/api/v1/reposts/[competitionId]/guidebook-upload-url/route";
import { POST as manualGuidebookAttachRoute } from "@/app/api/v1/reposts/[competitionId]/guidebook-files/route";
import { POST as requestTakedownRoute } from "@/app/api/v1/reposts/[competitionId]/takedown-requests/route";
import { POST as staffCreateRoute } from "@/app/api/platform-ops/reposts/route";
import {
  DELETE as staffDeleteRoute,
  PATCH as staffPatchRoute,
} from "@/app/api/platform-ops/reposts/[competitionId]/route";
import { POST as staffPublishRoute } from "@/app/api/platform-ops/reposts/[competitionId]/publish/route";
import { POST as staffGuidebookUploadRoute } from "@/app/api/platform-ops/reposts/[competitionId]/guidebook-upload-url/route";
import { POST as staffGuidebookAttachRoute } from "@/app/api/platform-ops/reposts/[competitionId]/guidebook-files/route";
import { POST as moderationTakedownRoute } from "@/app/api/platform-ops/reposts/[competitionId]/moderation-takedown/route";
import { POST as decideTakedownRoute } from "@/app/api/platform-ops/reposts/takedown-requests/[requestId]/route";
import { POST as restoreRoute } from "@/app/api/platform-ops/reposts/[competitionId]/restore/route";
import { POST as decideClaimRoute } from "@/app/api/platform-ops/reposts/claims/[claimId]/route";
import { GET as guidebookRoute } from "@/app/api/v1/competitions/[competitionId]/guidebook/[fileId]/route";
import {
  getPublicCompetitionDetail,
  listPublicCompetitions,
  listSitemapCompetitions,
} from "@/server/competitions/competition-public-service";
import { readCompetitionTool } from "@/server/mcp/read-competition-tool";
import { searchCompetitionsTool } from "@/server/mcp/search-competitions-tool";
import { readOpenCompetition, searchOpenCompetitions } from "@/server/open-api/open-competitions";
import {
  COMPETITION_INDEX_COLUMNS,
  toCompetitionIndexDocument,
} from "@/server/search/competition-index-documents";
import { purgeUnusedGuidebookFiles } from "@/server/reposts/repost-guidebook-purge";
import { getPublicRepostDetail, getPublicRepostTeaser } from "@/server/reposts/repost-public-read";
import { getManualRepostDetail } from "@/server/reposts/repost-manual-service";
import { getStaffRepostDetail } from "@/server/reposts/repost-staff-service";

const DAY_MS = 24 * 60 * 60 * 1000;
const PDF_TYPE = "application/pdf";
const PDF_BYTES = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37]);
const INSTRUCTIONS = "Kirim pesan DAFTAR ke panitia.\nSertakan nama sekolah.";
const ORGANIZER_DOMAIN = "himti.org";
const STAFF_NOTE = "Diperiksa staf lewat surel penyelenggara.";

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
  routeState.viewerSession = null;
  routeState.objects.clear();
  routeState.windowCounts.clear();
});

const freshPart = (): string => randomUUID().slice(0, 8);
const freshLink = (path: string): string => `https://lomba.example/${path}/${freshPart()}`;

// ── Planted rows ─────────────────────────────────────────────────────────────────────────────

// Planted directly: an account seed.
const seedUser = async (tx: Database, label: string, role: AppRole): Promise<string> => {
  const suffix = freshPart();
  const [row] = await tx
    .insert(schema.users)
    .values({
      name: `Nama ${label} ${suffix}`,
      email: `${label}_${suffix}@example.test`,
      username: `${label}_${suffix}`,
      role,
      emailVerified: new Date(),
      candidateVerifiedAt: new Date(),
    })
    .returning({ id: schema.users.id });
  if (!row) throw new Error("No user row");
  return row.id;
};

const actAs = (userId: string, role: AppRole): void => {
  routeState.actorUserId = userId;
  routeState.actorRole = role;
};

const seedStaff = async (tx: Database): Promise<string> => {
  const staffId = await seedUser(tx, "staf", "platform_ops");
  actAs(staffId, "platform_ops");
  return staffId;
};

const seedPoster = async (tx: Database): Promise<string> => {
  const posterId = await seedUser(tx, "pengunggah", "candidate");
  actAs(posterId, "candidate");
  return posterId;
};

// Planted directly: a claimant with a workspace they own and a confirmed organisation email, which
// no route in this suite writes.
const seedClaimant = async (tx: Database): Promise<{ userId: string; workspaceId: string }> => {
  const userId = await seedUser(tx, "pengklaim", "candidate");
  await tx.insert(schema.hostOrganizationEmails).values({
    userId,
    email: `pengurus_${freshPart()}@${ORGANIZER_DOMAIN}`,
    domain: ORGANIZER_DOMAIN,
    confirmedAt: new Date(),
  });
  const [workspace] = await tx
    .insert(schema.institutions)
    .values({
      displayName: `Himpunan Resmi ${freshPart()}`,
      slug: `ruang-${freshPart()}`,
      institutionType: "company",
    })
    .returning({ id: schema.institutions.id });
  if (!workspace) throw new Error("No workspace row");
  await tx
    .insert(schema.institutionMemberships)
    .values({ institutionId: workspace.id, userId, membershipRole: "institution_owner" });
  return { userId, workspaceId: workspace.id };
};

// ── Reads ────────────────────────────────────────────────────────────────────────────────────

const rowOf = async (tx: Database, competitionId: string) => {
  const [row] = await tx
    .select()
    .from(schema.competitions)
    .where(eq(schema.competitions.id, competitionId));
  if (!row) throw new Error("No competition row");
  return row;
};

const cabangRowsOf = (tx: Database, competitionId: string) =>
  tx
    .select()
    .from(schema.competitionCategories)
    .where(eq(schema.competitionCategories.competitionId, competitionId))
    .orderBy(asc(schema.competitionCategories.position));

const listRowsOf = (tx: Database, competitionId: string) =>
  tx
    .select({
      name: schema.repostGuidebooks.name,
      url: schema.repostGuidebooks.url,
      fileId: schema.repostGuidebooks.fileId,
    })
    .from(schema.repostGuidebooks)
    .where(eq(schema.repostGuidebooks.competitionId, competitionId))
    .orderBy(asc(schema.repostGuidebooks.position));

const fileIdsOf = async (tx: Database, competitionId: string): Promise<string[]> => {
  const rows = await tx
    .select({ id: schema.repostGuidebookFiles.id })
    .from(schema.repostGuidebookFiles)
    .where(eq(schema.repostGuidebookFiles.competitionId, competitionId));
  return rows.map((row) => row.id).sort();
};

// The list staff see when they open a staff repost for editing.
const editListOf = async (tx: Database, competitionId: string) => {
  const detail = await getStaffRepostDetail(competitionId, tx);
  return detail.guidebooks;
};

const lastSaveAuditOf = async (tx: Database, competitionId: string) => {
  const rows = await tx
    .select({ metadata: schema.platformOpsAuditLogs.metadata })
    .from(schema.platformOpsAuditLogs)
    .where(sql`${schema.platformOpsAuditLogs.metadata}->>'competitionId' = ${competitionId}`)
    .orderBy(asc(schema.platformOpsAuditLogs.createdAt));
  return JSON.stringify(rows.map((row) => row.metadata));
};

// Runs every deferred check of the database now, so a state it refuses fails the test.
const expectDatabaseToAccept = async (tx: Database): Promise<void> => {
  await tx.execute(sql`SET CONSTRAINTS ALL IMMEDIATE`);
};

// ── Calls through the real handlers ──────────────────────────────────────────────────────────

type ReplyBody = {
  id: string;
  claimId: string;
  outcome: string;
  repost: { id: string };
  error: { code: string; message: string; details: { fields: string[] } };
  fileKey: string;
  file: { id: string };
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

type RouteContext = { params: Promise<{ competitionId: string }> };
type Route = (request: Request, context: RouteContext) => Promise<Response>;

type Lane = {
  create: (request: Request) => Promise<Response>;
  patch: Route;
  publish: Route;
  remove: Route;
  guidebookUpload: Route;
  guidebookAttach: Route;
};

const staffLane: Lane = {
  create: staffCreateRoute,
  patch: staffPatchRoute,
  publish: staffPublishRoute,
  remove: staffDeleteRoute,
  guidebookUpload: staffGuidebookUploadRoute,
  guidebookAttach: staffGuidebookAttachRoute,
};

const manualLane: Lane = {
  create: manualCreateRoute,
  patch: manualPatchRoute,
  publish: manualPublishRoute,
  remove: manualDeleteRoute,
  guidebookUpload: manualGuidebookUploadRoute,
  guidebookAttach: manualGuidebookAttachRoute,
};

// ── A complete repost, written through the create, save and publish routes ────────────────────

type Body = Record<string, unknown>;

const futureDate = (days: number): string =>
  new Date(Date.now() + days * DAY_MS).toISOString().slice(0, 10);

// The request body of a cabang as the open pages send it: no key for the text on how to register.
const cabangBody = (title: string, overrides: Body = {}): Body => ({
  title,
  registrationEnd: { date: futureDate(20), time: null },
  audience: ["umum"],
  mode: "individual",
  feeState: "free",
  topics: ["design"],
  registrationUrl: freshLink("daftar"),
  ...overrides,
});

const lombaFields = (categories: Body[] = [cabangBody("Cabang Satu")]): Body => ({
  title: `Lomba Uji Daftar Panduan ${freshPart()}`,
  organizerDisplayName: "Himpunan Uji",
  organizerWebsiteUrl: `https://${ORGANIZER_DOMAIN}`,
  sourcePlatform: "instagram",
  sourceAccount: "@himpunanuji",
  originalPostUrl: `https://instagram.com/p/${freshPart()}`,
  contacts: [
    { name: "Sari Panitia", phone: "081234567890", roleLabel: "Humas" },
    { name: "Budi Panitia", phone: "081298765432", roleLabel: "Ketua" },
  ],
  categories,
});

const createDraft = async (lane: Lane, fields: Body = lombaFields()): Promise<string> => {
  const created = await reply(await lane.create(jsonRequest("POST", fields)));
  expect(created.status).toBe(201);
  return created.body.repost.id;
};

const tryPublish = async (lane: Lane, competitionId: string): Promise<Reply> =>
  reply(await lane.publish(jsonRequest("POST"), paramsOf(competitionId)));

const createPublished = async (lane: Lane, fields: Body = lombaFields()): Promise<string> => {
  const competitionId = await createDraft(lane, fields);
  expect((await tryPublish(lane, competitionId)).status).toBe(200);
  return competitionId;
};

const save = async (lane: Lane, competitionId: string, body: Body): Promise<Reply> =>
  reply(await lane.patch(jsonRequest("PATCH", body), paramsOf(competitionId)));

const expectSaved = async (lane: Lane, competitionId: string, body: Body): Promise<void> => {
  const saved = await save(lane, competitionId, body);
  expect(saved.body.error).toBeUndefined();
  expect(saved.status).toBe(200);
};

type Uploaded = { id: string; fileKey: string };

const uploadGuidebook = async (lane: Lane, competitionId: string): Promise<Uploaded> => {
  const grant = await reply(
    await lane.guidebookUpload(
      jsonRequest("POST", { mimeType: PDF_TYPE, sizeBytes: 2000 }),
      paramsOf(competitionId),
    ),
  );
  expect(grant.status).toBe(201);
  const { fileKey } = grant.body;
  routeState.objects.set(fileKey, {
    sizeBytes: 2000,
    contentType: null,
    lastModified: new Date(),
    bytes: PDF_BYTES,
  });
  const attached = await reply(
    await lane.guidebookAttach(
      jsonRequest("POST", { fileKey, fileName: "panduan.pdf" }),
      paramsOf(competitionId),
    ),
  );
  expect(attached.status).toBe(201);
  return { id: attached.body.file.id, fileKey };
};

const openGuidebook = (competitionId: string, fileId: string): Promise<Response> =>
  guidebookRoute(new Request("http://localhost/api/test"), {
    params: Promise.resolve({ competitionId, fileId }),
  });

const signInViewer = (): void => {
  routeState.viewerSession = { user: { id: randomUUID(), role: "candidate" } };
};

// The sender is signed out, so no session header goes with the request.
const requestTakedown = async (competitionId: string, scope: Body): Promise<string> => {
  const actorUserId = routeState.actorUserId;
  routeState.actorUserId = null;
  const stored = await reply(
    await requestTakedownRoute(
      jsonRequest(
        "POST",
        {
          requesterEmail: `penyelenggara_${freshPart()}@contoh.test`,
          reason: "Kami penyelenggara asli dan tidak mengizinkan unggahan ulang ini.",
          ...scope,
        },
        { "x-forwarded-for": "198.51.100.9" },
      ),
      paramsOf(competitionId),
    ),
  );
  routeState.actorUserId = actorUserId;
  expect(stored.status).toBe(201);
  return stored.body.id;
};

const requestContactRemoval = async (tx: Database, competitionId: string): Promise<string> => {
  const [contact] = await tx
    .select({ id: schema.competitionContacts.id })
    .from(schema.competitionContacts)
    .where(eq(schema.competitionContacts.competitionId, competitionId))
    .orderBy(asc(schema.competitionContacts.sortOrder));
  if (!contact) throw new Error("No contact row");
  return requestTakedown(competitionId, { scope: "own_contact_only", contactId: contact.id });
};

// The staff session is staged by the caller.
const decideTakedown = async (requestId: string, body: Body): Promise<Reply> =>
  reply(
    await decideTakedownRoute(jsonRequest("POST", body), {
      params: Promise.resolve({ requestId }),
    }),
  );

const removeContactWith = async (requestId: string, categories: Body): Promise<Reply> =>
  decideTakedown(requestId, { action: "remove_contact", note: null, categories });

// The staff session is staged by the caller.
const takeDownForReports = async (competitionId: string): Promise<void> => {
  const taken = await reply(
    await moderationTakedownRoute(
      jsonRequest("POST", { note: "Diturunkan staf.", releaseLinks: false }),
      paramsOf(competitionId),
    ),
  );
  expect(taken.status).toBe(200);
};

const fileClaim = async (
  tx: Database,
  competitionId: string,
  method: string,
  claimAction: "move" | "take_down",
): Promise<Reply> => {
  const claimant = await seedClaimant(tx);
  actAs(claimant.userId, "candidate");
  const target = claimAction === "move" ? { targetInstitutionId: claimant.workspaceId } : {};
  return reply(
    await claimRoute(
      jsonRequest("POST", { method, claimAction, ...target }),
      paramsOf(competitionId),
    ),
  );
};

const approveAsStaff = async (tx: Database, claimId: string): Promise<void> => {
  await seedStaff(tx);
  const approved = await reply(
    await decideClaimRoute(jsonRequest("POST", { action: "approve", note: null }), {
      params: Promise.resolve({ claimId }),
    }),
  );
  expect(approved.status).toBe(200);
};

// Staff approve the first claim, which moves the repost. The second is stored disputed.
const claimTwice = async (
  tx: Database,
  competitionId: string,
  secondAction: "move" | "take_down" = "move",
): Promise<string> => {
  const first = await fileClaim(tx, competitionId, "organization_email", "move");
  await approveAsStaff(tx, first.body.claimId);
  const second = await fileClaim(tx, competitionId, "staff_check", secondAction);
  expect(second.body.outcome).toBe("disputed");
  return second.body.claimId;
};

// The staff session is staged by the caller.
const overturnWith = async (claimId: string, categories: Body): Promise<Reply> =>
  reply(
    await decideClaimRoute(
      jsonRequest("POST", { action: "overturn", note: STAFF_NOTE, corrections: { categories } }),
      { params: Promise.resolve({ claimId }) },
    ),
  );

const cabangIdAt = async (tx: Database, competitionId: string, position: number) => {
  const cabang = (await cabangRowsOf(tx, competitionId))[position];
  if (!cabang) throw new Error("No cabang row");
  return cabang.id;
};

// Planted directly: an old listing holds its guidebook on the cabang, which no save writes.
const plantCabangGuidebook = async (
  tx: Database,
  competitionId: string,
  position: number,
  old: { guidebookUrl?: string; guidebookFileId?: string },
): Promise<void> => {
  const cabangId = await cabangIdAt(tx, competitionId, position);
  await tx
    .update(schema.competitionCategories)
    .set(old)
    .where(eq(schema.competitionCategories.id, cabangId));
};

// A live repost whose cabang holds a guidebook link and no way to register. No service makes one, so
// the sign-up link is taken off by a direct write, the last step of building it.
const createLiveWithGuidebookAlone = async (
  tx: Database,
  guidebookUrl: string,
): Promise<string> => {
  const competitionId = await createPublished(staffLane);
  await plantCabangGuidebook(tx, competitionId, 0, { guidebookUrl });
  const emptied = { registrationUrl: null, registrationUrlKey: null };
  await tx
    .update(schema.competitionCategories)
    .set(emptied)
    .where(eq(schema.competitionCategories.competitionId, competitionId));
  await tx
    .update(schema.competitions)
    .set(emptied)
    .where(eq(schema.competitions.id, competitionId));
  return competitionId;
};

const expectMissingSignUp = (refused: Reply): void => {
  expect(refused.status).toBe(400);
  expect(refused.body.error.code).toBe("repost_publish_incomplete");
  expect(refused.body.error.details.fields).toEqual(["categories.0.registrationUrl"]);
};

describe.skipIf(skipWithoutDatabase)("guidebook list of a repost, real database", () => {
  it("a saved list is read back in order and empties the old values", async () => {
    await inRollback(async (tx) => {
      await seedStaff(tx);
      const oldLink = freshLink("panduan-lama");
      const competitionId = await createDraft(staffLane);
      await plantCabangGuidebook(tx, competitionId, 0, { guidebookUrl: oldLink });
      const file = await uploadGuidebook(staffLane, competitionId);
      const secondLink = freshLink("panduan-kedua");
      const guidebooks = [
        { name: "Panduan teknis", url: secondLink, fileId: null },
        { name: "", url: null, fileId: file.id },
      ];

      await expectSaved(staffLane, competitionId, { guidebooks });

      const expected = [
        { name: "Panduan teknis", url: secondLink, fileId: null },
        { name: "Dokumen lomba", url: null, fileId: file.id },
      ];
      expect(await listRowsOf(tx, competitionId)).toEqual(expected);
      expect(await editListOf(tx, competitionId)).toEqual(expected);
      const [cabang] = await cabangRowsOf(tx, competitionId);
      expect(cabang?.guidebookUrl).toBeNull();
      expect(cabang?.guidebookFileId).toBeNull();
      expect((await rowOf(tx, competitionId)).guidebookUrl).toBeNull();
      const audit = await lastSaveAuditOf(tx, competitionId);
      expect(audit).toContain("guidebooks");
      expect(audit).not.toContain(secondLink);
      expect(audit).not.toContain("Panduan teknis");
    });
  });

  it("an old guidebook of a cabang shows in the list with a name, once", async () => {
    await inRollback(async (tx) => {
      await seedStaff(tx);
      const shared = freshLink("panduan-bersama");
      const own = freshLink("panduan-sendiri");
      const competitionId = await createDraft(
        staffLane,
        lombaFields([
          cabangBody("Cabang Satu"),
          cabangBody("Cabang Dua"),
          cabangBody("Cabang Tiga"),
        ]),
      );
      await plantCabangGuidebook(tx, competitionId, 0, { guidebookUrl: shared });
      await plantCabangGuidebook(tx, competitionId, 1, { guidebookUrl: shared });
      await plantCabangGuidebook(tx, competitionId, 2, { guidebookUrl: own });

      expect(await editListOf(tx, competitionId)).toEqual([
        { name: "Cabang Satu, Cabang Dua", url: shared, fileId: null },
        { name: "Cabang Tiga", url: own, fileId: null },
      ]);
      expect(await listRowsOf(tx, competitionId)).toEqual([]);
    });
  });

  it("a guidebook that was removed from the list does not come back", async () => {
    await inRollback(async (tx) => {
      await seedStaff(tx);
      const oldLink = freshLink("panduan-lama");
      const competitionId = await createPublished(staffLane);
      await plantCabangGuidebook(tx, competitionId, 0, { guidebookUrl: oldLink });
      const listed = { name: "Panduan baru", url: freshLink("panduan-baru"), fileId: null };
      const [old] = await editListOf(tx, competitionId);
      expect(old?.url).toBe(oldLink);

      await expectSaved(staffLane, competitionId, { guidebooks: [listed] });
      expect(await editListOf(tx, competitionId)).toEqual([listed]);

      await expectSaved(staffLane, competitionId, { guidebooks: [] });
      expect(await editListOf(tx, competitionId)).toEqual([]);
      expect(await listRowsOf(tx, competitionId)).toEqual([]);
    });
  });

  it("an entry that came from an old column and is removed stays gone", async () => {
    await inRollback(async (tx) => {
      const publishedWithOldLink = async (lane: Lane, url: string): Promise<string> => {
        const competitionId = await createPublished(lane);
        await plantCabangGuidebook(tx, competitionId, 0, { guidebookUrl: url });
        return competitionId;
      };

      const poster = { userId: await seedPoster(tx), role: "candidate" as const };
      const posterListOf = async (competitionId: string) =>
        (await getManualRepostDetail(poster, competitionId, tx)).guidebooks;
      const posterUrl = freshLink("panduan-lama");
      const posted = await publishedWithOldLink(manualLane, posterUrl);
      expect((await posterListOf(posted)).map((entry) => entry.url)).toEqual([posterUrl]);
      await expectSaved(manualLane, posted, { guidebooks: [] });
      expect(await posterListOf(posted)).toEqual([]);

      await seedStaff(tx);
      const url = freshLink("panduan-lama");
      const corrected = await publishedWithOldLink(staffLane, url);
      expect((await editListOf(tx, corrected)).map((entry) => entry.url)).toEqual([url]);
      const requestId = await requestContactRemoval(tx, corrected);
      await seedStaff(tx);
      const removed = await decideTakedown(requestId, {
        action: "remove_contact",
        note: null,
        guidebooks: [{ url, remove: true }],
      });

      expect(removed.status).toBe(200);
      expect(await editListOf(tx, corrected)).toEqual([]);
    });
  });

  it("a repost cannot go live with a guidebook alone", async () => {
    await inRollback(async (tx) => {
      await seedStaff(tx);
      const alone = cabangBody("Cabang Satu", { registrationUrl: null });
      const listedLink = { name: "Panduan", url: freshLink("panduan"), fileId: null };

      const withOldLink = await createDraft(staffLane, lombaFields([alone]));
      await plantCabangGuidebook(tx, withOldLink, 0, { guidebookUrl: freshLink("panduan") });
      expectMissingSignUp(await tryPublish(staffLane, withOldLink));

      const withOldFile = await createDraft(staffLane, lombaFields([alone]));
      const file = await uploadGuidebook(staffLane, withOldFile);
      await plantCabangGuidebook(tx, withOldFile, 0, { guidebookFileId: file.id });
      expectMissingSignUp(await tryPublish(staffLane, withOldFile));

      await expectSaved(staffLane, withOldFile, {
        guidebooks: [{ name: "Panduan", url: null, fileId: file.id }],
      });
      expectMissingSignUp(await tryPublish(staffLane, withOldFile));

      const live = await createPublished(staffLane);
      expectMissingSignUp(
        await save(staffLane, live, { categories: [alone], guidebooks: [listedLink] }),
      );
      const liveFile = await uploadGuidebook(staffLane, live);
      expectMissingSignUp(
        await save(staffLane, live, {
          categories: [alone],
          guidebooks: [{ name: "Panduan", url: null, fileId: liveFile.id }],
        }),
      );

      const oldLive = await createLiveWithGuidebookAlone(tx, freshLink("panduan"));
      expectMissingSignUp(
        await save(staffLane, oldLive, {
          guidebooks: [{ name: "Panduan", url: freshLink("panduan"), fileId: null }],
        }),
      );
      expect(await listRowsOf(tx, oldLive)).toEqual([]);
    });
  });

  it("a repost goes live with a text on how to register alone", async () => {
    await inRollback(async (tx) => {
      await seedPoster(tx);
      const competitionId = await createPublished(
        manualLane,
        lombaFields([
          cabangBody("Cabang Satu", {
            registrationUrl: null,
            registrationInstructions: INSTRUCTIONS,
          }),
        ]),
      );

      const [cabang] = await cabangRowsOf(tx, competitionId);
      expect(cabang?.registrationUrl).toBeNull();
      expect(cabang?.registrationInstructions).toBe(INSTRUCTIONS);
      await expectDatabaseToAccept(tx);
    });
  });

  it("a repost that is live with a guidebook alone can be corrected by staff, taken down and restored", async () => {
    await inRollback(async (tx) => {
      await seedStaff(tx);
      const guidebookUrl = freshLink("panduan");
      const competitionId = await createLiveWithGuidebookAlone(tx, guidebookUrl);
      const disputedClaimId = await claimTwice(tx, competitionId);
      const requestId = await requestContactRemoval(tx, competitionId);
      await seedStaff(tx);

      const removed = await removeContactWith(requestId, {
        [await cabangIdAt(tx, competitionId, 0)]: { description: "Tanpa nomor telepon." },
      });
      expect(removed.body.error).toBeUndefined();
      expect(removed.status).toBe(200);

      const overturned = await overturnWith(disputedClaimId, {
        [await cabangIdAt(tx, competitionId, 0)]: { description: "Deskripsi yang benar." },
      });
      expect(overturned.body.error).toBeUndefined();
      expect(overturned.status).toBe(200);

      const [corrected] = await cabangRowsOf(tx, competitionId);
      expect(corrected?.description).toBe("Deskripsi yang benar.");
      expect(corrected?.guidebookUrl).toBeNull();
      expect(await listRowsOf(tx, competitionId)).toEqual([
        { name: "Dokumen lomba", url: guidebookUrl, fileId: null },
      ]);
      expect((await rowOf(tx, competitionId)).takenDownAt).toBeNull();

      await takeDownForReports(competitionId);
      const restored = await reply(
        await restoreRoute(jsonRequest("POST"), paramsOf(competitionId)),
      );
      expect(restored.status).toBe(200);
      expect((await rowOf(tx, competitionId)).takenDownAt).toBeNull();
      await expectDatabaseToAccept(tx);
    });
  });

  it("a correction cannot take the last way to register from a live repost, and can from a removed one", async () => {
    await inRollback(async (tx) => {
      await seedStaff(tx);
      const competitionId = await createPublished(
        staffLane,
        lombaFields([
          cabangBody("Cabang Satu", {
            registrationUrl: null,
            registrationInstructions: INSTRUCTIONS,
          }),
        ]),
      );
      const requestId = await requestContactRemoval(tx, competitionId);
      await seedStaff(tx);
      const emptied = {
        [await cabangIdAt(tx, competitionId, 0)]: { registrationInstructions: null },
      };

      const refused = await removeContactWith(requestId, emptied);

      expect(refused.status).toBe(409);
      expect(refused.body.error.code).toBe("repost_cabang_link_required");
      expect(refused.body.error.details.fields).toEqual(["categories.0.registrationInstructions"]);
      expect((await cabangRowsOf(tx, competitionId))[0]?.registrationInstructions).toBe(
        INSTRUCTIONS,
      );

      // Overturning to a claim that takes the repost down corrects it once it is removed.
      const disputedClaimId = await claimTwice(tx, competitionId, "take_down");
      await seedStaff(tx);
      const removed = await overturnWith(disputedClaimId, {
        [await cabangIdAt(tx, competitionId, 0)]: { registrationInstructions: null },
      });

      expect(removed.body.error).toBeUndefined();
      expect(removed.status).toBe(200);
      expect((await rowOf(tx, competitionId)).takenDownAt).not.toBeNull();
      expect((await cabangRowsOf(tx, competitionId))[0]?.registrationInstructions).toBeNull();
    });
  });

  it("a file named by the list alone survives a save and the daily purge, is served, and goes when the list drops it", async () => {
    await inRollback(async (tx) => {
      await seedStaff(tx);
      const competitionId = await createPublished(staffLane);
      const named = await uploadGuidebook(staffLane, competitionId);
      const unnamed = await uploadGuidebook(staffLane, competitionId);
      const guidebooks = [{ name: "Panduan", url: null, fileId: named.id }];
      await expectSaved(staffLane, competitionId, { guidebooks });
      signInViewer();

      expect((await openGuidebook(competitionId, named.id)).status).toBe(302);
      expect((await openGuidebook(competitionId, unnamed.id)).status).toBe(404);

      await expectSaved(staffLane, competitionId, { guidebooks });
      await expectSaved(staffLane, competitionId, { categories: [cabangBody("Cabang Satu")] });
      // Planted directly: no route sets when a file was uploaded.
      await tx
        .update(schema.repostGuidebookFiles)
        .set({ uploadedAt: new Date(Date.now() - 3 * DAY_MS) })
        .where(eq(schema.repostGuidebookFiles.competitionId, competitionId));
      await purgeUnusedGuidebookFiles(tx, new Date());

      expect(await fileIdsOf(tx, competitionId)).toEqual([named.id]);
      expect(routeState.objects.has(named.fileKey)).toBe(true);
      expect(routeState.objects.has(unnamed.fileKey)).toBe(false);
      expect((await openGuidebook(competitionId, named.id)).status).toBe(302);

      await expectSaved(staffLane, competitionId, { guidebooks: [] });

      expect(await fileIdsOf(tx, competitionId)).toEqual([]);
      expect(routeState.objects.has(named.fileKey)).toBe(false);
    });
  });

  it("a draft delete, a takedown by the poster and a takedown for the organiser delete the files and keep the links of the list", async () => {
    await inRollback(async (tx) => {
      const link = { name: "Tautan", url: freshLink("panduan"), fileId: null };
      const withBoth = async (lane: Lane): Promise<{ competitionId: string; file: Uploaded }> => {
        const competitionId = await createDraft(lane);
        const file = await uploadGuidebook(lane, competitionId);
        const fileEntry = { name: "Berkas", url: null, fileId: file.id };
        await expectSaved(lane, competitionId, { guidebooks: [fileEntry, link] });
        return { competitionId, file };
      };

      await seedPoster(tx);
      const draft = await withBoth(manualLane);
      const posted = await withBoth(manualLane);
      expect((await tryPublish(manualLane, posted.competitionId)).status).toBe(200);
      const deleted = await reply(
        await manualLane.remove(jsonRequest("DELETE"), paramsOf(draft.competitionId)),
      );
      expect(deleted.status).toBe(200);
      const takenByPoster = await reply(
        await manualTakedownRoute(jsonRequest("POST", {}), paramsOf(posted.competitionId)),
      );
      expect(takenByPoster.status).toBe(200);

      await seedStaff(tx);
      const reported = await withBoth(staffLane);
      expect((await tryPublish(staffLane, reported.competitionId)).status).toBe(200);
      const requestId = await requestTakedown(reported.competitionId, { scope: "whole_listing" });
      const decided = await decideTakedown(requestId, {
        action: "take_down",
        note: "Diminta penyelenggara.",
        releaseLinks: false,
      });
      expect(decided.status).toBe(200);

      for (const { competitionId, file } of [draft, posted, reported]) {
        expect(await fileIdsOf(tx, competitionId)).toEqual([]);
        expect(routeState.objects.has(file.fileKey)).toBe(false);
        expect(await listRowsOf(tx, competitionId)).toEqual([link]);
      }
    });
  });

  it("a list with the file of another repost is refused", async () => {
    await inRollback(async (tx) => {
      await seedStaff(tx);
      const otherId = await createDraft(staffLane);
      const foreign = await uploadGuidebook(staffLane, otherId);
      const competitionId = await createDraft(staffLane);

      const refused = await save(staffLane, competitionId, {
        guidebooks: [{ name: "Panduan", url: null, fileId: foreign.id }],
      });

      expect(refused.status).toBe(400);
      expect(refused.body.error.details.fields).toEqual(["guidebooks.0.fileId"]);
      expect(await listRowsOf(tx, competitionId)).toEqual([]);
    });
  });

  it("a page without the new field never empties the text in silence", async () => {
    await inRollback(async (tx) => {
      await seedStaff(tx);
      const competitionId = await createPublished(
        staffLane,
        lombaFields([
          cabangBody("Cabang Satu", { registrationInstructions: INSTRUCTIONS }),
          cabangBody("Cabang Dua"),
        ]),
      );
      const textsNow = async () =>
        (await cabangRowsOf(tx, competitionId)).map((row) => row.registrationInstructions);

      await expectSaved(staffLane, competitionId, {
        categories: [cabangBody("Cabang Satu"), cabangBody("Cabang Dua")],
      });
      expect(await textsNow()).toEqual([INSTRUCTIONS, null]);

      for (const categories of [
        [cabangBody("Cabang Dua"), cabangBody("Cabang Satu")],
        [cabangBody("Cabang Lain"), cabangBody("Cabang Dua")],
      ]) {
        const refused = await save(staffLane, competitionId, { categories });
        expect(refused.body.error.code).toBe("repost_page_outdated");
        expect(await textsNow()).toEqual([INSTRUCTIONS, null]);
      }

      await expectSaved(staffLane, competitionId, {
        categories: [
          cabangBody("Cabang Satu", { registrationInstructions: null }),
          cabangBody("Cabang Dua"),
        ],
      });
      expect(await textsNow()).toEqual([null, null]);
    });
  });

  it("a signed-out answer holds neither the text nor the list", async () => {
    await inRollback(async (tx) => {
      await seedStaff(tx);
      const competitionId = await createPublished(
        staffLane,
        lombaFields([
          cabangBody("Cabang Satu", {
            registrationUrl: null,
            registrationInstructions: INSTRUCTIONS,
          }),
        ]),
      );
      const listed = { name: "Panduan rahasia", url: freshLink("panduan"), fileId: null };
      await expectSaved(staffLane, competitionId, { guidebooks: [listed] });

      const teaser = await getPublicRepostTeaser(competitionId, tx);
      const signedIn = await getPublicRepostDetail(competitionId, tx);

      expect(teaser?.hasRegistration).toBe(true);
      const teaserText = JSON.stringify(teaser);
      expect(teaserText).not.toContain("Kirim pesan DAFTAR");
      expect(teaserText).not.toContain("registrationInstructions");
      expect(teaserText).not.toContain("guidebooks");
      expect(teaserText).not.toContain("Panduan rahasia");
      expect(teaserText).not.toContain(listed.url);
      expect(signedIn?.categories[0]?.registrationInstructions).toBe(INSTRUCTIONS);
      expect(signedIn?.guidebooks).toEqual([{ name: listed.name, url: listed.url, file: null }]);
    });
  });

  it("no tool, open API answer, public list or search document holds the text or the list", async () => {
    await inRollback(async (tx) => {
      await seedStaff(tx);
      const competitionId = await createPublished(
        staffLane,
        lombaFields([
          cabangBody("Cabang Satu", {
            registrationUrl: null,
            registrationInstructions: INSTRUCTIONS,
          }),
        ]),
      );
      const listed = { name: "Panduan rahasia", url: freshLink("panduan"), fileId: null };
      await expectSaved(staffLane, competitionId, { guidebooks: [listed] });
      const { title, slug, institutionId } = await rowOf(tx, competitionId);
      const [institution] = await tx
        .select({ slug: schema.institutions.slug })
        .from(schema.institutions)
        .where(eq(schema.institutions.id, institutionId));
      const institutionSlug = institution!.slug;
      const [indexRow] = await tx
        .select(COMPETITION_INDEX_COLUMNS)
        .from(schema.competitions)
        .innerJoin(
          schema.institutions,
          eq(schema.institutions.id, schema.competitions.institutionId),
        )
        .where(eq(schema.competitions.id, competitionId));
      const searchInput = searchCompetitionsTool.inputSchema.parse({ q: title });

      const answers = {
        searchTool: await searchCompetitionsTool.run(searchInput),
        readTool: await readCompetitionTool.run({ institutionSlug, slug }),
        openSearch: await searchOpenCompetitions({ q: title }),
        openRead: await readOpenCompetition(institutionSlug, slug),
        publicList: await listPublicCompetitions({ q: title }),
        publicDetail: await getPublicCompetitionDetail(institutionSlug, slug),
        sitemap: await listSitemapCompetitions(),
        searchDocument: toCompetitionIndexDocument(indexRow!),
      };

      for (const [name, answer] of Object.entries(answers)) {
        const text = JSON.stringify(answer);
        expect(text, name).toContain(slug);
        expect(text, name).not.toContain("Kirim pesan DAFTAR");
        expect(text, name).not.toContain(listed.name);
        expect(text, name).not.toContain(listed.url);
      }
    });
  });
});
