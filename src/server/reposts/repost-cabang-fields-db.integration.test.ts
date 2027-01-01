// @vitest-environment node

// The values each cabang of a repost holds for itself, through the real route handlers, against real
// rows. Every test runs in a transaction that is rolled back. A row is planted directly where no
// route of this file writes it: an account, a guidebook file, the state of another repost and the
// stored shape of an unmoved repost.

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
} from "@/server/testing/repost-cabang-seed";

const routeState = vi.hoisted(() => ({
  transaction: null as Database | null,
  actorUserId: null as string | null,
  actorRole: "platform_ops" as string,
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

import { POST as createRoute } from "@/app/api/platform-ops/reposts/route";
import { PATCH as patchRoute } from "@/app/api/platform-ops/reposts/[competitionId]/route";
import { POST as publishRoute } from "@/app/api/platform-ops/reposts/[competitionId]/publish/route";
import { POST as restoreRoute } from "@/app/api/platform-ops/reposts/[competitionId]/restore/route";
import { POST as moderationTakedownRoute } from "@/app/api/platform-ops/reposts/[competitionId]/moderation-takedown/route";
import { POST as claimRoute } from "@/app/api/v1/reposts/[competitionId]/claims/route";
import { POST as decideClaimRoute } from "@/app/api/platform-ops/reposts/claims/[claimId]/route";
import { viewRepostCabang } from "@/server/reposts/repost-cabang-view";
import type { RepostCabangInput } from "@/server/reposts/repost-category-fields";
import { loadRepostCategories } from "@/server/reposts/repost-category-store";
import { OUTDATED_PAGE_MESSAGE } from "@/server/reposts/repost-error";
import { REPOST_AUDIT_EVENTS, getStaffRepostDetail } from "@/server/reposts/repost-staff-service";

const DAY_MS = 24 * 60 * 60 * 1000;
const ORGANIZER_DOMAIN = "himti.org";
const FOREIGN_FILE_MESSAGE = "Berkas dokumen lomba tidak ditemukan pada repost ini.";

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
  routeState.windowCounts.clear();
});

const freshPart = (): string => randomUUID().slice(0, 8);

// ── Planted rows ─────────────────────────────────────────────────────────────────────────────

const seedUser = async (tx: Database, label: string, role: AppRole): Promise<string> => {
  const suffix = freshPart();
  const [row] = await tx
    .insert(schema.users)
    .values({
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

const stageStaff = async (tx: Database): Promise<string> => {
  const staffId = await seedUser(tx, "ops_cabang", "platform_ops");
  actAs(staffId, "platform_ops");
  return staffId;
};

const seedClaimant = async (tx: Database): Promise<{ userId: string; workspaceId: string }> => {
  const suffix = freshPart();
  const userId = await seedUser(tx, "penyelenggara", "candidate");
  await tx.insert(schema.hostOrganizationEmails).values({
    userId,
    email: `pengurus_${suffix}@${ORGANIZER_DOMAIN}`,
    domain: ORGANIZER_DOMAIN,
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
    userId,
    membershipRole: "institution_owner",
  });
  return { userId, workspaceId: workspace.id };
};

const houseWorkspaceIdOf = async (tx: Database): Promise<string> => {
  const [row] = await tx
    .select({ id: schema.institutions.id })
    .from(schema.institutions)
    .where(eq(schema.institutions.isHouseWorkspace, true));
  if (!row) throw new Error("No house workspace row");
  return row.id;
};

const plantGuidebookFile = async (tx: Database, competitionId: string): Promise<string> => {
  const [row] = await tx
    .insert(schema.repostGuidebookFiles)
    .values({
      competitionId,
      r2Key: `repost-guidebooks/${competitionId}/${freshPart()}.pdf`,
      fileName: "panduan.pdf",
      contentType: "application/pdf",
      byteSize: 1000,
    })
    .returning({ id: schema.repostGuidebookFiles.id });
  if (!row) throw new Error("No file row");
  return row.id;
};

type Holding = {
  cabangUrl?: string;
  rowUrl?: string;
  isMoved: boolean;
  takenDownKind?: "organizer_request" | "staff";
};

const keyOfUrl = (url: string): string => url.replace("https://", "");

// A published repost that holds a sign-up link, by its row or by its one cabang.
const plantHolder = async (tx: Database, holding: Holding): Promise<string> => {
  const suffix = freshPart();
  const closeAt = new Date(Date.now() + 14 * DAY_MS);
  const [row] = await tx
    .insert(schema.competitions)
    .values({
      institutionId: await houseWorkspaceIdOf(tx),
      slug: `pemegang-${suffix}`,
      title: `Repost Pemegang ${suffix}`,
      channel: "staff_repost",
      status: "published",
      publishedAt: new Date(),
      organizerDisplayName: "Penyelenggara Ditanam",
      registrationUrl: holding.rowUrl ?? null,
      registrationUrlKey: holding.rowUrl ? keyOfUrl(holding.rowUrl) : null,
      cabangFieldsMovedAt: holding.isMoved ? new Date() : null,
      registrationEndAt: closeAt,
      registrationEndHasTime: true,
      ...(holding.takenDownKind
        ? {
            takenDownAt: new Date(),
            takenDownKind: holding.takenDownKind,
            takenDownReason: "Diturunkan.",
          }
        : {}),
    })
    .returning({ id: schema.competitions.id });
  if (!row) throw new Error("No holder row");
  await tx.insert(schema.competitionCategories).values({
    competitionId: row.id,
    position: 0,
    title: "Cabang pemegang",
    registrationEndAt: closeAt,
    registrationEndHasTime: true,
    audience: ["umum"],
    feeState: "free",
    topicsNotStated: true,
    registrationUrl: holding.cabangUrl ?? null,
    registrationUrlKey: holding.cabangUrl ? keyOfUrl(holding.cabangUrl) : null,
  });
  return row.id;
};

const plantLiveCabangHolder = (tx: Database, cabangUrl: string): Promise<string> =>
  plantHolder(tx, { cabangUrl, isMoved: true });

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

const prizeRowsOf = (tx: Database, competitionId: string) =>
  tx
    .select({
      categoryId: schema.competitionPrizes.categoryId,
      sortOrder: schema.competitionPrizes.sortOrder,
      title: schema.competitionPrizes.title,
      description: schema.competitionPrizes.description,
      cashAmount: schema.competitionPrizes.cashAmount,
    })
    .from(schema.competitionPrizes)
    .innerJoin(
      schema.competitionCategories,
      eq(schema.competitionCategories.id, schema.competitionPrizes.categoryId),
    )
    .where(eq(schema.competitionPrizes.competitionId, competitionId))
    .orderBy(asc(schema.competitionCategories.position), asc(schema.competitionPrizes.sortOrder));

const updateAuditRowsOf = (tx: Database, competitionId: string) =>
  tx
    .select()
    .from(schema.platformOpsAuditLogs)
    .where(
      and(
        eq(schema.platformOpsAuditLogs.eventType, REPOST_AUDIT_EVENTS.updated),
        sql`${schema.platformOpsAuditLogs.metadata}->>'competitionId' = ${competitionId}`,
      ),
    );

const storedRepostOf = async (tx: Database, competitionId: string) => ({
  row: await rowOf(tx, competitionId),
  cabang: await cabangRowsOf(tx, competitionId),
  prizes: await prizeRowsOf(tx, competitionId),
});

const claimStatusOf = async (tx: Database, claimId: string): Promise<string> => {
  const [row] = await tx
    .select({ status: schema.repostClaims.status })
    .from(schema.repostClaims)
    .where(eq(schema.repostClaims.id, claimId));
  if (!row) throw new Error("No claim row");
  return row.status;
};

const checkDeferredConstraints = (tx: Database) => tx.execute(sql`set constraints all immediate`);

// ── Calls through the real handlers ──────────────────────────────────────────────────────────

type ReplyBody = {
  repost: { id: string };
  claimId: string;
  outcome: string;
  error: { code: string; message: string; details: { fields: string[] } };
};

type Reply = { status: number; body: ReplyBody };

const reply = async (response: Response): Promise<Reply> => ({
  status: response.status,
  body: (await response.json()) as ReplyBody,
});

const jsonRequest = (method: string, body?: unknown): Request =>
  new Request("http://localhost/api/test", {
    method,
    headers: {
      "content-type": "application/json",
      ...(routeState.actorUserId === null ? {} : { "x-expected-user-id": routeState.actorUserId }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(asSentByRepostForm(body)) }),
  });

const paramsOf = (competitionId: string) => ({ params: Promise.resolve({ competitionId }) });

type Body = Record<string, unknown>;

const postDraft = async (body: Body): Promise<Reply> =>
  reply(await createRoute(jsonRequest("POST", body)));

const patchRepost = async (competitionId: string, body: Body): Promise<Reply> =>
  reply(await patchRoute(jsonRequest("PATCH", body), paramsOf(competitionId)));

const publishRepost = async (competitionId: string): Promise<Reply> =>
  reply(await publishRoute(jsonRequest("POST"), paramsOf(competitionId)));

const restoreRepost = async (competitionId: string): Promise<Reply> =>
  reply(await restoreRoute(jsonRequest("POST"), paramsOf(competitionId)));

const takeDownAsStaff = async (competitionId: string): Promise<Reply> =>
  reply(
    await moderationTakedownRoute(
      jsonRequest("POST", { note: "Diturunkan staf.", releaseLinks: false }),
      paramsOf(competitionId),
    ),
  );

const fileClaim = async (competitionId: string, body: Body): Promise<Reply> =>
  reply(await claimRoute(jsonRequest("POST", body), paramsOf(competitionId)));

const approve = async (claimId: string): Promise<Reply> =>
  reply(
    await decideClaimRoute(jsonRequest("POST", { action: "approve", note: null }), {
      params: Promise.resolve({ claimId }),
    }),
  );

const overturn = async (claimId: string): Promise<Reply> =>
  reply(
    await decideClaimRoute(jsonRequest("POST", { action: "overturn", note: "Diperiksa staf." }), {
      params: Promise.resolve({ claimId }),
    }),
  );

// ── Request bodies ───────────────────────────────────────────────────────────────────────────

const futureDate = (days: number): string =>
  new Date(Date.now() + days * DAY_MS).toISOString().slice(0, 10);

const freshSignUpUrl = (): string => `https://lomba.example/daftar/${freshPart()}`;

const newShapeCabang = (overrides: Body = {}): Body => ({
  title: "Cabang Poster",
  registrationEnd: { date: futureDate(20), time: null },
  audience: ["umum"],
  mode: "individual",
  feeState: "free",
  topics: ["design"],
  registrationUrl: freshSignUpUrl(),
  ...overrides,
});

const OUTDATED_PAGE_REPLY = {
  status: 400,
  body: {
    error: {
      code: "repost_page_outdated",
      message: OUTDATED_PAGE_MESSAGE,
      details: { fields: ["body"] },
    },
  },
};

const OWN_KEYS = [
  "registrationUrl",
  "guidebookUrl",
  "guidebookFileId",
  "registrationStartDate",
  "eventStartDate",
  "eventEndDate",
  "resultAnnouncementDate",
  "location",
  "locationCity",
  "prizes",
] as const;

const ownValuesOf = (cabang: RepostCabangInput) => OWN_KEYS.map((key) => cabang[key]);

const lombaFields = (categories: Body[], overrides: Body = {}): Body => ({
  title: `Lomba Desain Poster ${freshPart()}`,
  organizerDisplayName: "Himpunan Contoh",
  categories,
  ...overrides,
});

const createDraft = async (body: Body): Promise<string> => {
  const created = await postDraft(body);
  expect(created.status).toBe(201);
  return created.body.repost.id;
};

const createPublished = async (body: Body): Promise<string> => {
  const competitionId = await createDraft(body);
  expect((await publishRepost(competitionId)).status).toBe(200);
  return competitionId;
};

const wibMidnight = (date: string): Date => new Date(`${date}T00:00:00+07:00`);
const wibLastMinute = (date: string): Date => new Date(`${date}T23:59:00+07:00`);

describe.skipIf(skipWithoutDatabase)("repost cabang fields, real database", () => {
  it("a new shape save writes the cabang, the prize rows, the marker and the mirror", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const first = {
        registrationUrl: freshSignUpUrl(),
        registrationStartDate: futureDate(1),
        eventStartDate: futureDate(30),
        eventEndDate: futureDate(31),
        resultAnnouncementDate: futureDate(40),
        location: "offline",
        locationCity: "Bandung",
        prizes: [
          { title: "Juara 1", description: "Rp 2.000.000" },
          { title: "Juara 2", description: "Rp 1.000.000" },
        ],
      };
      const second = {
        registrationUrl: freshSignUpUrl(),
        registrationStartDate: futureDate(2),
        eventStartDate: futureDate(32),
        eventEndDate: futureDate(33),
        resultAnnouncementDate: futureDate(41),
        location: "hybrid",
        locationCity: "Surabaya",
        prizes: [
          { title: "Favorit", description: "e-sertifikat" },
          { title: "Peserta", description: "Kaus" },
        ],
      };

      const competitionId = await createDraft(
        lombaFields([newShapeCabang(first), newShapeCabang({ title: "Cabang Debat", ...second })]),
      );

      const cabang = await cabangRowsOf(tx, competitionId);
      expect(cabang).toHaveLength(2);
      for (const [position, sent] of [first, second].entries()) {
        expect(cabang[position]).toMatchObject({
          registrationUrl: sent.registrationUrl,
          registrationUrlKey: keyOfUrl(sent.registrationUrl),
          guidebookUrl: null,
          guidebookFileId: null,
          registrationStartAt: wibMidnight(sent.registrationStartDate),
          eventStartAt: wibMidnight(sent.eventStartDate),
          eventEndAt: wibLastMinute(sent.eventEndDate),
          resultAnnouncementAt: wibMidnight(sent.resultAnnouncementDate),
          location: sent.location,
          locationCity: sent.locationCity,
          prizeTotalAmount: null,
          prizeFirstAmount: null,
        });
      }
      expect(await prizeRowsOf(tx, competitionId)).toEqual(
        [first, second].flatMap((sent, position) =>
          sent.prizes.map((prize, sortOrder) => ({
            categoryId: cabang[position]?.id,
            sortOrder,
            ...prize,
            cashAmount: null,
          })),
        ),
      );
      const row = await rowOf(tx, competitionId);
      expect(row.cabangFieldsMovedAt).toBeInstanceOf(Date);
      expect(row).toMatchObject({
        registrationUrl: first.registrationUrl,
        registrationUrlKey: null,
        guidebookUrl: null,
        registrationStartAt: wibMidnight(first.registrationStartDate),
        eventStartAt: wibMidnight(first.eventStartDate),
        eventEndAt: wibLastMinute(first.eventEndDate),
        resultAnnouncementAt: wibMidnight(first.resultAnnouncementDate),
        location: first.location,
        locationCity: first.locationCity,
        awardingAt: null,
      });
      const detail = await getStaffRepostDetail(competitionId, tx);
      expect(detail.categories[0]).toMatchObject(first);
      expect(detail.categories[1]).toMatchObject(second);
    });
  });

  const publishedWithOnePrize = (): Promise<string> =>
    createPublished(
      lombaFields([newShapeCabang({ prizes: [{ title: "Juara 1", description: "Piala" }] })]),
    );

  const expectRefusedSaveChangesNothing = async (tx: Database, oldPageBody: Body) => {
    const competitionId = await publishedWithOnePrize();
    const before = await storedRepostOf(tx, competitionId);

    const refused = await patchRepost(competitionId, {
      title: "Judul Dari Halaman Lama",
      ...oldPageBody,
    });

    const after = await storedRepostOf(tx, competitionId);
    expect({ refused, after }).toEqual({ refused: OUTDATED_PAGE_REPLY, after: before });
  };

  it("a save refuses a prize that holds a link and writes nothing", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const competitionId = await publishedWithOnePrize();
      const before = await storedRepostOf(tx, competitionId);

      const refused = await patchRepost(competitionId, {
        categories: [
          newShapeCabang({
            prizes: [{ title: "Juara 1", description: "Info forms.gle/abc123" }],
          }),
        ],
      });

      const after = await storedRepostOf(tx, competitionId);
      expect(after).toEqual(before);
      expect(refused.body.error.code).toBe("repost_invalid_value");
      expect(refused.body.error.details.fields).toEqual(["categories.0.prizes.0.description"]);
    });
  });

  it.each([
    [
      { location: "offline", locationCity: "Gedung A, hubungi 0812-3456-7890" },
      "Tempat tidak boleh memuat tautan atau nomor telepon.",
    ],
    [
      { location: "offline", locationCity: "Peta: https://example.com/peta" },
      "Tempat tidak boleh memuat tautan atau nomor telepon.",
    ],
    [
      { location: "online", locationCity: "Bandung" },
      "Lomba daring tidak punya tempat. Kosongkan Tempat atau ubah formatnya.",
    ],
  ])("a save refuses the place %j and writes nothing", async (place, message) => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const competitionId = await createPublished(lombaFields([newShapeCabang()]));
      const before = await storedRepostOf(tx, competitionId);

      const refused = await patchRepost(competitionId, { categories: [newShapeCabang(place)] });

      expect(await storedRepostOf(tx, competitionId)).toEqual(before);
      expect(refused.body.error).toMatchObject({
        code: "repost_invalid_value",
        message,
        details: { fields: ["categories.0.locationCity"] },
      });
    });
  });

  it("a place of 300 characters is kept while the format is not known", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const place = "a".repeat(300);

      const competitionId = await createPublished(
        lombaFields([newShapeCabang({ locationCity: place })]),
      );

      const [cabang] = await cabangRowsOf(tx, competitionId);
      expect(cabang).toMatchObject({ location: null, locationCity: place });
      expect((await rowOf(tx, competitionId)).locationCity).toBe(place);
    });
  });

  it("a place with dotted short forms and a slash is stored as typed", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const place = "Gedung Lt.II/Ruang 3, Bandung";

      const competitionId = await createDraft(
        lombaFields([newShapeCabang({ location: "offline", locationCity: place })]),
      );

      const [cabang] = await cabangRowsOf(tx, competitionId);
      expect(cabang?.locationCity).toBe(place);
    });
  });

  const pricedCabang = (feeWaves: Body[]): Body =>
    newShapeCabang({ feeState: "stated", feeBasis: "per_person", feeWaves });

  it("a price name of characters nobody sees is stored as no name", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const feeWaves = [{ name: "\u200B\u3164", amount: 50_000, endsOn: null }];

      const competitionId = await createDraft(lombaFields([pricedCabang(feeWaves)]));

      const [cabang] = await cabangRowsOf(tx, competitionId);
      const [price] = await tx
        .select({ name: schema.competitionCategoryFeeWaves.name })
        .from(schema.competitionCategoryFeeWaves)
        .where(eq(schema.competitionCategoryFeeWaves.categoryId, cabang?.id ?? ""));
      expect(price).toEqual({ name: null });
    });
  });

  it("price names that differ only in characters nobody sees are one price twice", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const feeWaves = [
        { name: "Umum", amount: 25_000, endsOn: null },
        { name: "Um\u200Bum", amount: 50_000, endsOn: null },
      ];

      const refused = await postDraft(lombaFields([pricedCabang(feeWaves)]));

      expect(refused.status).toBe(400);
      expect(refused.body.error.message).toBe(
        "Dua harga dengan nama dan batas tanggal yang sama tidak bisa disimpan.",
      );
    });
  });

  it.each([
    ["registrationUrl", null],
    ["guidebookUrl", null],
    ["registrationStartDate", futureDate(1)],
    ["eventStartDate", futureDate(30)],
    ["eventEndDate", futureDate(31)],
    ["resultAnnouncementDate", futureDate(40)],
    ["awardingDate", null],
    ["location", "online"],
    ["locationCity", null],
    ["description", ""],
  ])("a save of an old page is refused and changes nothing: %s", async (key, value) => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      await expectRefusedSaveChangesNothing(tx, { [key]: value });
    });
  });

  it.each([
    ["prizeTotalAmount", null],
    ["prizeFirstAmount", 1_000_000],
    ["topicsNotStated", false],
  ])("a cabang of an old page is refused and changes nothing: %s", async (key, value) => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      await expectRefusedSaveChangesNothing(tx, {
        categories: [newShapeCabang({ [key]: value })],
      });
    });
  });

  it("a new repost of an old page is refused", async () => {
    await inRollback(async (tx) => {
      const staffId = await stageStaff(tx);

      const refused = await postDraft(
        lombaFields([newShapeCabang()], { registrationUrl: freshSignUpUrl() }),
      );

      const created = await tx
        .select({ id: schema.competitions.id })
        .from(schema.competitions)
        .where(eq(schema.competitions.createdByUserId, staffId));
      expect({ refused, created }).toEqual({ refused: OUTDATED_PAGE_REPLY, created: [] });
    });
  });

  it("an unmoved repost keeps its place through a save of the title and moves with its first save of cabang", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const competitionId = await createPublished(
        lombaFields([newShapeCabang(), newShapeCabang({ title: "Cabang Debat" })]),
      );
      await plantUnmovedRepost(
        tx,
        competitionId,
        {
          registrationUrl: freshSignUpUrl(),
          guidebookUrl: `https://lomba.example/panduan/${freshPart()}`,
          registrationStartDate: futureDate(1),
          eventStartDate: futureDate(30),
          eventEndDate: futureDate(31),
          awardingDate: futureDate(40),
          location: "offline",
          locationCity: "Bandung",
          description: "Keterangan umum lomba uji.",
        },
        [
          { prizeFirstAmount: null, prizeTotalAmount: null },
          { prizeFirstAmount: 1_000_000, prizeTotalAmount: 3_000_000 },
        ],
      );
      await checkDeferredConstraints(tx);
      // The save below replaces the cabang, so the checks wait for its end again.
      await tx.execute(sql`set constraints all deferred`);
      const viewedOf = async () =>
        viewRepostCabang(
          await rowOf(tx, competitionId),
          await loadRepostCategories(tx, competitionId),
        );
      const viewedBefore = await viewedOf();

      expect((await patchRepost(competitionId, { title: "Judul Yang Baru" })).status).toBe(200);
      expect((await rowOf(tx, competitionId)).cabangFieldsMovedAt).toBeNull();
      expect(await viewedOf()).toEqual(viewedBefore);

      const moved = await patchRepost(competitionId, {
        // As the page sends them: the guidebooks stand in the list and none on a cabang.
        categories: viewedBefore.map((cabang) => ({
          ...requestCabangOf(cabang),
          guidebookUrl: null,
        })),
      });

      expect(moved.status).toBe(200);
      const row = await rowOf(tx, competitionId);
      expect(row.cabangFieldsMovedAt).toBeInstanceOf(Date);
      expect(row).toMatchObject({ registrationUrlKey: null, awardingAt: null });
      const stored = await loadRepostCategories(tx, competitionId);
      expect(stored.map(ownValuesOf)).toEqual(
        viewedBefore.map((cabang) => ownValuesOf({ ...cabang, guidebookUrl: null })),
      );
      expect(stored.map((cabang) => [cabang.prizeTotalAmount, cabang.prizeFirstAmount])).toEqual([
        [null, null],
        [null, null],
      ]);
    });
  });

  it("a moved repost does not publish with a guidebook alone", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const fileDraftId = await createDraft(
        lombaFields([newShapeCabang({ registrationUrl: null })]),
      );
      const guidebookFileId = await plantGuidebookFile(tx, fileDraftId);
      const named = await patchRepost(fileDraftId, {
        categories: [newShapeCabang({ registrationUrl: null })],
        guidebooks: [{ name: "Panduan", fileId: guidebookFileId }],
      });
      expect(named.status).toBe(200);
      const linkDraftId = await createDraft(
        lombaFields([newShapeCabang({ registrationUrl: null })], {
          guidebooks: [{ name: "Panduan", url: `https://lomba.example/panduan/${freshPart()}` }],
        }),
      );
      const bareDraftId = await createDraft(
        lombaFields([newShapeCabang(), newShapeCabang({ registrationUrl: null })]),
      );

      const withFile = await publishRepost(fileDraftId);
      const withLink = await publishRepost(linkDraftId);
      const withNone = await publishRepost(bareDraftId);
      await checkDeferredConstraints(tx);

      expect(withFile.body.error.details.fields).toEqual(["categories.0.registrationUrl"]);
      expect((await rowOf(tx, fileDraftId)).status).toBe("draft");
      expect(withLink.body.error.details.fields).toEqual(["categories.0.registrationUrl"]);
      expect((await rowOf(tx, linkDraftId)).status).toBe("draft");
      expect(withNone.body.error.details.fields).toEqual(["categories.1.registrationUrl"]);
    });
  });

  it("a published moved repost refuses a save that empties a cabang's links", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const first = newShapeCabang();
      const competitionId = await createPublished(lombaFields([first, newShapeCabang()]));

      const emptied = await patchRepost(competitionId, {
        categories: [first, newShapeCabang({ registrationUrl: null })],
      });

      expect(emptied.body.error.code).toBe("repost_publish_incomplete");
      expect(emptied.body.error.details.fields).toEqual(["categories.1.registrationUrl"]);
    });
  });

  it("a repost needs a name or a source account", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const noSource = { sourceTakenOn: null };

      const namedId = await createPublished(lombaFields([newShapeCabang()], noSource));
      const accountId = await createPublished(
        lombaFields([newShapeCabang()], {
          ...noSource,
          organizerDisplayName: null,
          sourceAccount: "@himpunancontoh",
        }),
      );
      const neitherId = await createDraft(
        lombaFields([newShapeCabang()], { ...noSource, organizerDisplayName: null }),
      );
      const neither = await publishRepost(neitherId);
      const nulled = await patchRepost(namedId, {
        organizerDisplayName: null,
        sourceAccount: null,
      });

      for (const publishedId of [namedId, accountId]) {
        expect(await rowOf(tx, publishedId)).toMatchObject({
          status: "published",
          sourcePlatform: null,
          sourceTakenOn: null,
          originalPostUrl: null,
        });
      }
      expect(neither.body.error.details.fields).toEqual(["organizerDisplayName"]);
      expect(nulled.body.error.code).toBe("repost_publish_incomplete");
      expect(nulled.body.error.details.fields).toEqual(["organizerDisplayName"]);
      expect((await rowOf(tx, namedId)).organizerDisplayName).toBe("Himpunan Contoh");
    });
  });

  it("a cabang with no topic is stored as not stated and publishes", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const unmovedId = await createDraft(lombaFields([newShapeCabang({ topics: [] })]));
      await plantUnmovedRepost(tx, unmovedId, { registrationUrl: freshSignUpUrl() });
      const newShapeId = await createDraft(lombaFields([newShapeCabang({ topics: [] })]));
      const unflaggedId = await createDraft(lombaFields([newShapeCabang()]));
      const [unflagged] = await cabangRowsOf(tx, unflaggedId);
      if (!unflagged) throw new Error("No cabang row");
      await tx
        .delete(schema.competitionCategoryTopics)
        .where(eq(schema.competitionCategoryTopics.categoryId, unflagged.id));

      for (const competitionId of [unmovedId, newShapeId]) {
        expect((await cabangRowsOf(tx, competitionId))[0]?.topicsNotStated).toBe(true);
        expect((await publishRepost(competitionId)).status).toBe(200);
      }
      expect((await cabangRowsOf(tx, unflaggedId))[0]?.topicsNotStated).toBe(false);
      expect((await publishRepost(unflaggedId)).status).toBe(200);
      expect((await cabangRowsOf(tx, unflaggedId))[0]?.topicsNotStated).toBe(true);
      await checkDeferredConstraints(tx);
    });
  });

  it("a save names the changed cabang fields", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const competitionId = await createDraft(lombaFields([newShapeCabang()]));
      await plantUnmovedRepost(tx, competitionId, {
        registrationUrl: freshSignUpUrl(),
        registrationStartDate: futureDate(1),
        eventStartDate: futureDate(30),
        location: "offline",
        locationCity: "Bandung",
        description: "Deskripsi umum lomba",
      });
      const stored = await loadRepostCategories(tx, competitionId);
      const viewed = viewRepostCabang(await rowOf(tx, competitionId), stored);
      const categories = viewed.map((cabang) => ({
        ...requestCabangOf(cabang),
        registrationUrl: freshSignUpUrl(),
      }));

      expect((await patchRepost(competitionId, { categories })).status).toBe(200);
      const firstRows = await updateAuditRowsOf(tx, competitionId);
      expect((await patchRepost(competitionId, { categories })).status).toBe(200);
      const allRows = await updateAuditRowsOf(tx, competitionId);

      expect(firstRows).toHaveLength(1);
      expect(firstRows[0]?.metadata).toMatchObject({ cabangFields: ["registrationUrl"] });
      const secondRows = allRows.filter((row) => row.id !== firstRows[0]?.id);
      expect(secondRows).toHaveLength(1);
      expect(secondRows[0]?.metadata).not.toHaveProperty("cabang");
      expect(secondRows[0]?.metadata).not.toHaveProperty("cabangFields");
    });
  });

  it("a save refuses the guidebook file of another repost", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const otherId = await createDraft(lombaFields([newShapeCabang()]));
      const foreignFileId = await plantGuidebookFile(tx, otherId);
      const competitionId = await createDraft(lombaFields([newShapeCabang()]));
      const before = await cabangRowsOf(tx, competitionId);

      const refused = await patchRepost(competitionId, {
        categories: [newShapeCabang({ title: "Diubah" })],
        guidebooks: [{ name: "Panduan", fileId: foreignFileId }],
      });

      expect(refused.status).toBe(400);
      expect(refused.body.error.code).toBe("repost_invalid_value");
      expect(refused.body.error.message).toBe(FOREIGN_FILE_MESSAGE);
      expect(refused.body.error.details.fields).toEqual(["guidebooks.0.fileId"]);
      expect(await cabangRowsOf(tx, competitionId)).toEqual(before);
    });
  });

  it("a repost whose every cabang link is listed is refused at publish", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const firstUrl = freshSignUpUrl();
      const secondUrl = freshSignUpUrl();
      const listedId = await createDraft(
        lombaFields([
          newShapeCabang({ registrationUrl: firstUrl }),
          newShapeCabang({ registrationUrl: secondUrl }),
        ]),
      );
      const oneCabangUrl = freshSignUpUrl();
      const oneCabangId = await createDraft(
        lombaFields([newShapeCabang({ registrationUrl: oneCabangUrl })]),
      );
      const halfUrl = freshSignUpUrl();
      const halfId = await createDraft(
        lombaFields([newShapeCabang({ registrationUrl: halfUrl }), newShapeCabang()]),
      );
      await plantLiveCabangHolder(tx, firstUrl);
      await plantHolder(tx, { rowUrl: secondUrl, isMoved: false });
      await plantLiveCabangHolder(tx, oneCabangUrl);
      await plantLiveCabangHolder(tx, halfUrl);

      const listed = await publishRepost(listedId);
      const oneCabang = await publishRepost(oneCabangId);
      const half = await publishRepost(halfId);

      expect(listed.body.error.code).toBe("repost_link_exists");
      expect((await rowOf(tx, listedId)).status).toBe("draft");
      expect(oneCabang.body.error.code).toBe("repost_link_exists");
      expect(half.status).toBe(200);
    });
  });

  it("a link of a removed listing is refused and the cabang named", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const removals = [
        {
          takenDownKind: "organizer_request" as const,
          reason: "Tautan ini pernah diturunkan atas permintaan penyelenggara.",
        },
        {
          takenDownKind: "staff" as const,
          reason: "Tautan ini sudah dipakai info lomba yang diturunkan tim Lombakita.",
        },
      ];

      for (const { takenDownKind, reason } of removals) {
        const removedUrl = freshSignUpUrl();
        const competitionId = await createDraft(
          lombaFields([
            newShapeCabang(),
            newShapeCabang({ title: "Cabang Debat", registrationUrl: removedUrl }),
          ]),
        );
        await plantHolder(tx, { cabangUrl: removedUrl, isMoved: true, takenDownKind });

        const refused = await publishRepost(competitionId);

        expect(refused.body.error.code).toBe("repost_link_removed");
        expect(refused.body.error.message).toBe(`Cabang "Cabang Debat": ${reason}`);
        expect(refused.body.error.details.fields).toEqual(["categories.1.registrationUrl"]);
      }
    });
  });

  it("a save of a listing is not locked by a later catalogue", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const registrationUrl = freshSignUpUrl();
      const cabang = newShapeCabang({ registrationUrl });
      const competitionId = await createPublished(lombaFields([cabang]));
      await plantLiveCabangHolder(tx, registrationUrl);
      const heldUrl = freshSignUpUrl();
      await plantLiveCabangHolder(tx, heldUrl);

      const again = await patchRepost(competitionId, { categories: [cabang] });
      const changed = await patchRepost(competitionId, {
        categories: [newShapeCabang({ registrationUrl: heldUrl })],
      });

      expect(again.status).toBe(200);
      expect(changed.body.error.code).toBe("repost_link_exists");
    });
  });

  it("a restore checks every cabang link", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const urls = [freshSignUpUrl(), freshSignUpUrl()];
      const competitionId = await createPublished(
        lombaFields(urls.map((registrationUrl) => newShapeCabang({ registrationUrl }))),
      );
      expect((await takeDownAsStaff(competitionId)).status).toBe(200);
      for (const url of urls) await plantLiveCabangHolder(tx, url);

      const restored = await restoreRepost(competitionId);

      expect(restored.body.error.code).toBe("repost_link_exists");
      expect((await rowOf(tx, competitionId)).takenDownAt).not.toBeNull();
    });
  });

  const buildDispute = async (
    tx: Database,
    firstClaimAction: "move" | "take_down",
  ): Promise<{ firstClaimId: string; secondClaimId: string; signUpUrl: string }> => {
    const staffId = await stageStaff(tx);
    const signUpUrl = freshSignUpUrl();
    const competitionId = await createPublished(
      lombaFields([newShapeCabang({ registrationUrl: signUpUrl })], {
        organizerWebsiteUrl: `https://${ORGANIZER_DOMAIN}`,
      }),
    );
    const first = await seedClaimant(tx);
    actAs(first.userId, "candidate");
    const firstClaim = await fileClaim(competitionId, {
      method: "organization_email",
      claimAction: firstClaimAction,
      ...(firstClaimAction === "move" ? { targetInstitutionId: first.workspaceId } : {}),
    });
    actAs(staffId, "platform_ops");
    const approved = await approve(firstClaim.body.claimId);
    expect(approved.status).toBe(200);
    const second = await seedClaimant(tx);
    actAs(second.userId, "candidate");
    const secondClaim = await fileClaim(competitionId, {
      method: "staff_check",
      claimAction: "move",
      targetInstitutionId: second.workspaceId,
    });
    expect(secondClaim.body.outcome).toBe("disputed");
    actAs(staffId, "platform_ops");
    return {
      firstClaimId: firstClaim.body.claimId,
      secondClaimId: secondClaim.body.claimId,
      signUpUrl,
    };
  };

  it("an overturn checks every cabang link", async () => {
    await inRollback(async (tx) => {
      const dispute = await buildDispute(tx, "move");
      await plantLiveCabangHolder(tx, dispute.signUpUrl);

      const overturned = await overturn(dispute.secondClaimId);

      expect(overturned.body.error.code).toBe("repost_link_exists");
      expect(await claimStatusOf(tx, dispute.firstClaimId)).toBe("approved");
      expect(await claimStatusOf(tx, dispute.secondClaimId)).toBe("disputed");
    });
  });

  it("a dispute approved after a takedown checks every cabang link", async () => {
    await inRollback(async (tx) => {
      const dispute = await buildDispute(tx, "take_down");
      await plantLiveCabangHolder(tx, dispute.signUpUrl);

      const overturned = await overturn(dispute.secondClaimId);

      expect(overturned.body.error.code).toBe("repost_link_exists");
      expect(await claimStatusOf(tx, dispute.firstClaimId)).toBe("approved");
      expect(await claimStatusOf(tx, dispute.secondClaimId)).toBe("disputed");
    });
  });

  it("a repost with results on the last day of its event can be saved again", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const lastDay = futureDate(32);
      const competitionId = await createDraft(lombaFields([newShapeCabang()]));
      const cabang = newShapeCabang({
        eventStartDate: futureDate(30),
        eventEndDate: lastDay,
        resultAnnouncementDate: lastDay,
      });

      const saved = await patchRepost(competitionId, { categories: [cabang] });
      const retitled = await patchRepost(competitionId, { title: `Lomba Poster ${freshPart()}` });

      expect(saved.status).toBe(200);
      expect(retitled.status).toBe(200);
      const [storedCabang] = await cabangRowsOf(tx, competitionId);
      expect(storedCabang?.resultAnnouncementAt).toEqual(wibMidnight(lastDay));
      expect((await rowOf(tx, competitionId)).resultAnnouncementAt).toEqual(wibMidnight(lastDay));
    });
  });

  it("an old repost whose awarding date is the last day of its event can be saved as it is viewed", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const lastDay = futureDate(32);
      const competitionId = await createDraft(lombaFields([newShapeCabang()]));
      await plantUnmovedRepost(tx, competitionId, {
        registrationUrl: freshSignUpUrl(),
        eventStartDate: futureDate(30),
        eventEndDate: lastDay,
        awardingDate: lastDay,
      });
      expect(await rowOf(tx, competitionId)).toMatchObject({
        awardingAt: wibMidnight(lastDay),
        resultAnnouncementAt: null,
      });
      const stored = await loadRepostCategories(tx, competitionId);
      const viewed = viewRepostCabang(await rowOf(tx, competitionId), stored);
      const categories = viewed.map(requestCabangOf);

      const saved = await patchRepost(competitionId, { categories });

      expect(saved.status).toBe(200);
      const [storedCabang] = await cabangRowsOf(tx, competitionId);
      expect(storedCabang?.resultAnnouncementAt).toEqual(wibMidnight(lastDay));
    });
  });

  it("an unmoved repost holds no link through its cabang", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const registrationUrl = freshSignUpUrl();
      await plantHolder(tx, { cabangUrl: registrationUrl, isMoved: false });

      const competitionId = await createDraft(lombaFields([newShapeCabang({ registrationUrl })]));

      expect((await publishRepost(competitionId)).status).toBe(200);
    });
  });
});
