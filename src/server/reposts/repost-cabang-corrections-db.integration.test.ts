// @vitest-environment node

// The corrections staff make on each cabang when they remove a contact, through the real route
// handlers against real rows. The session and the connection are staged per request, and storage is
// replaced by a map where it is imported, so no request leaves the test. Every test runs in a
// transaction that is rolled back. A row is written directly only for the accounts, for the write an
// old version of the site makes and for a prize text the save would refuse, and each such place
// says so.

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
import {
  asSentByRepostForm,
  plantUnmovedRepost,
  requestCabangOf,
  type UnmovedCabangAmounts,
  type UnmovedRepostValues,
} from "@/server/testing/repost-cabang-seed";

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
  getCurrentSession: async () => null,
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

import { formatRupiah } from "@/lib/finance/payment-display";
import { toRepostFormValues } from "@/components/reposts/repost-edit-form-values";
import { toRepostCabangValues } from "@/components/reposts/repost-form-initial-values";
import {
  toRepostCabangRequest,
  toRepostRequestBody,
} from "@/components/reposts/repost-form-values";
import { POST as manualCreateRoute } from "@/app/api/v1/reposts/route";
import { PATCH as manualPatchRoute } from "@/app/api/v1/reposts/[competitionId]/route";
import { POST as manualPublishRoute } from "@/app/api/v1/reposts/[competitionId]/publish/route";
import { POST as manualGuidebookUploadRoute } from "@/app/api/v1/reposts/[competitionId]/guidebook-upload-url/route";
import { POST as manualGuidebookAttachRoute } from "@/app/api/v1/reposts/[competitionId]/guidebook-files/route";
import { POST as staffCreateRoute } from "@/app/api/platform-ops/reposts/route";
import { PATCH as staffPatchRoute } from "@/app/api/platform-ops/reposts/[competitionId]/route";
import { POST as staffPublishRoute } from "@/app/api/platform-ops/reposts/[competitionId]/publish/route";
import { POST as staffGuidebookUploadRoute } from "@/app/api/platform-ops/reposts/[competitionId]/guidebook-upload-url/route";
import { POST as staffGuidebookAttachRoute } from "@/app/api/platform-ops/reposts/[competitionId]/guidebook-files/route";
import { POST as requestTakedownRoute } from "@/app/api/v1/reposts/[competitionId]/takedown-requests/route";
import { GET as queueRoute } from "@/app/api/platform-ops/reposts/takedown-requests/route";
import { POST as decideRoute } from "@/app/api/platform-ops/reposts/takedown-requests/[requestId]/route";
import { viewRepostCabang } from "@/server/reposts/repost-cabang-view";
import { loadRepostCategories } from "@/server/reposts/repost-category-store";
import { loadRepostGuidebooks } from "@/server/reposts/repost-guidebook-list";
import { getManualRepostDetail } from "@/server/reposts/repost-manual-service";
import { REPOST_MODERATION_AUDIT_EVENTS } from "@/server/reposts/repost-moderation-service";

const DAY_MS = 24 * 60 * 60 * 1000;
const PDF_TYPE = "application/pdf";
const PDF_BYTES = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37]);
const GENERAL_DESCRIPTION = "Deskripsi umum lomba lama.";
const UNKNOWN_CABANG_MESSAGE =
  "Cabang tidak ditemukan di repost ini. Muat ulang halaman lalu coba lagi.";
const INVALID_CORRECTION_MESSAGE = "Koreksi tidak valid.";
const STALE_PAGE_MESSAGE = "Halaman ini sudah berubah. Muat ulang halaman lalu coba lagi.";
const PRIZE_CONTACT_MESSAGE =
  "Baris hadiah tidak boleh berisi tautan, nama akun, atau nomor telepon.";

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
  routeState.objects.clear();
  routeState.windowCounts.clear();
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

const cabangIdsOf = async (tx: Database, competitionId: string): Promise<string[]> =>
  (await cabangRowsOf(tx, competitionId)).map((row) => row.id);

const viewOf = async (tx: Database, competitionId: string) => {
  const row = await rowOf(tx, competitionId);
  const stored = await loadRepostCategories(tx, competitionId);
  return viewRepostCabang(row, stored);
};

const contactRowsOf = (tx: Database, competitionId: string) =>
  tx
    .select()
    .from(schema.competitionContacts)
    .where(eq(schema.competitionContacts.competitionId, competitionId))
    .orderBy(asc(schema.competitionContacts.sortOrder));

const fileRowsOf = (tx: Database, competitionId: string) =>
  tx
    .select()
    .from(schema.repostGuidebookFiles)
    .where(eq(schema.repostGuidebookFiles.competitionId, competitionId));

const requestStatusOf = async (tx: Database, requestId: string): Promise<string | undefined> => {
  const [row] = await tx
    .select({ status: schema.repostTakedownRequests.status })
    .from(schema.repostTakedownRequests)
    .where(eq(schema.repostTakedownRequests.id, requestId));
  return row?.status;
};

const decisionAuditRowsOf = (tx: Database, competitionId: string) =>
  tx
    .select()
    .from(schema.platformOpsAuditLogs)
    .where(
      and(
        eq(
          schema.platformOpsAuditLogs.eventType,
          REPOST_MODERATION_AUDIT_EVENTS.takedownRequestDecided,
        ),
        sql`${schema.platformOpsAuditLogs.metadata}->>'competitionId' = ${competitionId}`,
      ),
    );

// ── Calls through the real handlers ──────────────────────────────────────────────────────────

type QueueCabang = {
  description: string | null;
  registrationUrl: string | null;
  registrationInstructions: string | null;
  prizes: unknown[];
};

type QueueContent = { categories: QueueCabang[]; guidebooks: unknown[] };

type ReplyBody = {
  id: string;
  repost: { id: string };
  error: { code: string; message: string; details: { fields: string[] } };
  fileKey: string;
  file: { id: string };
  queue: { requests: { id: string; repostContent: QueueContent | null }[] };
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
  guidebookUpload: Route;
  guidebookAttach: Route;
};

const staffLane: Lane = {
  create: staffCreateRoute,
  patch: staffPatchRoute,
  publish: staffPublishRoute,
  guidebookUpload: staffGuidebookUploadRoute,
  guidebookAttach: staffGuidebookAttachRoute,
};

const manualLane: Lane = {
  create: manualCreateRoute,
  patch: manualPatchRoute,
  publish: manualPublishRoute,
  guidebookUpload: manualGuidebookUploadRoute,
  guidebookAttach: manualGuidebookAttachRoute,
};

// ── Complete reposts, written through the create, save and publish routes ─────────────────────

type Body = Record<string, unknown>;

const futureDate = (days: number): string =>
  new Date(Date.now() + days * DAY_MS).toISOString().slice(0, 10);

const freshSignUpUrl = (): string => `https://lomba.example/daftar/${freshPart()}`;

const movedCabang = (title: string, overrides: Body = {}): Body => ({
  title,
  registrationEnd: { date: futureDate(20), time: null },
  audience: ["umum"],
  mode: "individual",
  feeState: "free",
  topics: ["design"],
  registrationUrl: freshSignUpUrl(),
  guidebookFileId: null,
  ...overrides,
});

const lombaFields = (categories: Body[], overrides: Body = {}): Body => ({
  title: `Lomba Uji Koreksi ${freshPart()}`,
  organizerDisplayName: "Himpunan Uji",
  organizerWebsiteUrl: "https://himpunan.example",
  sourcePlatform: "instagram",
  sourceAccount: "@himpunanuji",
  originalPostUrl: `https://instagram.com/p/${freshPart()}`,
  contacts: [
    { name: "Sari Panitia", phone: "081234567890", roleLabel: "Humas" },
    { name: "Budi Panitia", phone: "081298765432", roleLabel: "Ketua" },
  ],
  categories,
  ...overrides,
});

const GUIDEBOOK_ONE = {
  name: "Cabang Satu",
  url: "https://lomba.example/panduan/satu",
  fileId: null,
};
const GUIDEBOOK_TWO = {
  name: "Cabang Dua",
  url: "https://lomba.example/panduan/dua",
  fileId: null,
};

const movedFields = (): Body => {
  const cabang = [
    movedCabang("Cabang Satu", {
      description: "Deskripsi cabang satu.",
      eventStartDate: futureDate(30),
      eventEndDate: futureDate(31),
      location: "offline",
      locationCity: "Bandung",
      prizes: [
        { title: "Juara 1", description: "Piala emas" },
        { title: "Juara 2", description: "Piala perak" },
      ],
    }),
    movedCabang("Cabang Dua", {
      description: "Deskripsi cabang dua.",
      eventStartDate: futureDate(32),
      eventEndDate: futureDate(33),
      location: "hybrid",
      locationCity: "Surabaya",
      prizes: [
        { title: "Favorit", description: "Sertifikat" },
        { title: "Peserta", description: "Kaus" },
      ],
    }),
  ];
  return lombaFields(cabang, { guidebooks: [GUIDEBOOK_ONE, GUIDEBOOK_TWO] });
};

const createDraft = async (lane: Lane, fields: Body): Promise<string> => {
  const created = await reply(await lane.create(jsonRequest("POST", fields)));
  expect(created.status).toBe(201);
  return created.body.repost.id;
};

const publish = async (lane: Lane, competitionId: string): Promise<void> => {
  const published = await reply(await lane.publish(jsonRequest("POST"), paramsOf(competitionId)));
  expect(published.status).toBe(200);
};

const createPublished = async (lane: Lane, fields: Body): Promise<string> => {
  const competitionId = await createDraft(lane, fields);
  await publish(lane, competitionId);
  return competitionId;
};

const patch = async (lane: Lane, competitionId: string, body: Body): Promise<Reply> =>
  reply(await lane.patch(jsonRequest("PATCH", body), paramsOf(competitionId)));

// Saves every cabang as it is stored, with the changes each position is given here.
const saveChanging = async (
  tx: Database,
  lane: Lane,
  competitionId: string,
  changes: Record<number, Body>,
): Promise<Reply> => {
  const stored = await viewOf(tx, competitionId);
  const categories = stored.map((cabang, position) => ({
    ...requestCabangOf(cabang),
    // The page sends the guidebooks in the list of the repost and none on a cabang.
    guidebookUrl: null,
    guidebookFileId: null,
    ...changes[position],
  }));
  return patch(lane, competitionId, { categories });
};

type Uploaded = { id: string; fileKey: string };

// Asks for an address, puts an object under the key as a browser upload does and attaches it.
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

// ── The request and the decision ─────────────────────────────────────────────────────────────

type ContactRequest = { competitionId: string; requestId: string; contactId: string };

// Asks for the first contact to be removed and leaves the session on a staff member.
const requestContactRemoval = async (
  tx: Database,
  competitionId: string,
): Promise<ContactRequest> => {
  const [contact] = await contactRowsOf(tx, competitionId);
  if (!contact) throw new Error("No contact row");
  const stored = await reply(
    await requestTakedownRoute(
      jsonRequest(
        "POST",
        {
          requesterEmail: "sari@contoh.test",
          reason: "Nomor saya tidak boleh tampil.",
          scope: "own_contact_only",
          contactId: contact.id,
        },
        { "x-forwarded-for": "198.51.100.9" },
      ),
      paramsOf(competitionId),
    ),
  );
  expect(stored.status).toBe(201);
  await seedStaff(tx);
  return { competitionId, requestId: stored.body.id, contactId: contact.id };
};

const decide = async (requestId: string, body: Body): Promise<Reply> =>
  reply(await decideRoute(jsonRequest("POST", body), { params: Promise.resolve({ requestId }) }));

const removeContact = (requestId: string, categories?: unknown): Promise<Reply> =>
  decide(requestId, {
    action: "remove_contact",
    ...(categories === undefined ? {} : { categories }),
  });

const publishedRequest = async (tx: Database, fields: Body): Promise<ContactRequest> => {
  await seedStaff(tx);
  const competitionId = await createPublished(staffLane, fields);
  return requestContactRemoval(tx, competitionId);
};

// A published repost whose link, dates, place and description stand on its row.
const unmovedRequest = async (
  tx: Database,
  fields: Body,
  values: UnmovedRepostValues,
  amounts: UnmovedCabangAmounts[] = [],
): Promise<ContactRequest> => {
  await seedStaff(tx);
  const competitionId = await createPublished(staffLane, fields);
  await plantUnmovedRepost(tx, competitionId, values, amounts);
  return requestContactRemoval(tx, competitionId);
};

const refusalOf = ({ status, body }: Reply) => ({
  status,
  message: body.error?.message,
  fields: body.error?.details.fields,
});

const listedContent = async (requestId: string): Promise<QueueContent> => {
  const queue = await reply(
    await queueRoute(
      new Request("https://lombakita.test/api/platform-ops/reposts/takedown-requests"),
    ),
  );
  expect(queue.status).toBe(200);
  expect(JSON.stringify(queue.body)).not.toContain("repost-guidebooks/");
  const listed = queue.body.queue.requests.find((request) => request.id === requestId);
  if (!listed?.repostContent) throw new Error("The request is not listed");
  return listed.repostContent;
};

describe.skipIf(skipWithoutDatabase)(
  "staff corrections of the cabang of a repost, real database",
  () => {
    it("a contact removal corrects one cabang and leaves the other as it was", async () => {
      await inRollback(async (tx) => {
        const request = await publishedRequest(tx, movedFields());
        const before = await viewOf(tx, request.competitionId);
        const [, secondId] = await cabangIdsOf(tx, request.competitionId);
        const correction = {
          description: "Deskripsi yang sudah dikoreksi.",
          prizes: [{ title: "Peserta", description: "Kaus panitia" }],
        };
        const removedLink = "https://lomba.example/panduan/dua";

        const decided = await decide(request.requestId, {
          action: "remove_contact",
          categories: { [secondId!]: correction },
          guidebooks: [{ url: removedLink, remove: true }],
        });

        expect(decided.status).toBe(200);
        const after = await viewOf(tx, request.competitionId);
        expect(after[0]).toEqual({ ...before[0], guidebookUrl: null });
        expect(after[1]).toEqual({ ...before[1], ...correction, guidebookUrl: null });
        expect(await loadRepostGuidebooks(tx, request.competitionId)).toEqual([
          { name: "Cabang Satu", url: "https://lomba.example/panduan/satu", fileId: null },
        ]);
        const contacts = await contactRowsOf(tx, request.competitionId);
        expect(contacts.map((contact) => contact.id)).not.toContain(request.contactId);
        expect(contacts).toHaveLength(1);
        const [audit] = await decisionAuditRowsOf(tx, request.competitionId);
        expect(audit?.metadata).toMatchObject({
          cabangFields: ["description", "prizes"],
          guidebookListChanged: true,
        });
        const metadataText = JSON.stringify(audit?.metadata);
        for (const typed of [correction.description, removedLink, "Peserta", "Kaus panitia"]) {
          expect(metadataText).not.toContain(typed);
        }
      });
    });

    it("a contact removal moves an old listing and empties its general text", async () => {
      await inRollback(async (tx) => {
        const guidebookUrl = "https://lomba.example/panduan/umum";
        const request = await unmovedRequest(
          tx,
          lombaFields([
            movedCabang("Cabang Satu", { description: "Deskripsi cabang satu." }),
            movedCabang("Cabang Dua", { description: "Deskripsi cabang dua." }),
            movedCabang("Cabang Tiga"),
          ]),
          {
            registrationUrl: freshSignUpUrl(),
            guidebookUrl,
            description: GENERAL_DESCRIPTION,
          },
        );
        expect((await rowOf(tx, request.competitionId)).cabangFieldsMovedAt).toBeNull();

        const decided = await removeContact(request.requestId);

        expect(decided.status).toBe(200);
        const row = await rowOf(tx, request.competitionId);
        expect(row.cabangFieldsMovedAt).not.toBeNull();
        expect(row.description).toBe("");
        expect(row.guidebookUrl).toBeNull();
        const cabang = await cabangRowsOf(tx, request.competitionId);
        expect(cabang.map((entry) => entry.description)).toEqual([
          "Deskripsi cabang satu.",
          "Deskripsi cabang dua.",
          GENERAL_DESCRIPTION,
        ]);
        expect(cabang.map((entry) => entry.guidebookUrl)).toEqual([null, null, null]);
        expect(await loadRepostGuidebooks(tx, request.competitionId)).toEqual([
          { name: "Dokumen lomba", url: guidebookUrl, fileId: null },
        ]);
        await tx.execute(sql`set constraints all immediate`);
      });
    });

    it("a removed number does not come back when an old version saves the repost", async () => {
      await inRollback(async (tx) => {
        const request = await unmovedRequest(
          tx,
          lombaFields([movedCabang("Cabang Satu"), movedCabang("Cabang Dua")]),
          {
            registrationUrl: freshSignUpUrl(),
            guidebookUrl: "https://example.test/panduan-081234567890",
            description: "Hubungi panitia di 081234567890.",
          },
        );
        const corrections = Object.fromEntries(
          (await cabangIdsOf(tx, request.competitionId)).map((id) => [id, { description: "" }]),
        );

        const decided = await decide(request.requestId, {
          action: "remove_contact",
          categories: corrections,
          guidebooks: [{ url: "https://example.test/panduan-081234567890", remove: true }],
        });

        expect(decided.status).toBe(200);
        // Planted directly: an old version of the site writes the sign-up link and its key on the row.
        const oldUrl = freshSignUpUrl();
        await tx
          .update(schema.competitions)
          .set({ registrationUrl: oldUrl, registrationUrlKey: oldUrl.replace("https://", "") })
          .where(eq(schema.competitions.id, request.competitionId));
        expect((await rowOf(tx, request.competitionId)).cabangFieldsMovedAt).toBeNull();
        const shown = await viewOf(tx, request.competitionId);
        expect(shown).toHaveLength(2);
        expect(JSON.stringify(shown)).not.toContain("081234567890");
        expect(await loadRepostGuidebooks(tx, request.competitionId)).toEqual([]);
      });
    });

    it("a contact removal deletes the guidebook file of the cabang it corrects", async () => {
      await inRollback(async (tx) => {
        await seedStaff(tx);
        const competitionId = await createDraft(staffLane, movedFields());
        const kept = await uploadGuidebook(staffLane, competitionId);
        const removed = await uploadGuidebook(staffLane, competitionId);
        const named = await patch(staffLane, competitionId, {
          guidebooks: [
            { name: "Cabang Satu", fileId: kept.id },
            { name: "Cabang Dua", fileId: removed.id },
          ],
        });
        expect(named.status).toBe(200);
        await publish(staffLane, competitionId);
        const request = await requestContactRemoval(tx, competitionId);

        const decided = await decide(request.requestId, {
          action: "remove_contact",
          guidebooks: [{ fileId: removed.id, remove: true }],
        });

        expect(decided.status).toBe(200);
        const listed = await loadRepostGuidebooks(tx, competitionId);
        expect(listed.flatMap(({ fileId }) => (fileId === null ? [] : [fileId]))).toEqual([
          kept.id,
        ]);
        expect((await fileRowsOf(tx, competitionId)).map((file) => file.id)).toEqual([kept.id]);
        expect(routeState.objects.has(removed.fileKey)).toBe(false);
        expect(routeState.objects.has(kept.fileKey)).toBe(true);
      });
    });

    it("a live cabang keeps a link or a text", async () => {
      await inRollback(async (tx) => {
        await seedStaff(tx);
        const competitionId = await createDraft(
          staffLane,
          lombaFields([movedCabang("Cabang Satu"), movedCabang("Cabang Dua")]),
        );
        const file = await uploadGuidebook(staffLane, competitionId);
        const listed = await patch(staffLane, competitionId, {
          guidebooks: [{ name: "Cabang Dua", fileId: file.id }],
        });
        expect(listed.status).toBe(200);
        const named = await saveChanging(tx, staffLane, competitionId, {
          1: { registrationUrl: null, registrationInstructions: "Daftar lewat panitia." },
        });
        expect(named.status).toBe(200);
        await publish(staffLane, competitionId);
        const request = await requestContactRemoval(tx, competitionId);
        const [, secondId] = await cabangIdsOf(tx, competitionId);

        const removedFile = [{ fileId: file.id, remove: true }];
        const refused = await decide(request.requestId, {
          action: "remove_contact",
          categories: { [secondId!]: { registrationInstructions: null } },
          guidebooks: removedFile,
        });

        expect(refused.body.error.code).toBe("repost_cabang_link_required");
        expect(refusalOf(refused)).toEqual({
          status: 409,
          message:
            'Cabang "Cabang Dua" tidak punya tautan pendaftaran atau cara/ketentuan mendaftar lagi. Isi cara/ketentuan mendaftar, atau turunkan repost ini.',
          fields: ["categories.1.registrationInstructions"],
        });
        expect(await contactRowsOf(tx, competitionId)).toHaveLength(2);
        expect(await fileRowsOf(tx, competitionId)).toHaveLength(1);
        expect(routeState.objects.has(file.fileKey)).toBe(true);
        expect(await requestStatusOf(tx, request.requestId)).toBe("open");

        const accepted = await decide(request.requestId, {
          action: "remove_contact",
          categories: {
            [secondId!]: { registrationInstructions: "Daftar lewat panitia sekolah." },
          },
          guidebooks: removedFile,
        });

        expect(accepted.status).toBe(200);
      });
    });

    it("a correction names a cabang of this repost", async () => {
      await inRollback(async (tx) => {
        await seedStaff(tx);
        const otherId = await createPublished(staffLane, movedFields());
        const request = await publishedRequest(tx, movedFields());
        const [otherCabangId] = await cabangIdsOf(tx, otherId);
        const storedOf = async (competitionId: string) => ({
          cabang: await cabangRowsOf(tx, competitionId),
          contacts: await contactRowsOf(tx, competitionId),
        });
        const before = [await storedOf(request.competitionId), await storedOf(otherId)];

        const refused = await removeContact(request.requestId, {
          [otherCabangId!]: { description: "Deskripsi milik repost lain." },
        });

        expect(refusalOf(refused)).toEqual({
          status: 400,
          message: UNKNOWN_CABANG_MESSAGE,
          fields: ["categories"],
        });
        expect([await storedOf(request.competitionId), await storedOf(otherId)]).toEqual(before);
      });
    });

    it("a correction of the wrong shape is refused", async () => {
      await inRollback(async (tx) => {
        const request = await publishedRequest(tx, movedFields());
        const [firstId] = await cabangIdsOf(tx, request.competitionId);
        const wrongShapes: unknown[] = [
          "Deskripsi baru",
          { [firstId!]: "Deskripsi baru" },
          { [firstId!]: { title: "Judul baru" } },
          { [firstId!]: { feeState: "free" } },
        ];

        for (const categories of wrongShapes) {
          const refused = await removeContact(request.requestId, categories);
          expect(refusalOf(refused), JSON.stringify(categories)).toEqual({
            status: 400,
            message: INVALID_CORRECTION_MESSAGE,
            fields: ["categories"],
          });
        }

        const refused = await removeContact(request.requestId, { [firstId!]: { description: 5 } });
        const saved = await saveChanging(tx, staffLane, request.competitionId, {
          0: { description: 5 },
        });

        expect(refused.status).toBe(400);
        expect(refusalOf(refused)).toEqual(refusalOf(saved));
      });
    });

    it("the keys of the old page are refused", async () => {
      await inRollback(async (tx) => {
        const request = await publishedRequest(tx, movedFields());
        const [firstId] = await cabangIdsOf(tx, request.competitionId);
        const oldKeys: Body[] = [
          { description: "Deskripsi lama." },
          { categoryDescriptions: {} },
          { registrationUrl: freshSignUpUrl() },
          { categories: { [firstId!]: { guidebookUrl: "https://lomba.example/panduan/baru" } } },
          { categories: { [firstId!]: { removeGuidebookFile: true } } },
        ];

        for (const oldKey of oldKeys) {
          const refused = await decide(request.requestId, { action: "remove_contact", ...oldKey });
          expect(refusalOf(refused), JSON.stringify(oldKey)).toEqual({
            status: 400,
            message: STALE_PAGE_MESSAGE,
            fields: ["categories"],
          });
        }
        expect(await contactRowsOf(tx, request.competitionId)).toHaveLength(2);
      });
    });

    it("a corrected text keeps the limits of the save", async () => {
      await inRollback(async (tx) => {
        const request = await publishedRequest(tx, movedFields());
        const [, secondId] = await cabangIdsOf(tx, request.competitionId);

        const tooLong = await removeContact(request.requestId, {
          [secondId!]: { description: "a".repeat(2001) },
        });
        const withPhone = await removeContact(request.requestId, {
          [secondId!]: { prizes: [{ title: "Juara 1", description: "Hubungi 0812-3456-7890" }] },
        });
        const atLimit = await removeContact(request.requestId, {
          [secondId!]: { description: "a".repeat(2000) },
        });

        expect(tooLong.status).toBe(400);
        expect(tooLong.body.error.details.fields).toEqual(["categories.1.description"]);
        expect(refusalOf(withPhone)).toEqual({
          status: 400,
          message: PRIZE_CONTACT_MESSAGE,
          fields: ["categories.1.prizes.0.description"],
        });
        expect(atLimit.status).toBe(200);
      });
    });

    it("a value staff did not correct is not read again", async () => {
      await inRollback(async (tx) => {
        const request = await publishedRequest(tx, movedFields());
        const [firstId, secondId] = await cabangIdsOf(tx, request.competitionId);
        // Planted directly: a prize text the save would refuse.
        await tx
          .update(schema.competitionPrizes)
          .set({ description: "Hubungi 0812-3456-7890" })
          .where(eq(schema.competitionPrizes.categoryId, firstId!));

        const decided = await removeContact(request.requestId, {
          [secondId!]: { description: "Deskripsi yang sudah dikoreksi." },
        });

        expect(decided.status).toBe(200);
      });
    });

    it("the poster cannot change what staff may have removed", async () => {
      await inRollback(async (tx) => {
        const posterId = await seedPoster(tx);
        const competitionId = await createDraft(manualLane, movedFields());
        const file = await uploadGuidebook(manualLane, competitionId);
        const fileEntry = { name: "Panduan berkas", fileId: file.id };
        const named = await patch(manualLane, competitionId, {
          guidebooks: [GUIDEBOOK_ONE, fileEntry],
        });
        expect(named.status).toBe(200);
        await publish(manualLane, competitionId);
        const request = await requestContactRemoval(tx, competitionId);
        expect((await removeContact(request.requestId)).status).toBe(200);
        actAs(posterId, "candidate");
        const changes: [Body, string][] = [
          [{ description: "Deskripsi diubah pengunggah." }, "categoryDescriptions"],
          [{ prizes: [{ title: "Juara 1", description: "Diubah" }] }, "categoryPrizes"],
        ];
        const newList = await patch(manualLane, competitionId, {
          guidebooks: [{ name: "Panduan baru", url: "https://lomba.example/panduan/baru" }],
        });
        expect(newList.body.error.details.fields).toEqual(["guidebooks"]);

        for (const [change, lockedName] of changes) {
          const refused = await saveChanging(tx, manualLane, competitionId, { 0: change });
          expect(refused.status, lockedName).toBe(409);
          expect(refused.body.error.code, lockedName).toBe("repost_field_locked");
          expect(refused.body.error.details.fields).toEqual([lockedName]);
        }
        const newSignUpLink = await saveChanging(tx, manualLane, competitionId, {
          1: { registrationUrl: freshSignUpUrl() },
        });

        expect(newSignUpLink.status).toBe(200);
      });
    });

    it("the queue shows what each cabang holds", async () => {
      await inRollback(async (tx) => {
        const registrationUrl = freshSignUpUrl();
        const oldRequest = await unmovedRequest(
          tx,
          lombaFields([
            movedCabang("Cabang Satu", { description: "Deskripsi cabang satu." }),
            movedCabang("Cabang Dua"),
          ]),
          { registrationUrl, description: GENERAL_DESCRIPTION },
          [{ prizeFirstAmount: 1000000, prizeTotalAmount: 5000000 }],
        );
        await seedStaff(tx);
        const movedId = await createDraft(staffLane, movedFields());
        const file = await uploadGuidebook(staffLane, movedId);
        const named = await patch(staffLane, movedId, {
          guidebooks: [GUIDEBOOK_ONE, { name: "Cabang Satu", fileId: file.id }, GUIDEBOOK_TWO],
        });
        expect(named.status).toBe(200);
        await publish(staffLane, movedId);
        const movedRequest = await requestContactRemoval(tx, movedId);
        const [fileRow] = await fileRowsOf(tx, movedId);
        const stored = await viewOf(tx, movedId);

        const oldListed = (await listedContent(oldRequest.requestId)).categories;
        const movedContent = await listedContent(movedRequest.requestId);
        const movedListed = movedContent.categories;

        expect(oldListed.map((cabang) => cabang.description)).toEqual([
          "Deskripsi cabang satu.",
          GENERAL_DESCRIPTION,
        ]);
        expect(oldListed.map((cabang) => cabang.registrationUrl)).toEqual([
          registrationUrl,
          registrationUrl,
        ]);
        expect(oldListed[0]?.prizes).toEqual([
          { title: "Juara 1", description: formatRupiah(1000000, "IDR") },
          { title: "Total hadiah", description: formatRupiah(5000000, "IDR") },
        ]);
        expect(movedListed[0]).toMatchObject({
          title: "Cabang Satu",
          description: stored[0]?.description,
          registrationUrl: stored[0]?.registrationUrl,
          registrationInstructions: null,
          prizes: stored[0]?.prizes,
        });
        expect(movedContent.guidebooks).toEqual([
          { name: "Cabang Satu", url: "https://lomba.example/panduan/satu", file: null },
          {
            name: "Cabang Satu",
            url: null,
            file: {
              id: file.id,
              fileName: "panduan.pdf",
              uploadedAt: fileRow?.uploadedAt.toISOString(),
              openPath: `/api/v1/competitions/${movedId}/guidebook/${file.id}`,
            },
          },
          { name: "Cabang Dua", url: "https://lomba.example/panduan/dua", file: null },
        ]);
      });
    });

    it("staff take out a guidebook of the list and rename one", async () => {
      await inRollback(async (tx) => {
        const request = await publishedRequest(tx, movedFields());
        const oldValueOfSecond = "https://lomba.example/panduan/dua";

        const decided = await decide(request.requestId, {
          action: "remove_contact",
          guidebooks: [
            { url: oldValueOfSecond, remove: true },
            { url: "https://lomba.example/panduan/satu", name: "Pan\u3164duan resmi\u200B" },
          ],
        });

        expect(decided.status).toBe(200);
        expect(await loadRepostGuidebooks(tx, request.competitionId)).toEqual([
          { name: "Panduan resmi", url: "https://lomba.example/panduan/satu", fileId: null },
        ]);
        const cabang = await cabangRowsOf(tx, request.competitionId);
        expect(cabang.map((entry) => entry.guidebookUrl)).toEqual([null, null]);
        const [audit] = await decisionAuditRowsOf(tx, request.competitionId);
        expect(audit?.metadata).toMatchObject({ cabangFields: [], guidebookListChanged: true });
        expect(JSON.stringify(audit?.metadata)).not.toContain("Panduan resmi");
      });
    });

    it("an empty guidebook name is stored as the unnamed one, and an unknown entry is refused", async () => {
      await inRollback(async (tx) => {
        const request = await publishedRequest(tx, movedFields());
        const unknown = await decide(request.requestId, {
          action: "remove_contact",
          guidebooks: [{ url: "https://lomba.example/panduan/lain", remove: true }],
        });

        const renamed = await decide(request.requestId, {
          action: "remove_contact",
          guidebooks: [{ url: "https://lomba.example/panduan/satu", name: "" }],
        });

        expect(refusalOf(unknown)).toEqual({
          status: 400,
          message:
            "Dokumen lomba tidak ditemukan di repost ini. Muat ulang halaman lalu coba lagi.",
          fields: ["guidebooks"],
        });
        expect(renamed.status).toBe(200);
        const [first] = await loadRepostGuidebooks(tx, request.competitionId);
        expect(first?.name).toBe("Dokumen lomba");
      });
    });

    it("a contact removal empties a chat link and the poster cannot set it again", async () => {
      await inRollback(async (tx) => {
        const chatLink = "https://wa.me/6281234567890";
        const posterId = await seedPoster(tx);
        const competitionId = await createPublished(
          manualLane,
          lombaFields([movedCabang("Cabang Satu", { registrationUrl: chatLink })]),
        );
        const request = await requestContactRemoval(tx, competitionId);
        const [cabangId] = await cabangIdsOf(tx, competitionId);

        const decided = await removeContact(request.requestId, {
          [cabangId!]: {
            registrationUrl: null,
            registrationInstructions: "Daftar lewat panitia sekolah.",
          },
        });
        const [removed] = await cabangRowsOf(tx, competitionId);
        actAs(posterId, "candidate");
        const again = await saveChanging(tx, manualLane, competitionId, {
          0: { registrationUrl: chatLink },
        });

        expect(decided.status).toBe(200);
        expect(removed?.registrationUrl).toBeNull();
        expect(again.status).toBe(409);
        expect(again.body.error.code).toBe("repost_field_locked");
        expect(again.body.error.details.fields).toEqual(["categoryRegistrationUrls"]);
      });
    });

    it("taking out the last guidebook of a cabang names the way out", async () => {
      await inRollback(async (tx) => {
        const url = "https://lomba.example/panduan/satu";
        await seedStaff(tx);
        const competitionId = await createPublished(
          staffLane,
          lombaFields([movedCabang("Cabang Satu")], {
            guidebooks: [{ name: "Panduan", url, fileId: null }],
          }),
        );
        // Planted directly: a cabang whose only way is the guidebook list, as an old listing has it.
        await tx
          .update(schema.competitionCategories)
          .set({ registrationUrl: null, registrationUrlKey: null })
          .where(eq(schema.competitionCategories.competitionId, competitionId));
        const request = await requestContactRemoval(tx, competitionId);

        const refused = await decide(request.requestId, {
          action: "remove_contact",
          guidebooks: [{ url, remove: true }],
        });

        expect(refusalOf(refused)).toEqual({
          status: 409,
          message:
            'Cabang "Cabang Satu" tidak punya tautan pendaftaran atau cara/ketentuan mendaftar lagi. Isi cara/ketentuan mendaftar, atau turunkan repost ini.',
          fields: ["categories.0.registrationInstructions"],
        });
        expect(await loadRepostGuidebooks(tx, competitionId)).toHaveLength(1);
        expect(await requestStatusOf(tx, request.requestId)).toBe("open");
      });
    });

    it("a chat link in another spelling cannot come back after a contact removal", async () => {
      await inRollback(async (tx) => {
        const posterId = await seedPoster(tx);
        const competitionId = await createPublished(
          manualLane,
          lombaFields([
            movedCabang("Cabang Satu", { registrationUrl: "https://wa.me/6281234567890" }),
          ]),
        );
        const request = await requestContactRemoval(tx, competitionId);
        const [cabangId] = await cabangIdsOf(tx, competitionId);
        const decided = await removeContact(request.requestId, {
          [cabangId!]: {
            registrationUrl: null,
            registrationInstructions: "Daftar lewat panitia sekolah.",
          },
        });
        actAs(posterId, "candidate");
        const spellings = [
          "https://wa.me/c/6281234567890",
          "https://api.whatsapp.com/send/6281234567890",
          "https://wa.me/6281234567890&text=Halo",
          "https://t.me/+6281234567890",
        ];

        expect(decided.status).toBe(200);
        for (const registrationUrl of spellings) {
          const again = await saveChanging(tx, manualLane, competitionId, {
            0: { registrationUrl },
          });
          expect(again.status, registrationUrl).toBe(409);
          expect(again.body.error.details.fields).toEqual(["categoryRegistrationUrls"]);
        }
        const [kept] = await cabangRowsOf(tx, competitionId);
        expect(kept?.registrationUrl).toBeNull();
      });
    });

    it("an empty first or last line of a correction does not lock the poster out", async () => {
      await inRollback(async (tx) => {
        const posterId = await seedPoster(tx);
        const competitionId = await createPublished(
          manualLane,
          lombaFields([movedCabang("Cabang Satu")]),
        );
        const request = await requestContactRemoval(tx, competitionId);
        const [cabangId] = await cabangIdsOf(tx, competitionId);
        const description = "Deskripsi yang dikoreksi.";
        const registrationInstructions = "Daftar lewat panitia sekolah.";
        const textsWithEmptyLines = {
          description: `\n\n${description}\n\n`,
          registrationInstructions: `\n${registrationInstructions}\n`,
        };
        const decided = await removeContact(request.requestId, {
          [cabangId!]: textsWithEmptyLines,
        });
        expect(decided.status).toBe(200);
        const [stored] = await cabangRowsOf(tx, competitionId);
        actAs(posterId, "candidate");
        const newTitle = async (): Promise<Reply> => {
          const [cabang] = await viewOf(tx, competitionId);
          const asTheFormSends = toRepostCabangRequest(toRepostCabangValues(cabang!));
          return patch(manualLane, competitionId, {
            title: `Judul Baru ${freshPart()}`,
            categories: [asTheFormSends],
          });
        };

        const afterCorrection = await newTitle();
        // Planted directly: a row stored before the ends of a text were cut.
        await tx
          .update(schema.competitionCategories)
          .set(textsWithEmptyLines)
          .where(eq(schema.competitionCategories.competitionId, competitionId));
        const onOldRow = await newTitle();

        expect(stored).toMatchObject({ description, registrationInstructions });
        expect(afterCorrection.status).toBe(200);
        expect(onOldRow.status).toBe(200);
      });
    });

    it("a cabang that sends an old guidebook is refused as an outdated page", async () => {
      await inRollback(async (tx) => {
        await seedStaff(tx);
        const competitionId = await createDraft(
          staffLane,
          lombaFields([movedCabang("Cabang Satu")]),
        );
        const [stored] = await viewOf(tx, competitionId);
        const url = "https://lomba.example/panduan/lama";
        const oldValues: Body[] = [{ guidebookUrl: url }, { guidebookFileId: "berkas-lama" }];
        const lists: Body[] = [{}, { guidebooks: [] }];

        for (const oldValue of oldValues) {
          for (const list of lists) {
            const refused = await patch(staffLane, competitionId, {
              ...list,
              categories: [{ ...requestCabangOf(stored!), ...oldValue }],
            });
            expect(refused.status, JSON.stringify({ ...oldValue, ...list })).toBe(400);
            expect(refused.body.error.code).toBe("repost_page_outdated");
          }
        }
        const withNulls = await patch(staffLane, competitionId, {
          categories: [{ ...requestCabangOf(stored!), guidebookUrl: null, guidebookFileId: null }],
        });

        expect(withNulls.status).toBe(200);
      });
    });

    it("a guidebook name that holds an address is refused", async () => {
      await inRollback(async (tx) => {
        await seedStaff(tx);
        const url = "https://lomba.example/panduan/satu";
        const listOf = (name: string): Body => ({ guidebooks: [{ name, url, fileId: null }] });
        const competitionId = await createDraft(
          staffLane,
          lombaFields([movedCabang("Cabang Satu")], listOf("Panduan")),
        );
        const names = [
          "https://lomba.example",
          "http://lomba.example",
          "Unduh di www.lomba.example",
          "Lihat kampus.ac.id/panduan",
          "Panduan\tresmi",
        ];
        const message = "Nama dokumen lomba tidak boleh berisi tautan.";

        for (const name of names) {
          const refused = await patch(staffLane, competitionId, listOf(name));
          expect(refusalOf(refused), JSON.stringify(name)).toEqual({
            status: 400,
            message,
            fields: ["guidebooks.0.name"],
          });
        }
        await publish(staffLane, competitionId);
        const request = await requestContactRemoval(tx, competitionId);
        const renamed = await decide(request.requestId, {
          action: "remove_contact",
          guidebooks: [{ url, name: "kampus.ac.id/panduan" }],
        });
        // Planted directly: a name stored before names were checked.
        await tx
          .update(schema.repostGuidebooks)
          .set({ name: "kampus.ac.id/panduan" })
          .where(eq(schema.repostGuidebooks.competitionId, competitionId));
        const kept = await decide(request.requestId, { action: "remove_contact" });

        expect(refusalOf(renamed).message).toBe(message);
        expect(kept.status).toBe(200);
        const [entry] = await loadRepostGuidebooks(tx, competitionId);
        expect(entry?.name).toBe("kampus.ac.id/panduan");
      });
    });

    it("a stored guidebook name still saves", async () => {
      await inRollback(async (tx) => {
        const posterId = await seedPoster(tx);
        const url = "https://lomba.example/panduan/satu";
        const competitionId = await createPublished(
          manualLane,
          lombaFields([movedCabang("Cabang Satu")], {
            guidebooks: [{ name: "Panduan", url, fileId: null }],
          }),
        );
        const request = await requestContactRemoval(tx, competitionId);
        const decided = await removeContact(request.requestId);
        // Planted directly: a name stored before the rule that refuses it.
        await tx
          .update(schema.repostGuidebooks)
          .set({ name: "kampus.ac.id/panduan" })
          .where(eq(schema.repostGuidebooks.competitionId, competitionId));
        actAs(posterId, "candidate");
        const poster = { userId: posterId, role: "candidate" };
        const detail = await getManualRepostDetail(poster, competitionId);
        const title = `Judul Baru ${freshPart()}`;
        const formValues = { ...toRepostFormValues(detail), title };

        const saved = await patch(manualLane, competitionId, toRepostRequestBody(formValues));

        expect(decided.status).toBe(200);
        expect(saved.status, JSON.stringify(saved.body)).toBe(200);
        expect((await rowOf(tx, competitionId)).title).toBe(title);
        expect(await loadRepostGuidebooks(tx, competitionId)).toEqual([
          { name: "kampus.ac.id/panduan", url, fileId: null },
        ]);
      });
    });
  },
);
