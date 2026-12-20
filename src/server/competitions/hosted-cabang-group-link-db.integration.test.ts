// @vitest-environment node
//
// THE GROUP LINK OF A HOSTED CABANG: HOW IT IS SAVED AND WHERE IT NEVER APPEARS, AGAINST A REAL POSTGRES.
//
// Every competition is created through createCompetitionDraft, every cabang is written through the
// categories route and a competition is published through the publish route. The public detail and
// the search document are read through the code the pages and the sync job call. Every test runs
// inside a transaction that is always rolled back, so nothing it seeds survives it.

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { TransactionRollbackError, and, asc, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import type { AuthenticatedSession } from "@/server/auth/access-core";
import * as schema from "@/server/db/schema";
import {
  competitionCategories,
  competitionCategoryGroupLinks,
  competitions,
  financeFeeRules,
  institutionMemberships,
  institutionPaymentInstructions,
  institutions,
  users,
} from "@/server/db/schema";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";
import { shownFeeTermsOf } from "@/server/testing/shown-fee-terms";
import type { Database } from "@/server/db/client";

const client = TEST_DATABASE_URL ? postgres(TEST_DATABASE_URL, { max: 1 }) : null;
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

const enqueueSpies = vi.hoisted(() => ({
  enqueueCompetitionEdited: vi.fn(),
  enqueueCompetitionSearchSync: vi.fn(),
}));

vi.mock("@/server/async/enqueue", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/async/enqueue")>();
  const spiedEnqueues = Object.fromEntries(
    Object.keys(actual)
      .filter((name) => name.startsWith("enqueue"))
      .map((name) => [name, vi.fn(async () => ({}))]),
  );
  return { ...actual, ...spiedEnqueues, ...enqueueSpies };
});

const batchSpies = vi.hoisted(() => ({
  recordCabangEditNotices: vi.fn(async (..._args: unknown[]) => undefined),
  recordCompetitionWideEditNotices: vi.fn(async (..._args: unknown[]) => undefined),
}));

vi.mock("@/server/competitions/cabang-edit-notice-batch", () => batchSpies);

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

vi.mock("@/server/auth/session", async (importOriginal) => {
  const stagedUserId = (): string => {
    if (!routeState.actorUserId) throw new Error("a route ran with no session staged");
    return routeState.actorUserId;
  };
  return {
    ...(await importOriginal<typeof import("@/server/auth/session")>()),
    requireAuthenticatedSession: async () =>
      ({ user: { id: stagedUserId(), role: "recruiter" } }) as unknown as AuthenticatedSession,
    requireSessionRole: async () =>
      ({ user: { id: stagedUserId(), role: "candidate" } }) as unknown as AuthenticatedSession,
  };
});

import {
  GET as getCategoriesRoute,
  PUT as putCategoriesRoute,
} from "@/app/api/v1/competitions/[competitionId]/categories/route";
import { POST as publishRoute } from "@/app/api/v1/institutions/[institutionSlug]/competitions/[competitionId]/publish/route";
import { getPublicCompetitionDetail } from "@/server/competitions/competition-public-service";
import { setCompetitionEligibilityForEditor } from "@/server/competitions/competition-eligibility-service";
import { replaceCompetitionContactsForEditor } from "@/server/competitions/competition-contacts-service";
import {
  createCompetitionDraft,
  updateCompetitionDraft,
} from "@/server/competitions/competition-service";
import { loadPublicCategoryViews } from "@/server/reposts/repost-public-read";
import {
  COMPETITION_INDEX_COLUMNS,
  toCompetitionIndexDocument,
} from "@/server/search/competition-index-documents";

beforeAll(() => {
  routeState.testRunStarted = true;
});

beforeEach(() => {
  routeState.transaction = null;
  routeState.actorUserId = null;
  for (const spy of Object.values(enqueueSpies)) {
    spy.mockReset();
    spy.mockResolvedValue({});
  }
  for (const spy of Object.values(batchSpies)) {
    spy.mockClear();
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

// ── Seeds ────────────────────────────────────────────────────────────────────────────────────

type Host = {
  ownerId: string;
  institutionId: string;
  institutionSlug: string;
};

const seedHostUser = async (tx: Database): Promise<string> => {
  const id = uniqueSuffix();
  const [user] = await tx
    .insert(users)
    .values({
      email: `grouplink_owner_${id}@example.test`,
      username: `grouplink_owner_${id}`,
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
  const ownerId = await seedHostUser(tx);
  const [institution] = await tx
    .insert(institutions)
    .values({
      slug: `grouplink-inst-${id}`,
      institutionType: "company",
      displayName: `Tautan Grup ${id}`,
      verificationStatus: "verified",
    })
    .returning({ id: institutions.id, slug: institutions.slug });
  await tx.insert(institutionMemberships).values({
    institutionId: institution!.id,
    userId: ownerId,
    membershipRole: "institution_owner",
    status: "active",
  });
  await tx.insert(institutionPaymentInstructions).values({
    institutionId: institution!.id,
    bankName: "Bank Contoh",
    accountNumber: "1234567890",
    accountHolderName: "Panitia Lomba",
  });
  await tx.insert(financeFeeRules).values({
    institutionId: institution!.id,
    currency: "IDR",
    basisPoints: 250,
    flatAmount: 0,
    effectiveFrom: new Date(Date.now() - 30 * DAY_MS),
  });
  return { ownerId, institutionId: institution!.id, institutionSlug: institution!.slug };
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
type StoredCabang = CabangRequest & { id: string; title: string; groupLink: string | null };

const putCategories = async (
  tx: Database,
  host: Host,
  competitionId: string,
  categories: CabangRequest[],
): Promise<Answer> => {
  stageActor(tx, host.ownerId);
  const response = await putCategoriesRoute(
    new Request(`https://lombakita.test/api/v1/competitions/${competitionId}/categories`, {
      method: "PUT",
      headers: { "content-type": "application/json", "X-Expected-User-Id": host.ownerId },
      body: JSON.stringify({ categories }),
    }),
    { params: Promise.resolve({ competitionId }) },
  );
  return answerOf(response);
};

const getCategories = async (tx: Database, host: Host, competitionId: string): Promise<Answer> => {
  stageActor(tx, host.ownerId);
  const response = await getCategoriesRoute(
    new Request(`https://lombakita.test/api/v1/competitions/${competitionId}/categories`),
    { params: Promise.resolve({ competitionId }) },
  );
  return answerOf(response);
};

const publishOk = async (tx: Database, host: Host, competitionId: string): Promise<void> => {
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
    { params: Promise.resolve({ institutionSlug: host.institutionSlug, competitionId }) },
  );
  const answer = await answerOf(response);
  expect(answer.status).toBe(200);
};

// ── Competitions ─────────────────────────────────────────────────────────────────────────────

const newCabang = (title: string, overrides: CabangRequest = {}): CabangRequest => ({
  title,
  registrationEnd: { date: dateAfter(15), time: null },
  submissionDeadline: { date: dateAfter(24), time: null },
  audience: ["umum"],
  mode: "individual",
  feeState: "free",
  topics: ["essay"],
  description: null,
  minimumParticipantEntries: null,
  resultAnnouncement: { date: dateAfter(27), time: null },
  ...overrides,
});

const createDraft = async (tx: Database, host: Host): Promise<string> => {
  const draft = await createCompetitionDraft(
    host.ownerId,
    {
      institutionSlug: host.institutionSlug,
      title: "Olimpiade Sains Nasional",
      description: "Deskripsi lomba untuk pengujian.",
      slug: null,
      topics: ["essay"],
      mode: "individual",
      registrationStartAt: new Date(Date.now() - DAY_MS),
      registrationEndAt: wibInstantOf(15, "10:00"),
      eventStartAt: wibInstantOf(20, "10:00"),
      eventEndAt: wibInstantOf(25, "10:00"),
      resultAnnouncementAt: wibInstantOf(27, "10:00"),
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

const firstCabangIdOf = async (tx: Database, competitionId: string): Promise<string> => {
  const [first] = await tx
    .select({ id: competitionCategories.id })
    .from(competitionCategories)
    .where(eq(competitionCategories.competitionId, competitionId));
  return first!.id;
};

const storedLinksOf = async (tx: Database, competitionId: string): Promise<(string | null)[]> => {
  const rows = await tx
    .select({ groupLink: competitionCategories.groupLink })
    .from(competitionCategories)
    .where(eq(competitionCategories.competitionId, competitionId))
    .orderBy(competitionCategories.position);
  return rows.map((row) => row.groupLink);
};

// A draft whose only cabang is Biologi, holding the given link.
const draftWithBiologi = async (
  tx: Database,
  host: Host,
  groupLink: string | null,
  overrides: CabangRequest = {},
): Promise<{ competitionId: string; biologiId: string }> => {
  const competitionId = await createDraft(tx, host);
  const biologiId = await firstCabangIdOf(tx, competitionId);
  const answer = await putCategories(tx, host, competitionId, [
    { id: biologiId, ...newCabang("Biologi", { groupLink, ...overrides }) },
  ]);
  expect(answer.status).toBe(200);
  return { competitionId, biologiId };
};

const STORED_LINK = "https://chat.whatsapp.com/ABC123";

const errorOf = (answer: Answer) =>
  answer.body.error as { code?: string; message?: string; details?: { fields?: string[] } };

describe.skipIf(skipWithoutDatabase)("the group link of a hosted cabang is saved", () => {
  it("a draft save stores the link trimmed and the editor read returns it", async () => {
    await inRollback(async (tx) => {
      const host = await seedHost(tx);
      const competitionId = await createDraft(tx, host);
      const biologiId = await firstCabangIdOf(tx, competitionId);

      const saved = await putCategories(tx, host, competitionId, [
        { id: biologiId, ...newCabang("Biologi", { groupLink: `  ${STORED_LINK}  ` }) },
      ]);
      const read = await getCategories(tx, host, competitionId);

      const linkOfAnswer = (answer: Answer) =>
        (answer.body.categories as StoredCabang[]).map((cabang) => cabang.groupLink);
      expect({
        savedStatus: saved.status,
        saved: linkOfAnswer(saved),
        read: linkOfAnswer(read),
        row: await storedLinksOf(tx, competitionId),
      }).toEqual({
        savedStatus: 200,
        saved: [STORED_LINK],
        read: [STORED_LINK],
        row: [STORED_LINK],
      });
    });
  });

  it("a refused link leaves the stored link as it was", async () => {
    await inRollback(async (tx) => {
      const host = await seedHost(tx);
      const { competitionId, biologiId } = await draftWithBiologi(tx, host, STORED_LINK);
      const tooLong = `https://${"a".repeat(2049 - "https://".length)}`;
      const httpMessage = "Tautan grup harus diawali http:// atau https://.";
      const refused: { groupLink: unknown; message: string }[] = [
        { groupLink: "javascript:alert(1)", message: httpMessage },
        { groupLink: "ftp://chat.example/g", message: httpMessage },
        { groupLink: "chat.whatsapp.com/ABC123", message: httpMessage },
        { groupLink: "https://user:pass@chat.whatsapp.com/ABC123", message: httpMessage },
        {
          groupLink: tooLong,
          message: "Tautan grup terlalu panjang. Maksimal 2048 karakter.",
        },
        { groupLink: 5, message: "Tautan grup harus berupa teks." },
      ];

      for (const { groupLink, message } of refused) {
        const answer = await putCategories(tx, host, competitionId, [
          { id: biologiId, ...newCabang("Biologi", { groupLink }) },
        ]);

        expect(answer.status).toBe(400);
        expect({
          status: answer.status,
          code: errorOf(answer).code,
          message: errorOf(answer).message,
          fields: errorOf(answer).details?.fields,
          row: await storedLinksOf(tx, competitionId),
        }).toEqual({
          status: 400,
          code: "competition_invalid_value",
          message,
          fields: ["categories.0.groupLink"],
          row: [STORED_LINK],
        });
      }
    });
  });

  it("a link of 2048 characters is stored", async () => {
    await inRollback(async (tx) => {
      const host = await seedHost(tx);
      const competitionId = await createDraft(tx, host);
      const biologiId = await firstCabangIdOf(tx, competitionId);
      const longest = `https://${"a".repeat(2048 - "https://".length)}`;

      const answer = await putCategories(tx, host, competitionId, [
        { id: biologiId, ...newCabang("Biologi", { groupLink: longest }) },
      ]);

      expect(answer.status).toBe(200);
      expect(await storedLinksOf(tx, competitionId)).toEqual([longest]);
    });
  });

  it("a blank link is stored as null", async () => {
    await inRollback(async (tx) => {
      const host = await seedHost(tx);
      const { competitionId, biologiId } = await draftWithBiologi(tx, host, STORED_LINK);

      const rowsAfter: (string | null)[][] = [];
      for (const blank of ["", "   ", null]) {
        await putCategories(tx, host, competitionId, [
          { id: biologiId, ...newCabang("Biologi", { groupLink: STORED_LINK }) },
        ]);
        const answer = await putCategories(tx, host, competitionId, [
          { id: biologiId, ...newCabang("Biologi", { groupLink: blank }) },
        ]);
        expect(answer.status).toBe(200);
        rowsAfter.push(await storedLinksOf(tx, competitionId));
      }

      expect(rowsAfter).toEqual([[null], [null], [null]]);
    });
  });

  it("a published competition saves a changed address and records the tautan grup notice", async () => {
    await inRollback(async (tx) => {
      const host = await seedHost(tx);
      const { competitionId, biologiId } = await draftWithBiologi(tx, host, null, {
        mode: "team",
        minTeamSize: 2,
        maxTeamSize: 3,
        groupLinks: [{ url: STORED_LINK, description: null }],
      });
      await publishOk(tx, host, competitionId);
      const stored = (await getCategories(tx, host, competitionId)).body
        .categories as StoredCabang[];
      batchSpies.recordCabangEditNotices.mockClear();

      const relinked = await putCategories(tx, host, competitionId, [
        { ...stored[0]!, groupLinks: [{ url: "https://t.me/grupbaru", description: null }] },
      ]);

      expect({
        status: relinked.status,
        stored: await storedGroupLinksOf(tx, biologiId),
        notices: batchSpies.recordCabangEditNotices.mock.calls.map(
          (call) => (call[1] as { changedFields: string[] }).changedFields,
        ),
      }).toEqual({
        status: 200,
        stored: [{ url: "https://t.me/grupbaru", description: null }],
        notices: [["groupLinks"]],
      });

      const relinkedStored = relinked.body.categories as StoredCabang[];
      const withRaisedMaximum = await putCategories(tx, host, competitionId, [
        {
          ...relinkedStored[0]!,
          groupLinks: [{ url: "https://t.me/grupketiga", description: null }],
          maxTeamSize: 5,
        },
      ]);

      expect(withRaisedMaximum.status).toBe(200);
      expect(batchSpies.recordCabangEditNotices).toHaveBeenCalledTimes(2);
      const secondInput = batchSpies.recordCabangEditNotices.mock.calls[1]![1] as {
        changedFields: string[];
      };
      expect(secondInput.changedFields).toContain("groupLinks");
    });
  });

  it("a host whose trust was removed cannot change the group link of a published cabang", async () => {
    await inRollback(async (tx) => {
      const host = await seedHost(tx);
      const { competitionId } = await draftWithBiologi(tx, host, STORED_LINK);
      await publishOk(tx, host, competitionId);
      const stored = (await getCategories(tx, host, competitionId)).body
        .categories as StoredCabang[];
      // Planted: staff remove host trust through a screen this file does not drive.
      await tx
        .update(users)
        .set({ hostTrustRemovedAt: new Date() })
        .where(eq(users.id, host.ownerId));
      batchSpies.recordCabangEditNotices.mockClear();

      for (const groupLink of ["https://t.me/grupbaru", null]) {
        const answer = await putCategories(tx, host, competitionId, [{ ...stored[0]!, groupLink }]);

        expect(answer.status).toBe(403);
        expect({
          status: answer.status,
          code: errorOf(answer).code,
          message: errorOf(answer).message,
          fields: errorOf(answer).details?.fields,
          row: await storedLinksOf(tx, competitionId),
          editNotices: batchSpies.recordCabangEditNotices.mock.calls.length,
        }).toEqual({
          status: 403,
          code: "competition_public_edit_blocked_trust_removed",
          message:
            "A host whose trust staff removed cannot change what the public reads on a published competition",
          fields: ["groupLink"],
          row: [STORED_LINK],
          editNotices: 0,
        });
      }
    });
  });

  it("a link with whitespace or a control character inside it is refused and the stored link stays", async () => {
    await inRollback(async (tx) => {
      const host = await seedHost(tx);
      const { competitionId, biologiId } = await draftWithBiologi(tx, host, STORED_LINK);
      const refused = [
        "https://chat.whatsapp.com/ABC123\nIni teks lain",
        "https://chat.whatsapp.com/ABC 123",
        "https://chat.whatsapp.com/ABC\t123",
        "https://chat.whatsapp.com/ABC\u0000123",
        "https://chat.whatsapp.com/ABC\u{a0}123",
      ];

      for (const groupLink of refused) {
        const answer = await putCategories(tx, host, competitionId, [
          { id: biologiId, ...newCabang("Biologi", { groupLink }) },
        ]);

        expect(answer.status).toBe(400);
        expect({
          status: answer.status,
          code: errorOf(answer).code,
          message: errorOf(answer).message,
          fields: errorOf(answer).details?.fields,
          row: await storedLinksOf(tx, competitionId),
        }).toEqual({
          status: 400,
          code: "competition_invalid_value",
          message: "Tautan grup harus diawali http:// atau https://.",
          fields: ["categories.0.groupLink"],
          row: [STORED_LINK],
        });
      }
    });
  });
});

const LINK_BIOLOGI = "https://chat.whatsapp.com/BiologiGroup1";
const LINK_FISIKA = "https://t.me/fisikagroup";

const publishedWithLinks = async (tx: Database): Promise<{ host: Host; competitionId: string }> => {
  const host = await seedHost(tx);
  const competitionId = await createDraft(tx, host);
  const firstId = await firstCabangIdOf(tx, competitionId);
  const saved = await putCategories(tx, host, competitionId, [
    { id: firstId, ...newCabang("Biologi", { groupLink: LINK_BIOLOGI }) },
    newCabang("Fisika", { groupLink: LINK_FISIKA }),
  ]);
  expect(saved.status).toBe(200);
  await publishOk(tx, host, competitionId);
  return { host, competitionId };
};

const slugOf = async (tx: Database, competitionId: string): Promise<string> => {
  const [row] = await tx
    .select({ slug: competitions.slug })
    .from(competitions)
    .where(eq(competitions.id, competitionId));
  return row!.slug;
};

describe.skipIf(skipWithoutDatabase)("the group link of a hosted cabang is never public", () => {
  it("the public detail of a published competition holds no group link", async () => {
    await inRollback(async (tx) => {
      const { host, competitionId } = await publishedWithLinks(tx);
      const editorLinks = (
        (await getCategories(tx, host, competitionId)).body.categories as StoredCabang[]
      ).map((cabang) => cabang.groupLink);

      const detail = await getPublicCompetitionDetail(
        host.institutionSlug,
        await slugOf(tx, competitionId),
        tx,
      );
      const views = await loadPublicCategoryViews(tx, competitionId);

      expect(editorLinks).toEqual([LINK_BIOLOGI, LINK_FISIKA]);
      expect(detail!.cabang).toHaveLength(2);
      for (const view of [...detail!.cabang, ...views]) {
        expect(Object.keys(view)).not.toContain("groupLink");
      }
      const serialized = JSON.stringify({ detail, views });
      expect(serialized).not.toContain(LINK_BIOLOGI);
      expect(serialized).not.toContain(LINK_FISIKA);
    });
  });

  it("the search document of a hosted competition holds no group link", async () => {
    await inRollback(async (tx) => {
      const { competitionId } = await publishedWithLinks(tx);

      const [row] = await tx
        .select(COMPETITION_INDEX_COLUMNS)
        .from(competitions)
        .innerJoin(institutions, eq(institutions.id, competitions.institutionId))
        .where(eq(competitions.id, competitionId));
      const document = toCompetitionIndexDocument(row!);

      expect(Object.keys(document).sort()).toEqual([
        "categoryTitles",
        "createdAt",
        "deadline",
        "description",
        "featuredOrder",
        "id",
        "institutionName",
        "institutionSlug",
        "isFeatured",
        "mode",
        "slug",
        "status",
        "title",
        "topics",
      ]);
      const serialized = JSON.stringify(document);
      expect(serialized).not.toContain(LINK_BIOLOGI);
      expect(serialized).not.toContain(LINK_FISIKA);
    });
  });
});

const storedGroupLinksOf = async (
  tx: Database,
  categoryId: string,
): Promise<{ url: string; description: string | null }[]> =>
  tx
    .select({
      url: competitionCategoryGroupLinks.url,
      description: competitionCategoryGroupLinks.description,
    })
    .from(competitionCategoryGroupLinks)
    .where(eq(competitionCategoryGroupLinks.categoryId, categoryId))
    .orderBy(asc(competitionCategoryGroupLinks.position));

const WHATSAPP_LINK = { url: "https://chat.whatsapp.com/A", description: null };
const TELEGRAM_LINK = { url: "https://t.me/B", description: "Kanal pengumuman" };

const draftWithBiologiLinks = (
  tx: Database,
  host: Host,
  groupLinks: unknown,
): Promise<{ competitionId: string; biologiId: string }> =>
  draftWithBiologi(tx, host, null, { groupLinks });

describe.skipIf(skipWithoutDatabase)("the group links of a hosted cabang are saved", () => {
  it("a draft save stores the links in the order sent, trimmed, a blank description as null", async () => {
    await inRollback(async (tx) => {
      const host = await seedHost(tx);
      const competitionId = await createDraft(tx, host);
      const biologiId = await firstCabangIdOf(tx, competitionId);

      const answer = await putCategories(tx, host, competitionId, [
        {
          id: biologiId,
          ...newCabang("Biologi", {
            groupLinks: [
              { url: "  https://chat.whatsapp.com/A  ", description: "  Grup WhatsApp " },
              { url: "https://t.me/B", description: "  " },
            ],
          }),
        },
      ]);

      expect(answer.status).toBe(200);
      expect(await storedGroupLinksOf(tx, biologiId)).toEqual([
        { url: "https://chat.whatsapp.com/A", description: "Grup WhatsApp" },
        { url: "https://t.me/B", description: null },
      ]);
    });
  });

  it("a cabang added on a draft save stores its links", async () => {
    await inRollback(async (tx) => {
      const host = await seedHost(tx);
      const competitionId = await createDraft(tx, host);
      const biologiId = await firstCabangIdOf(tx, competitionId);

      const answer = await putCategories(tx, host, competitionId, [
        { id: biologiId, ...newCabang("Biologi") },
        newCabang("Kimia", {
          groupLinks: [{ url: "https://t.me/KimiaUji", description: "Grup Kimia" }],
        }),
      ]);

      expect(answer.status).toBe(200);
      const [kimia] = await tx
        .select({ id: competitionCategories.id })
        .from(competitionCategories)
        .where(
          and(
            eq(competitionCategories.competitionId, competitionId),
            eq(competitionCategories.title, "Kimia"),
          ),
        );
      expect(await storedGroupLinksOf(tx, kimia!.id)).toEqual([
        { url: "https://t.me/KimiaUji", description: "Grup Kimia" },
      ]);
    });
  });

  it("an address typed with a capital first letter is stored and read back unchanged", async () => {
    await inRollback(async (tx) => {
      const host = await seedHost(tx);
      const competitionId = await createDraft(tx, host);
      const biologiId = await firstCabangIdOf(tx, competitionId);

      const answer = await putCategories(tx, host, competitionId, [
        {
          id: biologiId,
          ...newCabang("Biologi", {
            groupLinks: [{ url: "Https://chat.whatsapp.com/AbC", description: null }],
          }),
        },
      ]);

      expect(answer.status).toBe(200);
      expect(await storedGroupLinksOf(tx, biologiId)).toEqual([
        { url: "Https://chat.whatsapp.com/AbC", description: null },
      ]);
    });
  });

  it("a save without the list keeps the stored links, and an empty list clears them", async () => {
    await inRollback(async (tx) => {
      const host = await seedHost(tx);
      const { competitionId, biologiId } = await draftWithBiologiLinks(tx, host, [
        WHATSAPP_LINK,
        TELEGRAM_LINK,
      ]);

      const withoutList = await putCategories(tx, host, competitionId, [
        { id: biologiId, ...newCabang("Biologi") },
      ]);
      const keptLinks = await storedGroupLinksOf(tx, biologiId);
      const withEmptyList = await putCategories(tx, host, competitionId, [
        { id: biologiId, ...newCabang("Biologi", { groupLinks: [] }) },
      ]);

      expect(withoutList.status).toBe(200);
      expect(keptLinks).toEqual([WHATSAPP_LINK, TELEGRAM_LINK]);
      expect(withEmptyList.status).toBe(200);
      expect(await storedGroupLinksOf(tx, biologiId)).toEqual([]);
    });
  });

  it("a refused list leaves the stored links as they were", async () => {
    await inRollback(async (tx) => {
      const host = await seedHost(tx);
      const { competitionId, biologiId } = await draftWithBiologiLinks(tx, host, [WHATSAPP_LINK]);
      const sixDistinct = ["A", "B", "C", "D", "E", "F"].map((name) => ({
        url: `https://t.me/${name}`,
      }));
      const refused: { groupLinks: unknown; fields: string[] }[] = [
        { groupLinks: sixDistinct, fields: ["categories.0.groupLinks"] },
        {
          groupLinks: [{ url: "https://t.me/A" }, { description: "Grup tanpa alamat" }],
          fields: ["categories.0.groupLinks.1.url"],
        },
        {
          groupLinks: [{ url: "https://t.me/A" }, { url: "https://t.me/A" }],
          fields: ["categories.0.groupLinks.1.url"],
        },
        {
          groupLinks: [{ url: "https://t.me/A", description: "Grup\nWhatsApp" }],
          fields: ["categories.0.groupLinks.0.description"],
        },
        {
          groupLinks: [{ url: "ftp://chat.example/g" }],
          fields: ["categories.0.groupLinks.0.url"],
        },
      ];

      for (const { groupLinks, fields } of refused) {
        const answer = await putCategories(tx, host, competitionId, [
          { id: biologiId, ...newCabang("Biologi", { groupLinks }) },
        ]);

        expect({ status: answer.status, stored: await storedGroupLinksOf(tx, biologiId) }).toEqual({
          status: 400,
          stored: [WHATSAPP_LINK],
        });
        expect({
          status: answer.status,
          code: errorOf(answer).code,
          fields: errorOf(answer).details?.fields,
          stored: await storedGroupLinksOf(tx, biologiId),
        }).toEqual({
          status: 400,
          code: "competition_invalid_value",
          fields,
          stored: [WHATSAPP_LINK],
        });
      }
    });
  });

  it("an address without its two slashes or with a direction mark is refused under its key and leaves the stored links as they were", async () => {
    await inRollback(async (tx) => {
      const host = await seedHost(tx);
      const { competitionId, biologiId } = await draftWithBiologiLinks(tx, host, [WHATSAPP_LINK]);
      const noSlashesMessage = "Tautan grup harus diawali http:// atau https://.";
      const refused: { groupLinks: unknown; message: string; fields: string[] }[] = [
        {
          groupLinks: [{ url: "https:chat.whatsapp.com/x" }],
          message: noSlashesMessage,
          fields: ["categories.0.groupLinks.0.url"],
        },
        {
          groupLinks: [{ url: "https:\\\\chat.whatsapp.com/x" }],
          message: noSlashesMessage,
          fields: ["categories.0.groupLinks.0.url"],
        },
        {
          groupLinks: [{ url: "https:/chat.whatsapp.com/x" }],
          message: noSlashesMessage,
          fields: ["categories.0.groupLinks.0.url"],
        },
        {
          groupLinks: [{ url: "https://chat.whatsapp.com/A\u202EB" }],
          message: "Tautan grup memuat karakter tersembunyi. Ketik ulang tautannya.",
          fields: ["categories.0.groupLinks.0.url"],
        },
        {
          groupLinks: [{ url: "https://t.me/A", description: "Grup\u2066WhatsApp" }],
          message: "Keterangan tautan grup memuat karakter tersembunyi. Ketik ulang keterangannya.",
          fields: ["categories.0.groupLinks.0.description"],
        },
      ];

      for (const { groupLinks, message, fields } of refused) {
        const answer = await putCategories(tx, host, competitionId, [
          { id: biologiId, ...newCabang("Biologi", { groupLinks }) },
        ]);

        expect({ status: answer.status, stored: await storedGroupLinksOf(tx, biologiId) }).toEqual({
          status: 400,
          stored: [WHATSAPP_LINK],
        });
        expect({
          code: errorOf(answer).code,
          message: errorOf(answer).message,
          fields: errorOf(answer).details?.fields,
        }).toEqual({ code: "competition_invalid_value", message, fields });
      }
    });
  });

  it("a published competition keeps the list editable", async () => {
    await inRollback(async (tx) => {
      const host = await seedHost(tx);
      const { competitionId, biologiId } = await draftWithBiologiLinks(tx, host, [WHATSAPP_LINK]);
      await publishOk(tx, host, competitionId);
      const stored = (await getCategories(tx, host, competitionId)).body
        .categories as StoredCabang[];

      const answer = await putCategories(tx, host, competitionId, [
        {
          ...stored[0]!,
          groupLinks: [WHATSAPP_LINK, { url: "https://t.me/B", description: null }],
        },
      ]);

      expect(answer.status).toBe(200);
      expect(await storedGroupLinksOf(tx, biologiId)).toEqual([
        WHATSAPP_LINK,
        { url: "https://t.me/B", description: null },
      ]);
    });
  });

  it("a published competition records no notice for a description-only edit or a new order", async () => {
    await inRollback(async (tx) => {
      const host = await seedHost(tx);
      const { competitionId, biologiId } = await draftWithBiologi(tx, host, null, {
        groupLinks: [
          { url: "https://chat.whatsapp.com/A", description: "Grup lama" },
          { url: "https://t.me/B", description: null },
        ],
      });
      await publishOk(tx, host, competitionId);
      const stored = (await getCategories(tx, host, competitionId)).body
        .categories as StoredCabang[];
      batchSpies.recordCabangEditNotices.mockClear();
      const reorderedWithNewDescription = [
        { url: "https://t.me/B", description: null },
        { url: "https://chat.whatsapp.com/A", description: "Grup baru" },
      ];

      const answer = await putCategories(tx, host, competitionId, [
        { ...stored[0]!, groupLinks: reorderedWithNewDescription },
      ]);

      expect({
        status: answer.status,
        stored: await storedGroupLinksOf(tx, biologiId),
        notices: batchSpies.recordCabangEditNotices.mock.calls.length,
      }).toEqual({ status: 200, stored: reorderedWithNewDescription, notices: 0 });
    });
  });

  it("a published competition records the tautan grup notice when the last link is removed", async () => {
    await inRollback(async (tx) => {
      const host = await seedHost(tx);
      const { competitionId, biologiId } = await draftWithBiologi(tx, host, null, {
        groupLinks: [{ url: "https://chat.whatsapp.com/A", description: null }],
      });
      await publishOk(tx, host, competitionId);
      const stored = (await getCategories(tx, host, competitionId)).body
        .categories as StoredCabang[];
      batchSpies.recordCabangEditNotices.mockClear();

      const answer = await putCategories(tx, host, competitionId, [
        { ...stored[0]!, groupLinks: [] },
      ]);

      expect({
        status: answer.status,
        stored: await storedGroupLinksOf(tx, biologiId),
        notices: batchSpies.recordCabangEditNotices.mock.calls.map(
          (call) => (call[1] as { changedFields: string[] }).changedFields,
        ),
      }).toEqual({ status: 200, stored: [], notices: [["groupLinks"]] });
    });
  });

  it("a host whose trust was removed cannot change the group links of a published cabang", async () => {
    await inRollback(async (tx) => {
      const host = await seedHost(tx);
      const storedLinks = [
        { url: "https://chat.whatsapp.com/A", description: "Grup lama" },
        { url: "https://t.me/B", description: null },
      ];
      const { competitionId, biologiId } = await draftWithBiologiLinks(tx, host, storedLinks);
      await publishOk(tx, host, competitionId);
      const stored = (await getCategories(tx, host, competitionId)).body
        .categories as StoredCabang[];
      // Planted: staff remove host trust through a screen this file does not drive.
      await tx
        .update(users)
        .set({ hostTrustRemovedAt: new Date() })
        .where(eq(users.id, host.ownerId));
      const refusedLists = [
        [...storedLinks, { url: "https://t.me/C", description: null }],
        [{ url: "https://chat.whatsapp.com/A", description: "Grup baru" }, storedLinks[1]],
        [storedLinks[1], storedLinks[0]],
      ];

      for (const groupLinks of refusedLists) {
        const answer = await putCategories(tx, host, competitionId, [
          { ...stored[0]!, groupLinks },
        ]);

        expect(answer.status).toBe(403);
        expect({
          status: answer.status,
          code: errorOf(answer).code,
          fields: errorOf(answer).details?.fields,
          stored: await storedGroupLinksOf(tx, biologiId),
        }).toEqual({
          status: 403,
          code: "competition_public_edit_blocked_trust_removed",
          fields: ["groupLinks"],
          stored: storedLinks,
        });
      }

      const sameList = await putCategories(tx, host, competitionId, [
        { ...stored[0]!, groupLinks: storedLinks },
      ]);
      const noList = await putCategories(tx, host, competitionId, [
        { ...stored[0]!, groupLinks: undefined },
      ]);
      expect(sameList.status).toBe(200);
      expect(noList.status).toBe(200);
      expect(await storedGroupLinksOf(tx, biologiId)).toEqual(storedLinks);
    });
  });

  it("the public detail and the search document of a published competition hold none of the links", async () => {
    await inRollback(async (tx) => {
      const host = await seedHost(tx);
      const { competitionId } = await draftWithBiologiLinks(tx, host, [
        { url: "https://chat.whatsapp.com/PublikUji", description: "Grup rahasia uji" },
      ]);
      await publishOk(tx, host, competitionId);

      const detail = await getPublicCompetitionDetail(
        host.institutionSlug,
        await slugOf(tx, competitionId),
        tx,
      );
      const views = await loadPublicCategoryViews(tx, competitionId);
      const [row] = await tx
        .select(COMPETITION_INDEX_COLUMNS)
        .from(competitions)
        .innerJoin(institutions, eq(institutions.id, competitions.institutionId))
        .where(eq(competitions.id, competitionId));
      const document = toCompetitionIndexDocument(row!);

      expect(detail!.cabang).toHaveLength(1);
      const serialized = JSON.stringify({ detail, views, document });
      expect(serialized).not.toContain("chat.whatsapp.com/PublikUji");
      expect(serialized).not.toContain("Grup rahasia uji");
    });
  });
});
