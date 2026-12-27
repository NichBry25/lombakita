// @vitest-environment node
//
// THE PENDING EDIT NOTICES OF A PUBLISHED COMPETITION, THROUGH THE REAL ROUTES, AGAINST A REAL
// POSTGRES.
//
// Every competition is created through createCompetitionDraft, every cabang is written through the
// categories route, a competition-level edit goes through the competition PATCH route and a published
// competition is reached through the publish route. Every test runs inside a transaction that is
// always rolled back.
//
// Rows that no production path reaches are written directly: the cancel time of a cabang, because
// the cancel path needs a participation shortfall that these fixtures do not build.

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { TransactionRollbackError, asc, eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import type { AuthenticatedSession } from "@/server/auth/access-core";
import * as schema from "@/server/db/schema";
import {
  competitionCategories,
  competitions,
  financeFeeRules,
  institutionMemberships,
  institutionPaymentInstructions,
  institutions,
  pendingCabangEditNotices,
  users,
} from "@/server/db/schema";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";
import { shownFeeTermsOf } from "@/server/testing/shown-fee-terms";
import type { Database } from "@/server/db/client";
import { INSUFFICIENT_PARTICIPANTS_REASON } from "@/lib/competitions/competition-participation";

const DATABASE_URL = TEST_DATABASE_URL;
const client = DATABASE_URL ? postgres(DATABASE_URL, { max: 1 }) : null;
const db = client ? drizzle(client, { schema }) : null;

afterAll(async () => {
  await client?.end();
});

const inRollback = async (body: (tx: Database) => Promise<void>): Promise<void> => {
  if (!db) throw new Error("no database");
  try {
    await db.transaction(async (tx) => {
      await body(tx as unknown as Database);
      tx.rollback();
    });
  } catch (error) {
    if (!(error instanceof TransactionRollbackError)) throw error;
  }
};

// Hoisted because the auth adapter calls `getDb()` while this file's own imports are still being
// evaluated, before any module-scope `let` is assigned.
const routeState = vi.hoisted(() => ({
  transaction: null as Database | null,
  actorUserId: null as string | null,
  testRunStarted: false,
}));

const batchControl = vi.hoisted(() => ({ fail: false }));

const enqueueSpies = vi.hoisted(() => ({
  enqueueCompetitionEdited: vi.fn(),
  enqueueCompetitionCancelled: vi.fn(),
  enqueueCompetitionSearchSync: vi.fn(),
  enqueueTeamInvitationDispatch: vi.fn(),
  enqueueRegistrationConfirmed: vi.fn(),
  enqueueRegistrationCancelled: vi.fn(),
  enqueuePaymentProofSubmitted: vi.fn(),
  enqueuePaymentOutcome: vi.fn(),
}));

vi.mock("@/server/async/enqueue", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/async/enqueue")>();
  return { ...actual, ...enqueueSpies };
});

vi.mock("@/server/competitions/cabang-edit-notice-batch", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/server/competitions/cabang-edit-notice-batch")>();
  return {
    ...actual,
    recordCabangEditNotices: async (
      ...args: Parameters<typeof actual.recordCabangEditNotices>
    ): Promise<void> => {
      if (batchControl.fail) throw new Error("notice row refused");
      return actual.recordCabangEditNotices(...args);
    },
    recordCompetitionWideEditNotices: async (
      ...args: Parameters<typeof actual.recordCompetitionWideEditNotices>
    ): Promise<void> => {
      if (batchControl.fail) throw new Error("notice row refused");
      return actual.recordCompetitionWideEditNotices(...args);
    },
  };
});

vi.mock("@/server/storage/r2.client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/storage/r2.client")>()),
  headObject: vi.fn(async () => ({
    sizeBytes: 2048,
    contentType: "image/jpeg",
    lastModified: new Date(),
  })),
  deleteObject: vi.fn(async () => undefined),
}));

vi.mock("@/server/db/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/db/client")>();
  return {
    ...actual,
    getDb: () => {
      if (routeState.transaction) return routeState.transaction;
      if (!routeState.testRunStarted) return actual.getDb();
      throw new Error("a route read the database outside a test");
    },
  };
});

vi.mock("@/server/auth/session", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/auth/session")>()),
  requireAuthenticatedSession: async () => {
    if (!routeState.actorUserId) throw new Error("a route ran with no session staged");
    return {
      user: { id: routeState.actorUserId, role: "recruiter" },
    } as unknown as AuthenticatedSession;
  },
  requireSessionRole: async () => {
    if (!routeState.actorUserId) throw new Error("a route ran with no session staged");
    return {
      user: { id: routeState.actorUserId, role: "candidate" },
    } as unknown as AuthenticatedSession;
  },
}));

import {
  GET as getCategoriesRoute,
  PUT as putCategoriesRoute,
} from "@/app/api/v1/competitions/[competitionId]/categories/route";
import { PATCH as patchCompetitionRoute } from "@/app/api/v1/competitions/[competitionId]/route";
import { POST as publishRoute } from "@/app/api/v1/institutions/[institutionSlug]/competitions/[competitionId]/publish/route";
import {
  createCompetitionDraft,
  updateCompetitionDraft,
} from "@/server/competitions/competition-service";
import { setCompetitionEligibilityForEditor } from "@/server/competitions/competition-eligibility-service";
import { replaceCompetitionContactsForEditor } from "@/server/competitions/competition-contacts-service";
import { recordCabangEditNotices } from "@/server/competitions/cabang-edit-notice-batch";
import { runPendingNoticeSweep } from "@/server/notifications/pending-notice-sweep";

beforeAll(() => {
  routeState.testRunStarted = true;
});

beforeEach(() => {
  routeState.transaction = null;
  routeState.actorUserId = null;
  batchControl.fail = false;
  for (const spy of Object.values(enqueueSpies)) {
    spy.mockReset();
    spy.mockResolvedValue({});
  }
});

let seq = 0;
const uniqueSuffix = (): string => `${Date.now().toString(36)}${seq++}`;

const DAY_MS = 24 * 60 * 60 * 1000;

// ── Dates ────────────────────────────────────────────────────────────────────────────────────
// Every date is counted from one WIB day 90 days ahead, so the suite never runs past its own dates.

const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;
const BASE_DATE = new Date(Date.now() + 90 * DAY_MS + WIB_OFFSET_MS).toISOString().slice(0, 10);

const dateAfter = (days: number): string =>
  new Date(new Date(`${BASE_DATE}T00:00:00Z`).getTime() + days * DAY_MS).toISOString().slice(0, 10);

const wibInstantOf = (days: number, time: string): Date =>
  new Date(`${dateAfter(days)}T${time}:00+07:00`);

// R of the entry: 10:00 WIB on the base day, a whole minute.
const R = wibInstantOf(0, "10:00");

// ── Seeds ────────────────────────────────────────────────────────────────────────────────────

type Host = {
  ownerId: string;
  staffId: string;
  institutionId: string;
  institutionSlug: string;
  feeRuleId: string | null;
};

const seedUser = async (tx: Database, label: string): Promise<string> => {
  const id = uniqueSuffix();
  const [user] = await tx
    .insert(users)
    .values({
      email: `cabang_${label}_${id}@example.test`,
      username: `cabang_${label}_${id}`,
      emailVerified: new Date(),
      role: "recruiter",
      candidateVerifiedAt: new Date(),
      recruiterVerifiedAt: new Date(),
      recruiterVerificationTier: "elevated",
    })
    .returning({ id: users.id });
  return user!.id;
};

const seedHost = async (tx: Database): Promise<Host> => {
  const id = uniqueSuffix();
  const ownerId = await seedUser(tx, "owner");
  const staffId = await seedUser(tx, "staff");
  const [institution] = await tx
    .insert(institutions)
    .values({
      slug: `cabang-inst-${id}`,
      institutionType: "company",
      displayName: `Cabang ${id}`,
      verificationStatus: "verified",
    })
    .returning({ id: institutions.id, slug: institutions.slug });
  await tx.insert(institutionMemberships).values([
    {
      institutionId: institution!.id,
      userId: ownerId,
      membershipRole: "institution_owner",
      status: "active",
    },
    {
      institutionId: institution!.id,
      userId: staffId,
      membershipRole: "institution_staff",
      status: "active",
    },
  ]);
  await tx.insert(institutionPaymentInstructions).values({
    institutionId: institution!.id,
    bankName: "Bank Contoh",
    accountNumber: "1234567890",
    accountHolderName: "Panitia Lomba",
  });
  const [rule] = await tx
    .insert(financeFeeRules)
    .values({
      institutionId: institution!.id,
      currency: "IDR",
      basisPoints: 250,
      flatAmount: 0,
      effectiveFrom: new Date(Date.now() - 30 * DAY_MS),
    })
    .returning({ id: financeFeeRules.id });
  return {
    ownerId,
    staffId,
    institutionId: institution!.id,
    institutionSlug: institution!.slug,
    feeRuleId: rule!.id,
  };
};

// A draft that passes today's publish checklist, created through the production path.
const createDraft = async (tx: Database, host: Host): Promise<string> => {
  const draft = await createCompetitionDraft(
    host.ownerId,
    {
      institutionSlug: host.institutionSlug,
      title: "Olimpiade Sains Nasional",
      description: "Deskripsi lomba untuk pengujian.",
      slug: null,
      topics: ["essay", "debate"],
      mode: "individual",
      registrationStartAt: new Date(Date.now() + DAY_MS),
      registrationEndAt: R,
      eventStartAt: wibInstantOf(5, "10:00"),
      eventEndAt: wibInstantOf(7, "10:00"),
      resultAnnouncementAt: wibInstantOf(9, "10:00"),
    },
    tx,
  );
  await updateCompetitionDraft(host.ownerId, draft.id, { location: "online" }, tx);
  await setCompetitionEligibilityForEditor(host.ownerId, draft.id, { audience: ["umum"] }, tx);
  await replaceCompetitionContactsForEditor(
    host.ownerId,
    draft.id,
    { contacts: [{ name: "Panitia Uji", phone: "081234567890", roleLabel: "Panitia" }] },
    tx,
  );
  return draft.id;
};

// ── Routes ───────────────────────────────────────────────────────────────────────────────────

type Answer = { status: number; body: Record<string, unknown> };

const answerOf = async (response: Response): Promise<Answer> => ({
  status: response.status,
  body: (await response.json()) as Record<string, unknown>,
});

const stageActor = (tx: Database, actorUserId: string): void => {
  routeState.transaction = tx;
  routeState.actorUserId = actorUserId;
};

type CabangRequest = Record<string, unknown>;
type StoredCabang = CabangRequest & { id: string };

const putCategories = async (
  tx: Database,
  actorUserId: string,
  competitionId: string,
  categories: CabangRequest[],
): Promise<Answer> => {
  stageActor(tx, actorUserId);
  const response = await putCategoriesRoute(
    new Request(`https://lombakita.test/api/v1/competitions/${competitionId}/categories`, {
      method: "PUT",
      headers: { "content-type": "application/json", "X-Expected-User-Id": actorUserId },
      body: JSON.stringify({ categories }),
    }),
    { params: Promise.resolve({ competitionId }) },
  );
  return answerOf(response);
};

const patchCompetition = async (
  tx: Database,
  actorUserId: string,
  competitionId: string,
  body: Record<string, unknown>,
): Promise<Answer> => {
  stageActor(tx, actorUserId);
  const response = await patchCompetitionRoute(
    new Request(`https://lombakita.test/api/v1/competitions/${competitionId}`, {
      method: "PATCH",
      headers: { "content-type": "application/json", "X-Expected-User-Id": actorUserId },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ competitionId }) },
  );
  return answerOf(response);
};

const publish = async (tx: Database, host: Host, competitionId: string): Promise<Answer> => {
  stageActor(tx, host.ownerId);
  const shownTerms = await shownFeeTermsOf(tx, host.institutionId, competitionId);
  const response = await publishRoute(
    new Request(
      `https://lombakita.test/api/v1/institutions/${host.institutionSlug}/competitions/${competitionId}/publish`,
      {
        method: "POST",
        headers: { "content-type": "application/json", "X-Expected-User-Id": host.ownerId },
        body: JSON.stringify({ feeDisclosureAcknowledged: false, ...shownTerms }),
      },
    ),
    {
      params: Promise.resolve({
        institutionSlug: host.institutionSlug,
        competitionId,
      }),
    },
  );
  return answerOf(response);
};

// ── Cabang requests ──────────────────────────────────────────────────────────────────────────

const withChange = (cabang: StoredCabang, change: CabangRequest): CabangRequest => ({
  ...cabang,
  ...change,
});

const cabangOf = async (
  tx: Database,
  host: Host,
  competitionId: string,
): Promise<StoredCabang[]> => {
  stageActor(tx, host.ownerId);
  const response = await getCategoriesRoute(
    new Request(`https://lombakita.test/api/v1/competitions/${competitionId}/categories`),
    { params: Promise.resolve({ competitionId }) },
  );
  const answer = await answerOf(response);
  expect(answer.status).toBe(200);
  return answer.body.categories as StoredCabang[];
};

// A cabang request that passes every rule of a draft and of a published competition.
const newCabang = (title: string, overrides: CabangRequest = {}): CabangRequest => ({
  title,
  registrationEnd: { date: dateAfter(3), time: null },
  submissionDeadline: { date: dateAfter(6), time: null },
  audience: ["umum"],
  mode: "individual",
  feeState: "free",
  topics: ["essay"],
  description: null,
  minimumParticipantEntries: null,
  resultAnnouncement: { date: dateAfter(10), time: null },
  ...overrides,
});

const saveOk = async (
  tx: Database,
  host: Host,
  competitionId: string,
  categories: CabangRequest[],
): Promise<StoredCabang[]> => {
  const answer = await putCategories(tx, host.ownerId, competitionId, categories);
  expect(answer.status).toBe(200);
  return answer.body.categories as StoredCabang[];
};

// A draft with Biologi (free, individual) and Fisika (team of 2 to 4, minimum 3), both complete.
const draftWithTwoCabang = async (
  tx: Database,
  host: Host,
): Promise<{ competitionId: string; biologi: StoredCabang; fisika: StoredCabang }> => {
  const competitionId = await createDraft(tx, host);
  const [first] = await cabangOf(tx, host, competitionId);
  const saved = await saveOk(tx, host, competitionId, [
    {
      ...first!,
      ...newCabang("Biologi", { registrationEnd: { date: dateAfter(1), time: null } }),
    },
    newCabang("Fisika", {
      mode: "team",
      minTeamSize: 2,
      maxTeamSize: 4,
      minimumParticipantEntries: 3,
    }),
  ]);
  return { competitionId, biologi: saved[0]!, fisika: saved[1]! };
};

const publishedWithTwoCabang = async (tx: Database, host: Host) => {
  const draft = await draftWithTwoCabang(tx, host);
  const published = await publish(tx, host, draft.competitionId);
  expect(published.status).toBe(200);
  enqueueSpies.enqueueCompetitionEdited.mockClear();
  return draft;
};

// ── Row readers ──────────────────────────────────────────────────────────────────────────────

const categoryRowsOf = (tx: Database, competitionId: string) =>
  tx
    .select()
    .from(competitionCategories)
    .where(eq(competitionCategories.competitionId, competitionId))
    .orderBy(asc(competitionCategories.position));

const competitionRowOf = async (tx: Database, competitionId: string) => {
  const [row] = await tx.select().from(competitions).where(eq(competitions.id, competitionId));
  return row!;
};

const pendingEditsOf = (tx: Database, competitionId: string) =>
  tx
    .select({
      categoryId: pendingCabangEditNotices.categoryId,
      competitionId: pendingCabangEditNotices.competitionId,
      changedFields: pendingCabangEditNotices.changedFields,
      firstAt: pendingCabangEditNotices.firstAt,
      lastEditAt: pendingCabangEditNotices.lastEditAt,
    })
    .from(pendingCabangEditNotices)
    .where(eq(pendingCabangEditNotices.competitionId, competitionId))
    .orderBy(asc(pendingCabangEditNotices.categoryId));

const statusOf = (work: Promise<Answer>): Promise<number | "threw"> =>
  work.then(
    (answer) => answer.status,
    () => "threw" as const,
  );

describe.skipIf(skipWithoutDatabase)("the pending edit notices of a published cabang", () => {
  it("a published cabang save records its changed fields for that cabang only", async () => {
    await inRollback(async (tx) => {
      const host = await seedHost(tx);
      const { competitionId, biologi, fisika } = await publishedWithTwoCabang(tx, host);

      const answer = await putCategories(tx, host.ownerId, competitionId, [
        biologi,
        withChange(fisika, { maxTeamSize: 5 }),
      ]);

      const rows = await pendingEditsOf(tx, competitionId);
      expect(answer.status).toBe(200);
      expect(
        rows.map((row) => ({
          categoryId: row.categoryId,
          competitionId: row.competitionId,
          changedFields: row.changedFields,
        })),
      ).toEqual([{ categoryId: fisika.id, competitionId, changedFields: ["maxTeamSize"] }]);
      expect(enqueueSpies.enqueueCompetitionEdited).not.toHaveBeenCalled();
    });
  });

  it("a cabang save names the cabang's own title and description", async () => {
    await inRollback(async (tx) => {
      const host = await seedHost(tx);
      const { competitionId, biologi, fisika } = await publishedWithTwoCabang(tx, host);

      const answer = await putCategories(tx, host.ownerId, competitionId, [
        withChange(biologi, { title: "Biologi Dasar", description: "Deskripsi baru." }),
        fisika,
      ]);

      const rows = await pendingEditsOf(tx, competitionId);
      expect(answer.status).toBe(200);
      expect(
        rows.map((row) => ({ categoryId: row.categoryId, fields: row.changedFields })),
      ).toEqual([{ categoryId: biologi.id, fields: ["title", "description"] }]);
    });
  });

  it("a second edit merges the names into the same row", async () => {
    await inRollback(async (tx) => {
      const host = await seedHost(tx);
      const { competitionId, biologi, fisika } = await publishedWithTwoCabang(tx, host);
      const first = await putCategories(tx, host.ownerId, competitionId, [
        biologi,
        withChange(fisika, { maxTeamSize: 5 }),
      ]);
      expect(first.status).toBe(200);
      const [rowAfterFirst] = await pendingEditsOf(tx, competitionId);
      const [storedBiologi, storedFisika] = first.body.categories as StoredCabang[];

      // The writer reads the JavaScript clock, so a plain timer separates the two edits.
      await new Promise((resolve) => setTimeout(resolve, 25));
      const second = await putCategories(tx, host.ownerId, competitionId, [
        storedBiologi!,
        withChange(storedFisika!, { description: "Deskripsi tim" }),
      ]);

      const rows = await pendingEditsOf(tx, competitionId);
      expect(second.status).toBe(200);
      expect(rows).toHaveLength(1);
      expect(rows[0]!.changedFields).toEqual(["maxTeamSize", "description"]);
      expect(rows[0]!.firstAt).toEqual(rowAfterFirst!.firstAt);
      expect(rows[0]!.lastEditAt.getTime()).toBeGreaterThan(rowAfterFirst!.lastEditAt.getTime());
    });
  });

  it("the writer keeps the first edit time and takes the clock of its caller", async () => {
    await inRollback(async (tx) => {
      const host = await seedHost(tx);
      const { competitionId, biologi } = await publishedWithTwoCabang(tx, host);
      const target = { competitionId, categoryId: biologi.id };

      await recordCabangEditNotices(
        tx,
        { ...target, changedFields: ["description"] },
        new Date("2026-12-10T03:00:00.000Z"),
      );
      await recordCabangEditNotices(
        tx,
        { ...target, changedFields: ["title", "description"] },
        new Date("2026-12-10T03:08:00.000Z"),
      );
      await recordCabangEditNotices(
        tx,
        { ...target, changedFields: [] },
        new Date("2026-12-10T03:09:00.000Z"),
      );

      const rows = await pendingEditsOf(tx, competitionId);
      expect(rows).toHaveLength(1);
      expect(rows[0]!.changedFields).toEqual(["description", "title"]);
      expect(rows[0]!.firstAt).toEqual(new Date("2026-12-10T03:00:00.000Z"));
      expect(rows[0]!.lastEditAt).toEqual(new Date("2026-12-10T03:08:00.000Z"));
    });
  });

  it("a group link address change records groupLinks", async () => {
    await inRollback(async (tx) => {
      const host = await seedHost(tx);
      const { competitionId, biologi, fisika } = await publishedWithTwoCabang(tx, host);

      const answer = await putCategories(tx, host.ownerId, competitionId, [
        withChange(biologi, { groupLinks: [{ url: "https://t.me/grupbaru", description: null }] }),
        fisika,
      ]);

      const rows = await pendingEditsOf(tx, competitionId);
      expect(answer.status).toBe(200);
      expect(rows.map((row) => row.changedFields)).toEqual([["groupLinks"]]);
    });
  });

  it("a draft save records nothing", async () => {
    await inRollback(async (tx) => {
      const host = await seedHost(tx);
      const { competitionId, biologi, fisika } = await draftWithTwoCabang(tx, host);

      const answer = await putCategories(tx, host.ownerId, competitionId, [
        biologi,
        withChange(fisika, { maxTeamSize: 3 }),
      ]);

      expect(answer.status).toBe(200);
      expect(await pendingEditsOf(tx, competitionId)).toEqual([]);
    });
  });

  it("a published competition patch records its fields for every cabang that is not cancelled", async () => {
    await inRollback(async (tx) => {
      const host = await seedHost(tx);
      const { competitionId, biologi, fisika } = await publishedWithTwoCabang(tx, host);
      // Stand-in: no cancel path is run, because it needs a participation shortfall. The database
      // holds a cancel at or after the close of its cabang.
      await tx
        .update(competitionCategories)
        .set({
          cancelledAt: sql`${competitionCategories.registrationEndAt} + interval '1 minute'`,
          cancellationReason: INSUFFICIENT_PARTICIPANTS_REASON,
        })
        .where(eq(competitionCategories.id, fisika.id));

      const answer = await patchCompetition(tx, host.ownerId, competitionId, {
        description: "Ringkasan baru.",
      });

      const rows = await pendingEditsOf(tx, competitionId);
      expect(answer.status).toBe(200);
      expect((await competitionRowOf(tx, competitionId)).description).toBe("Ringkasan baru.");
      expect(
        rows.map((row) => ({ categoryId: row.categoryId, fields: row.changedFields })),
      ).toEqual([{ categoryId: biologi.id, fields: ["description"] }]);
    });
  });

  it("a cabang save whose notice row cannot be written is not applied", async () => {
    await inRollback(async (tx) => {
      const host = await seedHost(tx);
      const { competitionId, biologi, fisika } = await publishedWithTwoCabang(tx, host);
      const before = await categoryRowsOf(tx, competitionId);
      batchControl.fail = true;

      const outcome = await statusOf(
        putCategories(tx, host.ownerId, competitionId, [
          biologi,
          withChange(fisika, { maxTeamSize: 5 }),
        ]),
      );

      batchControl.fail = false;
      const after = await categoryRowsOf(tx, competitionId);
      expect(outcome).not.toBe(200);
      expect(after[1]!.maxTeamSize).toBe(before[1]!.maxTeamSize);
      expect(await pendingEditsOf(tx, competitionId)).toEqual([]);
    });
  });

  it("a competition patch whose notice row cannot be written is not applied", async () => {
    await inRollback(async (tx) => {
      const host = await seedHost(tx);
      const { competitionId } = await publishedWithTwoCabang(tx, host);
      const before = await competitionRowOf(tx, competitionId);
      batchControl.fail = true;

      const outcome = await statusOf(
        patchCompetition(tx, host.ownerId, competitionId, { description: "Ringkasan baru." }),
      );

      batchControl.fail = false;
      expect(outcome).not.toBe(200);
      expect((await competitionRowOf(tx, competitionId)).description).toBe(before.description);
      expect(await pendingEditsOf(tx, competitionId)).toEqual([]);
    });
  });

  it("an edit made through the route is claimed by the sweep ten minutes later", async () => {
    await inRollback(async (tx) => {
      const host = await seedHost(tx);
      const { competitionId, biologi, fisika } = await publishedWithTwoCabang(tx, host);
      const answer = await putCategories(tx, host.ownerId, competitionId, [
        biologi,
        withChange(fisika, { maxTeamSize: 5 }),
      ]);
      expect(answer.status).toBe(200);
      const [row] = await pendingEditsOf(tx, competitionId);

      await runPendingNoticeSweep(new Date(Date.now() + 11 * 60 * 1000), tx);

      // Rows of other tests may be claimed in the same transaction, so only this competition counts.
      const calls = enqueueSpies.enqueueCompetitionEdited.mock.calls
        .map(([job]) => job as { competitionId: string })
        .filter((job) => job.competitionId === competitionId);
      expect(calls).toEqual([
        {
          competitionId,
          categoryId: fisika.id,
          changedFields: ["maxTeamSize"],
          epoch: row!.lastEditAt.getTime(),
        },
      ]);
      expect(await pendingEditsOf(tx, competitionId)).toEqual([]);
    });
  });
});
