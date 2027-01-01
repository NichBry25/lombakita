// @vitest-environment node

// The guidebook files of a repost, through the real route handlers against real rows: the upload
// address, the attach, the public file route and every path that deletes a file. The session and the
// connection are staged per request, and storage is replaced by a map where it is imported, so no
// request leaves the test. Every test runs in a transaction that is rolled back. A row is written
// directly only for the accounts and for the age of a draft, and each such place says so.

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
  presignGet: vi.fn(),
  deleteObject: vi.fn(),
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
  generatePresignedGetUrl: routeState.presignGet,
  headObject: async (fileKey: string) => routeState.objects.get(fileKey) ?? null,
  readObjectHead: async (fileKey: string) =>
    routeState.objects.get(fileKey)?.bytes ?? new Uint8Array(0),
  listObjects: async (prefix: string) =>
    [...routeState.objects]
      .filter(([fileKey]) => fileKey.startsWith(prefix))
      .map(([key, object]) => ({ key, lastModified: object.lastModified })),
  deleteObject: routeState.deleteObject,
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

import { logger } from "@/lib/logger";
import { buildContentDisposition } from "@/lib/recruiter-verification/verification-document";
import { POST as manualCreateRoute } from "@/app/api/v1/reposts/route";
import {
  DELETE as manualDeleteRoute,
  PATCH as manualPatchRoute,
} from "@/app/api/v1/reposts/[competitionId]/route";
import { POST as manualPublishRoute } from "@/app/api/v1/reposts/[competitionId]/publish/route";
import { POST as manualTakedownRoute } from "@/app/api/v1/reposts/[competitionId]/takedown/route";
import { POST as manualImageUploadRoute } from "@/app/api/v1/reposts/[competitionId]/image-upload-url/route";
import { POST as manualGuidebookUploadRoute } from "@/app/api/v1/reposts/[competitionId]/guidebook-upload-url/route";
import { POST as manualGuidebookAttachRoute } from "@/app/api/v1/reposts/[competitionId]/guidebook-files/route";
import { POST as staffCreateRoute } from "@/app/api/platform-ops/reposts/route";
import {
  DELETE as staffDeleteRoute,
  PATCH as staffPatchRoute,
} from "@/app/api/platform-ops/reposts/[competitionId]/route";
import { POST as staffPublishRoute } from "@/app/api/platform-ops/reposts/[competitionId]/publish/route";
import { POST as staffTakedownRoute } from "@/app/api/platform-ops/reposts/[competitionId]/takedown/route";
import { POST as staffGuidebookUploadRoute } from "@/app/api/platform-ops/reposts/[competitionId]/guidebook-upload-url/route";
import { POST as staffGuidebookAttachRoute } from "@/app/api/platform-ops/reposts/[competitionId]/guidebook-files/route";
import { POST as requestTakedownRoute } from "@/app/api/v1/reposts/[competitionId]/takedown-requests/route";
import { POST as decideRoute } from "@/app/api/platform-ops/reposts/takedown-requests/[requestId]/route";
import { POST as restoreRoute } from "@/app/api/platform-ops/reposts/[competitionId]/restore/route";
import { POST as moderationTakedownRoute } from "@/app/api/platform-ops/reposts/[competitionId]/moderation-takedown/route";
import { GET as guidebookRoute } from "@/app/api/v1/competitions/[competitionId]/guidebook/[fileId]/route";
import { MANUAL_REPOST_AUDIT_ACTIONS } from "@/server/reposts/repost-manual-mutation";
import { REPOST_AUDIT_EVENTS } from "@/server/reposts/repost-staff-mutation";
import { purgeAbandonedUnnamedRepostDrafts } from "@/server/reposts/repost-unnamed-draft-purge";
import { generatePresignedPutUrl } from "@/server/storage/r2.client";

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_BYTES = 10_485_760;
const PDF_TYPE = "application/pdf";
const DOCX_TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const PDF_BYTES = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37]);
const DOCX_BYTES = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x06, 0x00]);
const EMPTY_ZIP_BYTES = new Uint8Array([0x50, 0x4b, 0x05, 0x06, 0x00, 0x00, 0x00, 0x00]);
const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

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

const errorLog = vi.spyOn(logger, "error");

const signedAddressOf = (fileKey: string): string => `https://r2.test/get/${fileKey}?signed=1`;

beforeEach(() => {
  vi.clearAllMocks();
  routeState.transaction = null;
  routeState.actorUserId = null;
  routeState.actorRole = "platform_ops";
  routeState.viewerSession = null;
  routeState.objects.clear();
  routeState.windowCounts.clear();
  routeState.presignGet.mockImplementation(async (fileKey: string) => signedAddressOf(fileKey));
  routeState.deleteObject.mockReset();
  routeState.deleteObject.mockImplementation(async (fileKey: string) => {
    routeState.objects.delete(fileKey);
  });
  errorLog.mockImplementation(() => undefined);
});

const freshPart = (): string => randomUUID().slice(0, 8);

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

const signInViewer = (overrides: Record<string, unknown> = {}): void => {
  routeState.viewerSession = { user: { id: randomUUID(), role: "candidate", ...overrides } };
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

const fileRowsOf = (tx: Database, competitionId: string) =>
  tx
    .select()
    .from(schema.repostGuidebookFiles)
    .where(eq(schema.repostGuidebookFiles.competitionId, competitionId));

const fileIdsOf = async (tx: Database, competitionId: string): Promise<string[]> =>
  (await fileRowsOf(tx, competitionId)).map((row) => row.id).sort();

const namedFileIdsOf = async (tx: Database, competitionId: string): Promise<(string | null)[]> => {
  const rows = await tx
    .select({ fileId: schema.repostGuidebooks.fileId })
    .from(schema.repostGuidebooks)
    .where(eq(schema.repostGuidebooks.competitionId, competitionId))
    .orderBy(asc(schema.repostGuidebooks.position));
  return rows.map((row) => row.fileId);
};

const contactRowsOf = (tx: Database, competitionId: string) =>
  tx
    .select()
    .from(schema.competitionContacts)
    .where(eq(schema.competitionContacts.competitionId, competitionId))
    .orderBy(asc(schema.competitionContacts.sortOrder));

const workspaceAuditRowsOf = (tx: Database, competitionId: string, action: string) =>
  tx
    .select()
    .from(schema.institutionAuditLogs)
    .where(
      and(
        eq(schema.institutionAuditLogs.action, action),
        sql`${schema.institutionAuditLogs.metadata}->>'competitionId' = ${competitionId}`,
      ),
    );

const operatorAuditRowsOf = (tx: Database, competitionId: string, eventType: string) =>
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
  repost: { id: string };
  error: { code: string; message: string; details: { fields: string[] } };
  fileKey: string;
  file: { id: string; fileName: string; contentType: string; byteSize: number };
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
  imageUpload: Route | null;
  guidebookUpload: Route;
  guidebookAttach: Route;
};

const staffLane: Lane = {
  create: staffCreateRoute,
  patch: staffPatchRoute,
  publish: staffPublishRoute,
  remove: staffDeleteRoute,
  imageUpload: null,
  guidebookUpload: staffGuidebookUploadRoute,
  guidebookAttach: staffGuidebookAttachRoute,
};

const manualLane: Lane = {
  create: manualCreateRoute,
  patch: manualPatchRoute,
  publish: manualPublishRoute,
  remove: manualDeleteRoute,
  imageUpload: manualImageUploadRoute,
  guidebookUpload: manualGuidebookUploadRoute,
  guidebookAttach: manualGuidebookAttachRoute,
};

// ── A complete repost, written through the create, save and publish routes ────────────────────

type Body = Record<string, unknown>;

const futureDate = (days: number): string =>
  new Date(Date.now() + days * DAY_MS).toISOString().slice(0, 10);

// The request body of a cabang that holds its own sign-up link and names no guidebook file.
const cabangBody = (title: string): Body => ({
  title,
  registrationEnd: { date: futureDate(20), time: null },
  audience: ["umum"],
  mode: "individual",
  feeState: "free",
  topics: ["design"],
  registrationUrl: `https://lomba.example/daftar/${freshPart()}`,
  guidebookFileId: null,
});

const lombaFields = (): Body => ({
  title: `Lomba Uji Panduan ${freshPart()}`,
  organizerDisplayName: "Himpunan Uji",
  organizerWebsiteUrl: "https://himpunan.example",
  sourcePlatform: "instagram",
  sourceAccount: "@himpunanuji",
  originalPostUrl: `https://instagram.com/p/${freshPart()}`,
  contacts: [
    { name: "Sari Panitia", phone: "081234567890", roleLabel: "Humas" },
    { name: "Budi Panitia", phone: "081298765432", roleLabel: "Ketua" },
  ],
  categories: [cabangBody("Cabang Satu"), cabangBody("Cabang Dua")],
});

const createDraft = async (lane: Lane, fields: Body = lombaFields()): Promise<string> => {
  const created = await reply(await lane.create(jsonRequest("POST", fields)));
  expect(created.status).toBe(201);
  return created.body.repost.id;
};

const publish = async (lane: Lane, competitionId: string): Promise<void> => {
  const published = await reply(await lane.publish(jsonRequest("POST"), paramsOf(competitionId)));
  expect(published.status).toBe(200);
};

const requestGrant = async (
  lane: Lane,
  competitionId: string,
  body: Body = { mimeType: PDF_TYPE, sizeBytes: 2000 },
): Promise<Reply> =>
  reply(await lane.guidebookUpload(jsonRequest("POST", body), paramsOf(competitionId)));

const attach = async (
  lane: Lane,
  competitionId: string,
  body: { fileKey: unknown; fileName: unknown },
): Promise<Reply> =>
  reply(await lane.guidebookAttach(jsonRequest("POST", body), paramsOf(competitionId)));

const storeObject = (fileKey: string, object: Partial<StoredObject> = {}): void => {
  routeState.objects.set(fileKey, {
    sizeBytes: 2000,
    contentType: null,
    lastModified: new Date(),
    bytes: fileKey.endsWith(".docx") ? DOCX_BYTES : PDF_BYTES,
    ...object,
  });
};

// Asks for an address and puts an object under the key, as a browser upload does.
const grantAndStore = async (
  lane: Lane,
  competitionId: string,
  mimeType: string = PDF_TYPE,
  object: Partial<StoredObject> = {},
): Promise<string> => {
  const grant = await requestGrant(lane, competitionId, { mimeType, sizeBytes: 2000 });
  expect(grant.status).toBe(201);
  storeObject(grant.body.fileKey, object);
  return grant.body.fileKey;
};

type Uploaded = { id: string; fileKey: string };

const uploadGuidebook = async (
  lane: Lane,
  competitionId: string,
  mimeType: string = PDF_TYPE,
  fileName = mimeType === PDF_TYPE ? "panduan.pdf" : "panduan.docx",
): Promise<Uploaded> => {
  const fileKey = await grantAndStore(lane, competitionId, mimeType);
  const attached = await attach(lane, competitionId, { fileKey, fileName });
  expect(attached.status).toBe(201);
  return { id: attached.body.file.id, fileKey };
};

const storedCabangBodies = async (tx: Database, competitionId: string): Promise<Body[]> => {
  const rows = await tx
    .select()
    .from(schema.competitionCategories)
    .where(eq(schema.competitionCategories.competitionId, competitionId))
    .orderBy(asc(schema.competitionCategories.position));
  return rows.map((row) => ({
    ...cabangBody(row.title),
    registrationUrl: row.registrationUrl,
    guidebookFileId: row.guidebookFileId,
  }));
};

// Saves every cabang as it is stored, with a guidebook list of the files given here.
const saveNaming = async (
  tx: Database,
  lane: Lane,
  competitionId: string,
  fileIds: (string | null)[],
  overrides: Body = {},
): Promise<Reply> => {
  const stored = await storedCabangBodies(tx, competitionId);
  const categories = stored.map((cabang, position) => ({
    ...cabang,
    ...(position === stored.length - 1 ? overrides : {}),
  }));
  const guidebooks = fileIds
    .filter((fileId) => fileId !== null)
    .map((fileId, position) => ({ name: `Panduan ${position + 1}`, fileId }));
  const body = { categories, guidebooks };
  return reply(await lane.patch(jsonRequest("PATCH", body), paramsOf(competitionId)));
};

const nameGuidebook = async (
  tx: Database,
  lane: Lane,
  competitionId: string,
  fileId: string,
): Promise<void> => {
  const saved = await saveNaming(tx, lane, competitionId, [fileId]);
  expect(saved.status).toBe(200);
};

type NamedRepost = { competitionId: string; file: Uploaded };

// The first cabang names one uploaded file. The session is staged by the caller.
const createDraftWithGuidebook = async (tx: Database, lane: Lane): Promise<NamedRepost> => {
  const competitionId = await createDraft(lane);
  const file = await uploadGuidebook(lane, competitionId);
  await nameGuidebook(tx, lane, competitionId, file.id);
  return { competitionId, file };
};

const createPublishedWithGuidebook = async (tx: Database, lane: Lane): Promise<NamedRepost> => {
  const named = await createDraftWithGuidebook(tx, lane);
  await publish(lane, named.competitionId);
  return named;
};

const openGuidebook = (competitionId: string, fileId: string): Promise<Response> =>
  guidebookRoute(new Request("http://localhost/api/test"), {
    params: Promise.resolve({ competitionId, fileId }),
  });

const expectClosed = async (competitionId: string, fileId: string): Promise<void> => {
  const response = await openGuidebook(competitionId, fileId);
  expect(response.status).toBe(404);
  expect(await response.text()).toBe("Buku panduan tidak ditemukan.");
  expect(response.headers.get("Cache-Control")).toBe("private, no-store");
};

const requestTakedown = async (
  competitionId: string,
  scope: Body = { scope: "whole_listing" },
): Promise<string> => {
  const stored = await reply(
    await requestTakedownRoute(
      jsonRequest(
        "POST",
        {
          requesterEmail: "penyelenggara.nyata@contoh.test",
          reason: "Kami penyelenggara asli dan tidak mengizinkan unggahan ulang ini.",
          ...scope,
        },
        { "x-forwarded-for": "198.51.100.9" },
      ),
      paramsOf(competitionId),
    ),
  );
  expect(stored.status).toBe(201);
  return stored.body.id;
};

// The staff session is staged by the caller.
const decide = async (requestId: string, body: Body): Promise<void> => {
  const decided = await reply(
    await decideRoute(jsonRequest("POST", body), { params: Promise.resolve({ requestId }) }),
  );
  expect(decided.status).toBe(200);
};

const takeDownOnRequest = (requestId: string): Promise<void> =>
  decide(requestId, { action: "take_down", note: "Diminta penyelenggara.", releaseLinks: false });

const takeDownForReports = async (competitionId: string): Promise<void> => {
  const taken = await reply(
    await moderationTakedownRoute(
      jsonRequest("POST", { note: "Diturunkan staf.", releaseLinks: false }),
      paramsOf(competitionId),
    ),
  );
  expect(taken.status).toBe(200);
};

const takeDownAsStaff = async (competitionId: string): Promise<void> => {
  const taken = await reply(
    await staffTakedownRoute(
      jsonRequest("POST", { reason: "Diturunkan staf." }),
      paramsOf(competitionId),
    ),
  );
  expect(taken.status).toBe(200);
};

const takeDownAsPoster = async (competitionId: string): Promise<void> => {
  const taken = await reply(
    await manualTakedownRoute(jsonRequest("POST", {}), paramsOf(competitionId)),
  );
  expect(taken.status).toBe(200);
};

const expectNoFileLeft = async (
  tx: Database,
  competitionId: string,
  fileKeys: string[],
): Promise<void> => {
  expect(await fileRowsOf(tx, competitionId)).toEqual([]);
  for (const fileKey of fileKeys) expect(routeState.objects.has(fileKey)).toBe(false);
  for (const fileId of await namedFileIdsOf(tx, competitionId)) expect(fileId).toBeNull();
};

describe.skipIf(skipWithoutDatabase)("guidebook files of a repost, real database", () => {
  it("a guidebook grant takes a PDF and a DOCX of up to 10 MB", async () => {
    await inRollback(async (tx) => {
      for (const [lane, seed] of [
        [staffLane, seedStaff],
        [manualLane, seedPoster],
      ] as const) {
        await seed(tx);
        const competitionId = await createDraft(lane);
        for (const [mimeType, extension] of [
          [PDF_TYPE, "pdf"],
          [DOCX_TYPE, "docx"],
        ]) {
          const grant = await requestGrant(lane, competitionId, {
            mimeType,
            sizeBytes: MAX_BYTES,
          });
          expect(grant.status).toBe(201);
          expect(grant.body.fileKey.startsWith(`repost-guidebooks/${competitionId}/`)).toBe(true);
          expect(grant.body.fileKey.endsWith(`.${extension}`)).toBe(true);
        }
        const refusals = [
          [PDF_TYPE, MAX_BYTES + 1, "sizeBytes", "Ukuran berkas melebihi 10 MB."],
          ["image/png", 2000, "mimeType", "Berkas harus berupa PDF atau DOCX."],
          [PDF_TYPE, 0, "sizeBytes", "Ukuran berkas tidak valid."],
          [PDF_TYPE, 1.5, "sizeBytes", "Ukuran berkas tidak valid."],
        ] as const;
        for (const [mimeType, sizeBytes, field, message] of refusals) {
          const refused = await requestGrant(lane, competitionId, { mimeType, sizeBytes });
          expect(refused.status).toBe(400);
          expect(refused.body.error.details.fields).toEqual([field]);
          expect(refused.body.error.message).toBe(message);
        }
        expect(await fileRowsOf(tx, competitionId)).toEqual([]);
      }
    });
  });

  it("a guidebook grant is refused to everyone who may not edit the repost", async () => {
    await inRollback(async (tx) => {
      await seedPoster(tx);
      const competitionId = await createDraft(manualLane);
      const takenDownId = await createDraft(manualLane);
      await publish(manualLane, takenDownId);
      await takeDownAsPoster(takenDownId);

      const takenDown = await requestGrant(manualLane, takenDownId);

      expect(takenDown.body.error.code).toBe("repost_already_taken_down");

      await seedPoster(tx);
      const image = await reply(
        await manualImageUploadRoute(
          jsonRequest("POST", { mimeType: "image/png", sizeBytes: 2000 }),
          paramsOf(competitionId),
        ),
      );
      const refused = await requestGrant(manualLane, competitionId);

      expect([403, 404]).toContain(image.status);
      expect(refused.status).toBe(image.status);
      expect(refused.body.error.code).toBe(image.body.error.code);
    });
  });

  it("an attached guidebook is stored with what storage says", async () => {
    await inRollback(async (tx) => {
      for (const [lane, seed] of [
        [staffLane, seedStaff],
        [manualLane, seedPoster],
      ] as const) {
        await seed(tx);
        const competitionId = await createDraft(lane);
        const fileKey = await grantAndStore(lane, competitionId, DOCX_TYPE, { sizeBytes: 4321 });

        const attached = await attach(lane, competitionId, {
          fileKey,
          fileName: "  Panduan Lomba.docx  ",
        });

        expect(attached.status).toBe(201);
        const rows = await fileRowsOf(tx, competitionId);
        expect(rows).toHaveLength(1);
        expect(rows[0]).toMatchObject({
          r2Key: fileKey,
          fileName: "Panduan Lomba.docx",
          contentType: DOCX_TYPE,
          byteSize: 4321,
        });
        const auditRows =
          lane === staffLane
            ? await operatorAuditRowsOf(tx, competitionId, REPOST_AUDIT_EVENTS.guidebookAttached)
            : await workspaceAuditRowsOf(
                tx,
                competitionId,
                MANUAL_REPOST_AUDIT_ACTIONS.guidebookAttached,
              );
        expect(auditRows).toHaveLength(1);
        expect(auditRows[0]?.metadata).toMatchObject({ guidebookFileId: attached.body.file.id });
        const metadata = JSON.stringify(auditRows[0]?.metadata);
        expect(metadata).not.toContain("Panduan Lomba");
        expect(metadata).not.toContain("repost-guidebooks/");
      }
    });
  });

  it("an attach refuses a file storage shows to be wrong, and stores no row", async () => {
    await inRollback(async (tx) => {
      await seedStaff(tx);
      const competitionId = await createDraft(staffLane);
      const notStored = "Berkas belum selesai diunggah.";
      const wrongKind = "Berkas harus berupa PDF atau DOCX.";
      const cases: [string, Partial<StoredObject> | null, string][] = [
        [PDF_TYPE, null, notStored],
        [PDF_TYPE, { sizeBytes: 0 }, "Ukuran berkas tidak valid."],
        [PDF_TYPE, { sizeBytes: MAX_BYTES + 1 }, "Ukuran berkas melebihi 10 MB."],
        [
          PDF_TYPE,
          { lastModified: new Date(Date.now() - DAY_MS) },
          "Berkas ini sudah terlalu lama diunggah. Unggah berkasnya lagi.",
        ],
        [PDF_TYPE, { bytes: PNG_BYTES }, wrongKind],
        [DOCX_TYPE, { bytes: PDF_BYTES }, wrongKind],
        [DOCX_TYPE, { bytes: EMPTY_ZIP_BYTES }, wrongKind],
      ];
      for (const [mimeType, object, message] of cases) {
        const fileKey = await grantAndStore(staffLane, competitionId, mimeType, object ?? {});
        if (object === null) routeState.objects.delete(fileKey);

        const refused = await attach(staffLane, competitionId, {
          fileKey,
          fileName: "panduan",
        });

        const storedRows = await fileRowsOf(tx, competitionId);
        // One assertion, so a failure shows the answer and the stored rows together.
        expect({ status: refused.status, rows: storedRows.length }, message).toEqual({
          status: 400,
          rows: 0,
        });
        expect(refused.body.error.details.fields).toEqual(["fileKey"]);
        expect(refused.body.error.message).toBe(message);
      }
    });
  });

  it("an attach refuses a key of another repost, a bad name and a second attach", async () => {
    await inRollback(async (tx) => {
      await seedStaff(tx);
      const competitionId = await createDraft(staffLane);
      const otherId = await createDraft(staffLane);
      const foreignKey = await grantAndStore(staffLane, otherId);
      const fileKey = await grantAndStore(staffLane, competitionId);

      const foreign = await attach(staffLane, competitionId, {
        fileKey: foreignKey,
        fileName: "panduan.pdf",
      });

      expect(foreign.status).toBe(400);
      expect(foreign.body.error.details.fields).toEqual(["fileKey"]);
      expect(foreign.body.error.message).toBe("Berkas tidak cocok dengan repost ini.");
      for (const fileName of ["", "a".repeat(256), "panduan\nlomba.pdf"]) {
        const refused = await attach(staffLane, competitionId, { fileKey, fileName });
        expect(refused.status).toBe(400);
        expect(refused.body.error.details.fields).toEqual(["fileName"]);
        expect(refused.body.error.message).toBe("Nama berkas tidak valid.");
      }
      expect(await fileRowsOf(tx, competitionId)).toEqual([]);

      const first = await attach(staffLane, competitionId, { fileKey, fileName: "panduan.pdf" });
      const second = await attach(staffLane, competitionId, { fileKey, fileName: "panduan.pdf" });

      expect(first.status).toBe(201);
      expect(second.status).toBe(400);
      expect(second.body.error.details.fields).toEqual(["fileKey"]);
      expect(second.body.error.message).toBe("Berkas ini sudah dilampirkan.");
      expect(await fileRowsOf(tx, competitionId)).toHaveLength(1);
    });
  });

  it("a poster cannot attach a guidebook once staff removed a contact", async () => {
    await inRollback(async (tx) => {
      const posterId = await seedPoster(tx);
      const competitionId = await createDraft(manualLane);
      await publish(manualLane, competitionId);
      const [contact] = await contactRowsOf(tx, competitionId);
      if (!contact) throw new Error("No contact row");
      const fileKey = await grantAndStore(manualLane, competitionId);
      const requestId = await requestTakedown(competitionId, {
        scope: "own_contact_only",
        contactId: contact.id,
      });
      await seedStaff(tx);
      await decide(requestId, { action: "remove_contact", note: null });
      actAs(posterId, "candidate");
      vi.mocked(generatePresignedPutUrl).mockClear();

      const refused = await attach(manualLane, competitionId, {
        fileKey,
        fileName: "panduan.pdf",
      });
      const grantAskedAfter = await requestGrant(manualLane, competitionId);

      expect(refused.status).toBe(409);
      expect(refused.body.error.code).toBe("repost_field_locked");
      expect(refused.body.error.details.fields).toEqual(["guidebooks"]);
      expect(await fileRowsOf(tx, competitionId)).toEqual([]);
      expect(grantAskedAfter.status).toBe(409);
      expect(grantAskedAfter.body.error.code).toBe("repost_field_locked");
      expect(grantAskedAfter.body.error.details).toEqual({
        fields: ["guidebooks"],
        reason: "field_staff_only",
      });
      expect(generatePresignedPutUrl).not.toHaveBeenCalled();
    });
  });

  it("the guidebook of a published repost opens for a signed-in viewer", async () => {
    await inRollback(async (tx) => {
      await seedStaff(tx);
      const competitionId = await createDraft(staffLane);
      const pdf = await uploadGuidebook(staffLane, competitionId, PDF_TYPE, "panduan.pdf");
      const docx = await uploadGuidebook(staffLane, competitionId, DOCX_TYPE, "panduan.docx");
      expect((await saveNaming(tx, staffLane, competitionId, [pdf.id, docx.id])).status).toBe(200);
      await publish(staffLane, competitionId);
      signInViewer();

      for (const [file, contentType, disposition, fileName] of [
        [pdf, PDF_TYPE, "inline", "panduan.pdf"],
        [docx, DOCX_TYPE, "attachment", "panduan.docx"],
      ] as const) {
        routeState.presignGet.mockClear();

        const opened = await openGuidebook(competitionId, file.id);

        expect(opened.status).toBe(302);
        expect(opened.headers.get("Location")).toBe(signedAddressOf(file.fileKey));
        expect(opened.headers.get("Cache-Control")).toBe("private, no-store");
        expect(routeState.presignGet.mock.calls).toEqual([
          [
            file.fileKey,
            300,
            {
              responseContentType: contentType,
              responseContentDisposition: buildContentDisposition(disposition, fileName),
            },
          ],
        ]);
      }
    });
  });

  it("the guidebook stays closed", async () => {
    await inRollback(async (tx) => {
      await seedStaff(tx);
      const { competitionId, file } = await createPublishedWithGuidebook(tx, staffLane);
      const draft = await createDraftWithGuidebook(tx, staffLane);
      const takenDown = await createPublishedWithGuidebook(tx, staffLane);
      await takeDownAsStaff(takenDown.competitionId);
      const other = await createPublishedWithGuidebook(tx, staffLane);
      const unnamed = await uploadGuidebook(staffLane, competitionId);

      routeState.viewerSession = null;
      await expectClosed(competitionId, file.id);
      signInViewer({ suspendedAt: "2026-12-10T00:00:00.000Z" });
      await expectClosed(competitionId, file.id);
      signInViewer();
      await expectClosed(draft.competitionId, draft.file.id);
      await expectClosed(takenDown.competitionId, takenDown.file.id);
      await expectClosed(competitionId, other.file.id);
      await expectClosed(competitionId, unnamed.id);
      await expectClosed(competitionId, `${file.id}\u0000`);
      storeObject(file.fileKey, { bytes: PNG_BYTES });
      await expectClosed(competitionId, file.id);

      expect(routeState.presignGet).not.toHaveBeenCalled();
    });
  });

  it("a save deletes only the files its old cabang named and its new ones do not", async () => {
    await inRollback(async (tx) => {
      for (const [lane, seed] of [
        [staffLane, seedStaff],
        [manualLane, seedPoster],
      ] as const) {
        await seed(tx);
        const competitionId = await createDraft(lane);
        const first = await uploadGuidebook(lane, competitionId);
        const second = await uploadGuidebook(lane, competitionId);
        const third = await uploadGuidebook(lane, competitionId);
        expect((await saveNaming(tx, lane, competitionId, [first.id, second.id])).status).toBe(200);

        const saved = await saveNaming(tx, lane, competitionId, [first.id, null]);

        expect(saved.status).toBe(200);
        expect(await fileIdsOf(tx, competitionId)).toEqual([first.id, third.id].sort());
        expect(routeState.objects.has(first.fileKey)).toBe(true);
        expect(routeState.objects.has(third.fileKey)).toBe(true);
        expect(routeState.objects.has(second.fileKey)).toBe(false);
      }
    });
  });

  it("a save that fails deletes no file", async () => {
    await inRollback(async (tx) => {
      await seedStaff(tx);
      const competitionId = await createDraft(staffLane);
      const first = await uploadGuidebook(staffLane, competitionId);
      const second = await uploadGuidebook(staffLane, competitionId);
      const named = [first.id, second.id];
      expect((await saveNaming(tx, staffLane, competitionId, named)).status).toBe(200);
      await publish(staffLane, competitionId);

      const refused = await saveNaming(tx, staffLane, competitionId, [first.id, null], {
        registrationUrl: null,
      });

      expect(refused.status).toBe(400);
      expect(await fileIdsOf(tx, competitionId)).toEqual([...named].sort());
      expect(routeState.objects.has(first.fileKey)).toBe(true);
      expect(routeState.objects.has(second.fileKey)).toBe(true);
    });
  });

  it("a takedown on the organiser's request deletes the files", async () => {
    await inRollback(async (tx) => {
      const staffId = await seedStaff(tx);
      const direct = await createPublishedWithGuidebook(tx, staffLane);
      const converted = await createPublishedWithGuidebook(tx, staffLane);
      const directRequestId = await requestTakedown(direct.competitionId);
      const convertedRequestId = await requestTakedown(converted.competitionId);
      actAs(staffId, "platform_ops");
      await takeDownForReports(converted.competitionId);
      expect(await fileRowsOf(tx, converted.competitionId)).toHaveLength(1);

      await takeDownOnRequest(directRequestId);
      await takeDownOnRequest(convertedRequestId);

      signInViewer();
      for (const { competitionId, file } of [direct, converted]) {
        await expectNoFileLeft(tx, competitionId, [file.fileKey]);
        await expectClosed(competitionId, file.id);
      }
    });
  });

  it("a poster's own takedown deletes the files", async () => {
    await inRollback(async (tx) => {
      const posterId = await seedPoster(tx);
      const plain = await createPublishedWithGuidebook(tx, manualLane);
      const requested = await createPublishedWithGuidebook(tx, manualLane);
      await requestTakedown(requested.competitionId);
      actAs(posterId, "candidate");

      for (const { competitionId, file } of [plain, requested]) {
        await takeDownAsPoster(competitionId);
        await expectNoFileLeft(tx, competitionId, [file.fileKey]);
      }
    });
  });

  it("a deleted draft leaves no file", async () => {
    await inRollback(async (tx) => {
      for (const [lane, seed] of [
        [staffLane, seedStaff],
        [manualLane, seedPoster],
      ] as const) {
        await seed(tx);
        const { competitionId, file } = await createDraftWithGuidebook(tx, lane);

        const deleted = await reply(
          await lane.remove(jsonRequest("DELETE"), paramsOf(competitionId)),
        );

        expect(deleted.status).toBe(200);
        await expectNoFileLeft(tx, competitionId, [file.fileKey]);
      }
    });
  });

  it("an abandoned unnamed draft leaves no file", async () => {
    await inRollback(async (tx) => {
      await seedStaff(tx);
      const competitionId = await createDraft(staffLane, {});
      const file = await uploadGuidebook(staffLane, competitionId);
      // Planted directly: no route sets when a row last changed.
      await tx
        .update(schema.competitions)
        .set({ updatedAt: new Date(Date.now() - 2 * DAY_MS) })
        .where(eq(schema.competitions.id, competitionId));

      const outcome = await purgeAbandonedUnnamedRepostDrafts(tx, new Date());

      expect(outcome).toEqual({ draftsDeleted: 1, filesNotDeleted: 0 });
      await expectNoFileLeft(tx, competitionId, [file.fileKey]);
    });
  });

  it("an abandoned unnamed draft whose file delete fails is still deleted and the file is counted", async () => {
    await inRollback(async (tx) => {
      await seedStaff(tx);
      const competitionId = await createDraft(staffLane, {});
      const file = await uploadGuidebook(staffLane, competitionId);
      // Planted directly: no route sets when a row last changed.
      await tx
        .update(schema.competitions)
        .set({ updatedAt: new Date(Date.now() - 2 * DAY_MS) })
        .where(eq(schema.competitions.id, competitionId));
      routeState.deleteObject.mockRejectedValueOnce(new Error("r2_down"));

      const outcome = await purgeAbandonedUnnamedRepostDrafts(tx, new Date());

      expect(outcome).toEqual({ draftsDeleted: 1, filesNotDeleted: 1 });
      expect((await rowOf(tx, competitionId)).deletedAt).not.toBeNull();
      expect(await fileRowsOf(tx, competitionId)).toEqual([]);
      expect(routeState.objects.has(file.fileKey)).toBe(true);
    });
  });

  it("a takedown staff can restore keeps the file", async () => {
    await inRollback(async (tx) => {
      await seedStaff(tx);
      for (const takeDown of [takeDownAsStaff, takeDownForReports]) {
        const { competitionId, file } = await createPublishedWithGuidebook(tx, staffLane);
        signInViewer();

        await takeDown(competitionId);

        expect(await fileIdsOf(tx, competitionId)).toEqual([file.id]);
        expect(routeState.objects.has(file.fileKey)).toBe(true);
        expect((await namedFileIdsOf(tx, competitionId))[0]).toBe(file.id);
        await expectClosed(competitionId, file.id);

        const restored = await reply(
          await restoreRoute(jsonRequest("POST"), paramsOf(competitionId)),
        );

        expect(restored.status).toBe(200);
        expect((await openGuidebook(competitionId, file.id)).status).toBe(302);
      }
    });
  });

  it("a failed object delete does not undo the change", async () => {
    await inRollback(async (tx) => {
      const staffId = await seedStaff(tx);
      const { competitionId, file } = await createPublishedWithGuidebook(tx, staffLane);
      const requestId = await requestTakedown(competitionId);
      actAs(staffId, "platform_ops");
      routeState.deleteObject.mockRejectedValueOnce(new Error("r2_down"));

      await takeDownOnRequest(requestId);

      expect((await rowOf(tx, competitionId)).takenDownAt).not.toBeNull();
      expect(await fileRowsOf(tx, competitionId)).toEqual([]);
      expect(errorLog).toHaveBeenCalledWith("repost.guidebook.object-delete-failed", {
        competitionId,
        r2Key: file.fileKey,
        error: "r2_down",
      });
    });
  });
});
