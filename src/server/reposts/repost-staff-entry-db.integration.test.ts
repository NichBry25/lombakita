// @vitest-environment node

// The staff entry of a repost through the real route handlers, against real rows. The session and
// the connection are staged per request (this process has neither a cookie nor a pooled client), and
// the role gate is the real assertSessionRole, so a refused role is the production refusal. Every test
// runs in a transaction that is rolled back. A row is planted directly only where no production
// path reaches it yet, and each such place says so.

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
  actorRole: "platform_ops" as string,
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
import { POST as createRoute } from "@/app/api/platform-ops/reposts/route";
import {
  DELETE as deleteRoute,
  PATCH as patchRoute,
} from "@/app/api/platform-ops/reposts/[competitionId]/route";
import { POST as publishRoute } from "@/app/api/platform-ops/reposts/[competitionId]/publish/route";
import { POST as takedownRoute } from "@/app/api/platform-ops/reposts/[competitionId]/takedown/route";
import { POST as posterUploadRoute } from "@/app/api/platform-ops/reposts/[competitionId]/poster-upload-url/route";
import { REPOST_AUDIT_EVENTS } from "@/server/reposts/repost-staff-service";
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
    .from(schema.repostContacts)
    .where(eq(schema.repostContacts.competitionId, competitionId));
  return rows.length;
};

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
};

type Reply = { status: number; body: ReplyBody };

const reply = async (response: Response): Promise<Reply> => ({
  status: response.status,
  body: (await response.json()) as ReplyBody,
});

const jsonRequest = (method: string, body?: unknown): Request =>
  new Request("http://localhost/api/platform-ops/reposts", {
    method,
    headers: { "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

const paramsOf = (competitionId: string) => ({ params: Promise.resolve({ competitionId }) });

const postDraft = async (body: unknown = {}): Promise<Reply> =>
  reply(await createRoute(jsonRequest("POST", body)));

const patchRepost = async (competitionId: string, body: unknown): Promise<Reply> =>
  reply(await patchRoute(jsonRequest("PATCH", body), paramsOf(competitionId)));

const publishRepost = async (competitionId: string): Promise<Reply> =>
  reply(await publishRoute(jsonRequest("POST"), paramsOf(competitionId)));

const takedownRepost = async (competitionId: string, body: unknown): Promise<Reply> =>
  reply(await takedownRoute(jsonRequest("POST", body), paramsOf(competitionId)));

const deleteRepost = async (competitionId: string): Promise<Reply> =>
  reply(await deleteRoute(jsonRequest("DELETE"), paramsOf(competitionId)));

const requestPosterUrl = async (competitionId: string, body: unknown): Promise<Reply> =>
  reply(await posterUploadRoute(jsonRequest("POST", body), paramsOf(competitionId)));

// ── A complete repost, written through the create and save routes ────────────────────────────

const futureDate = (days: number): string =>
  new Date(Date.now() + days * DAY_MS).toISOString().slice(0, 10);

const completeFields = (suffix: string, overrides: Record<string, unknown> = {}) => ({
  title: `Lomba Desain Poster ${suffix}`,
  organizerDisplayName: "Himpunan Contoh",
  sourcePlatform: "instagram",
  sourceAccount: "@himpunancontoh",
  originalPostUrl: `https://instagram.com/p/${suffix}`,
  registrationUrl: `https://lomba.example/daftar/${suffix}`,
  registrationEnd: { date: futureDate(20), time: null },
  topics: ["design", "digital_art"],
  audience: ["umum"],
  mode: "individual",
  location: "online",
  feeState: "free",
  ...overrides,
});

// The staff session is staged by the caller. Returns the id of a draft that passes every check.
const createCompleteDraft = async (
  tx: Database,
  overrides: Record<string, unknown> = {},
): Promise<string> => {
  const suffix = freshPart();
  const created = await postDraft(completeFields(suffix, overrides));
  expect(created.status).toBe(201);
  const competitionId = created.body.repost.id as string;
  const posterKey = `repost-posters/${competitionId}/${randomUUID()}`;
  const withPoster = await patchRepost(competitionId, { posterR2Key: posterKey });
  expect(withPoster.status).toBe(200);
  expect((await rowOf(tx, competitionId)).status).toBe("draft");
  return competitionId;
};

const stageStaff = async (tx: Database): Promise<string> => {
  const staffId = await seedUser(tx, "ops_repost", "platform_ops");
  routeState.actorUserId = staffId;
  routeState.actorRole = "platform_ops";
  return staffId;
};

// Planted directly: the poster of a manual repost and its claim have no service yet. The row is a
// published listing in the house workspace with every field the check constraints need.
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
      mode: "individual",
      location: "online",
      audience: ["umum"],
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
      registrationEndAt: new Date(Date.now() + 14 * DAY_MS),
      registrationEndHasTime: true,
      posterR2Key: `repost-posters/ditanam/${suffix}`,
      repostFeeState: "free",
    })
    .returning({ id: schema.competitions.id });
  if (!row) throw new Error("No repost row");
  return row.id;
};

// ── The role gate ────────────────────────────────────────────────────────────────────────────

describe.skipIf(skipWithoutDatabase)("who may reach the repost routes (real database)", () => {
  const REFUSED_ROLES: AppRole[] = ["candidate", "recruiter", "finance_ops"];

  it.each(REFUSED_ROLES)("answers 403 on every route to a %s session", async (role) => {
    await inRollback(async (tx) => {
      const staffId = await stageStaff(tx);
      const competitionId = await createCompleteDraft(tx);
      const house = await houseWorkspaceIdOf(tx);
      const countBefore = (
        await tx
          .select()
          .from(schema.competitions)
          .where(eq(schema.competitions.institutionId, house))
      ).length;

      routeState.actorUserId = await seedUser(tx, "not_staff", "candidate");
      routeState.actorRole = role;

      const replies = [
        await postDraft({}),
        await patchRepost(competitionId, { title: "Diubah oleh orang lain" }),
        await publishRepost(competitionId),
        await takedownRepost(competitionId, { reason: "Tidak berhak" }),
        await deleteRepost(competitionId),
        await requestPosterUrl(competitionId, { mimeType: "image/png", sizeBytes: 1000 }),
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
      const onMissing = await patchRepost(randomUUID(), { title: "Judul baru dari staf" });

      expect(onManual.status).toBe(403);
      expect(onManual.body.error.code).toBe("forbidden");
      expect(onMissing.status).toBe(404);
      expect(onMissing.body.error.code).toBe("repost_not_found");
    });
  });

  it("refuses a staff edit of a claimed repost with repost_claimed", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const competitionId = await createCompleteDraft(tx);
      // Planted directly: no claim service exists yet. Claimed in place, still in the house workspace.
      await tx
        .update(schema.competitions)
        .set({ claimedAt: new Date() })
        .where(eq(schema.competitions.id, competitionId));

      const edit = await patchRepost(competitionId, { title: "Judul setelah klaim" });
      const publish = await publishRepost(competitionId);
      const takedown = await takedownRepost(competitionId, { reason: "Setelah klaim" });
      const remove = await deleteRepost(competitionId);

      for (const refused of [edit, publish, takedown, remove]) {
        expect(refused.status).toBe(409);
        expect(refused.body.error.code).toBe("repost_claimed");
        expect(refused.body.error.message).toBe("Repost ini sudah diklaim penyelenggara.");
      }
      expect((await rowOf(tx, competitionId)).title).not.toBe("Judul setelah klaim");
    });
  });
});

// ── Draft, save and audit ────────────────────────────────────────────────────────────────────

describe.skipIf(skipWithoutDatabase)("staff drafts and saves (real database)", () => {
  it("saves a draft with every field empty, in the house workspace, as the staff member", async () => {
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

  it("stores a date-only close as 23:59 WIB and a close with a time as that time", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const competitionId = (await postDraft({})).body.repost.id as string;

      await patchRepost(competitionId, { registrationEnd: { date: "2027-03-10", time: null } });
      const dateOnly = await rowOf(tx, competitionId);
      await patchRepost(competitionId, { registrationEnd: { date: "2027-03-10", time: "09:30" } });
      const withTime = await rowOf(tx, competitionId);

      expect(dateOnly.registrationEndAt?.toISOString()).toBe("2027-03-10T16:59:00.000Z");
      expect(dateOnly.registrationEndHasTime).toBe(false);
      expect(withTime.registrationEndAt?.toISOString()).toBe("2027-03-10T02:30:00.000Z");
      expect(withTime.registrationEndHasTime).toBe(true);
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
        .select({ phone: schema.repostContacts.phone })
        .from(schema.repostContacts)
        .where(eq(schema.repostContacts.competitionId, competitionId));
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

  it("keeps the first place amount as the one prize row and refuses a sixth topic", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const competitionId = (await postDraft({})).body.repost.id as string;

      await patchRepost(competitionId, { prizeTotalAmount: 5000000, firstPlaceAmount: 2000000 });
      const prizes = await tx
        .select()
        .from(schema.competitionPrizes)
        .where(eq(schema.competitionPrizes.competitionId, competitionId));
      const sixTopics = await patchRepost(competitionId, {
        topics: ["design", "digital_art", "film", "essay", "debate", "quiz"],
      });

      expect(prizes).toHaveLength(1);
      expect(Number(prizes[0]?.cashAmount)).toBe(2000000);
      expect(Number((await rowOf(tx, competitionId)).prizeTotalAmount)).toBe(5000000);
      expect(sixTopics.status).toBe(400);
      expect(sixTopics.body.error.details.fields).toEqual(["topics"]);
    });
  });

  it("refuses a poster key that belongs to another repost", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const competitionId = (await postDraft({})).body.repost.id as string;

      const refused = await patchRepost(competitionId, {
        posterR2Key: `repost-posters/${randomUUID()}/${randomUUID()}`,
      });

      expect(refused.status).toBe(400);
      expect(refused.body.error.details.fields).toEqual(["posterR2Key"]);
      expect((await rowOf(tx, competitionId)).posterR2Key).toBeNull();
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

  it("answers a poster upload request with an address under the repost prefix", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const competitionId = (await postDraft({})).body.repost.id as string;

      const grant = await requestPosterUrl(competitionId, {
        mimeType: "image/webp",
        sizeBytes: 3 * 1024 * 1024,
      });
      const wrongType = await requestPosterUrl(competitionId, {
        mimeType: "application/pdf",
        sizeBytes: 1000,
      });
      const tooBig = await requestPosterUrl(competitionId, {
        mimeType: "image/png",
        sizeBytes: 8 * 1024 * 1024 + 1,
      });

      expect(grant.status).toBe(201);
      expect(grant.body.fileKey.startsWith(`repost-posters/${competitionId}/`)).toBe(true);
      expect(grant.body.uploadUrl).toContain(grant.body.fileKey);
      expect(wrongType.status).toBe(400);
      expect(tooBig.status).toBe(400);
    });
  });
});

// ── Publish ──────────────────────────────────────────────────────────────────────────────────

const BLANKED_FIELDS: Array<[string, Record<string, unknown>]> = [
  ["title", { title: "" }],
  ["organizerDisplayName", { organizerDisplayName: null }],
  ["sourcePlatform", { sourcePlatform: null }],
  ["originalPostUrl", { originalPostUrl: null }],
  ["sourceAccount", { sourceAccount: null }],
  ["sourceTakenOn", { sourceTakenOn: null }],
  ["registrationUrl", { registrationUrl: null }],
  ["registrationEnd", { registrationEnd: null }],
  ["topics", { topics: [] }],
  ["audience", { audience: [] }],
  ["mode", { mode: null }],
  ["location", { location: null }],
  ["locationCity", { location: "offline", locationCity: null }],
  ["feeState", { feeState: null }],
  ["posterR2Key", { posterR2Key: null }],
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

  it.each(BLANKED_FIELDS)("refuses to publish a draft that lacks %s", async (field, blanking) => {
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
  });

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
        registrationEnd: { date: "2020-01-15", time: null },
      });

      const refused = await publishRepost(competitionId);

      expect(refused.status).toBe(400);
      expect(refused.body.error.code).toBe("repost_registration_closed");
      expect(refused.body.error.message).toBe("Pendaftaran lomba ini sudah ditutup.");
      expect((await rowOf(tx, competitionId)).status).toBe("draft");
    });
  });

  it("refuses a published repost that would lose a required field", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const competitionId = await createCompleteDraft(tx);
      await publishRepost(competitionId);

      const refused = await patchRepost(competitionId, { organizerDisplayName: null });

      expect(refused.status).toBe(400);
      expect(refused.body.error.code).toBe("repost_publish_incomplete");
      expect((await rowOf(tx, competitionId)).organizerDisplayName).toBe("Himpunan Contoh");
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

  it("refuses a draft save of a link another draft holds, with no listing address", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const suffix = freshPart();
      await createCompleteDraft(tx, { registrationUrl: `https://lomba.example/daftar/${suffix}` });
      const secondId = (await postDraft({})).body.repost.id as string;

      const refused = await patchRepost(secondId, {
        registrationUrl: `https://lomba.example/daftar/${suffix}/`,
      });

      expect(refused.status).toBe(409);
      expect(refused.body.error.code).toBe("repost_link_exists");
      expect(refused.body.error.details?.listingPath).toBeUndefined();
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
      expect(afterRelease.status).toBe(200);
    });
  });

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
      const house = await houseWorkspaceIdOf(tx);

      let refusal: unknown = null;
      try {
        await tx.transaction(async (inner) => {
          await inner.insert(schema.competitions).values({
            institutionId: house,
            slug: `kembar-${suffix}`,
            title: "Kembar",
            channel: "staff_repost",
            registrationUrl: `https://${key}`,
            registrationUrlKey: key,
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

    it("keeps a taken-down repost's link blocked for a new repost", async () => {
      await inRollback(async (tx) => {
        await stageStaff(tx);
        const suffix = freshPart();
        const link = `https://instagram.com/p/${suffix}`;
        const competitionId = await createCompleteDraft(tx, { originalPostUrl: link });
        await publishRepost(competitionId);
        await takedownRepost(competitionId, { reason: "Diminta penyelenggara." });
        const secondId = (await postDraft({})).body.repost.id as string;

        const refused = await patchRepost(secondId, { originalPostUrl: link });

        expect(refused.status).toBe(409);
        expect(refused.body.error.code).toBe("repost_link_removed");
      });
    });

    it("refuses an edit of a taken-down repost", async () => {
      await inRollback(async (tx) => {
        await stageStaff(tx);
        const competitionId = await createCompleteDraft(tx);
        await publishRepost(competitionId);
        await takedownRepost(competitionId, { reason: "Diminta penyelenggara." });

        const refused = await patchRepost(competitionId, {
          contacts: [{ name: "Sari", phone: null, roleLabel: null }],
        });

        expect(refused.status).toBe(409);
        expect(refused.body.error.code).toBe("repost_already_taken_down");
        expect(await contactCountOf(tx, competitionId)).toBe(0);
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
