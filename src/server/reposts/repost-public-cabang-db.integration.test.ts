// @vitest-environment node

// What the public reads answer for a repost whose cabang hold their own values, and for one whose
// values still stand on its row, against real rows. Every repost is written through the staff
// routes. A row is planted directly only where no production path reaches it, and each such place
// says so. Every test runs in a transaction that is rolled back.

import { randomUUID } from "node:crypto";
import { TransactionRollbackError, and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import * as schema from "@/server/db/schema";
import type { Database } from "@/server/db/client";
import { assertSessionRole, type AuthenticatedSession } from "@/server/auth/access-core";
import type { AppRole } from "@/lib/access/roles";
import { formatRupiah } from "@/lib/finance/payment-display";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";
import {
  asSentByRepostForm,
  plantUnmovedRepost,
  type UnmovedCabangAmounts,
} from "@/server/testing/repost-cabang-seed";

const routeState = vi.hoisted(() => ({
  transaction: null as Database | null,
  actorUserId: null as string | null,
  actorRole: "platform_ops" as string,
  viewer: null as { user: { id: string; role: string; verifiedRoles: string[] } } | null,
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
  headObject: async () => null,
  deleteObject: async () => undefined,
}));

vi.mock("@/server/db/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/db/client")>();
  return { ...actual, getDb: () => routeState.transaction ?? actual.getDb() };
});

vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
  permanentRedirect: () => {
    throw new Error("NEXT_REDIRECT");
  },
  useRouter: () => ({ replace: () => undefined }),
  usePathname: () => "/competitions/lombakita/lomba-uji",
  useSearchParams: () => new URLSearchParams(),
}));

// Everything handed to a client control is sent to the browser, shown or not. The two the page of
// a repost mounts for a visitor who is not signed in print what they are handed.
vi.mock("@/components/competitions/competition-card", async () => {
  const { createElement } = await import("react");
  return {
    CompetitionCard: (props: unknown) =>
      createElement("article", { "data-card-props": JSON.stringify(props) }),
  };
});
vi.mock("@/components/competitions/repost-takedown-request-dialog", async () => {
  const { createElement } = await import("react");
  return {
    RepostTakedownRequestButton: (props: unknown) =>
      createElement("button", { "data-takedown-props": JSON.stringify(props) }),
  };
});

vi.mock("@/server/auth/session", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/auth/session")>()),
  // The page is read with no session unless a test stages a viewer. The staff routes below read
  // requireSessionRole.
  getCurrentSession: async () => routeState.viewer,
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

import { POST as createRoute } from "@/app/api/platform-ops/reposts/route";
import { PATCH as patchRoute } from "@/app/api/platform-ops/reposts/[competitionId]/route";
import { POST as publishRoute } from "@/app/api/platform-ops/reposts/[competitionId]/publish/route";
import {
  getPublicCompetitionDetail,
  listPublicCompetitions,
  type PublicListingFilters,
} from "@/server/competitions/competition-public-service";
import {
  COMPETITION_INDEX_COLUMNS,
  publishedCompetitionsFilter,
  toCompetitionIndexDocument,
} from "@/server/search/competition-index-documents";
import {
  listSavedCompetitions,
  saveCompetition,
} from "@/server/saved-competitions/saved-competition-service";
import { getPublicRepostDetail, getPublicRepostTeaser } from "@/server/reposts/repost-public-read";
import { readOpenCompetition, searchOpenCompetitions } from "@/server/open-api/open-competitions";

import CompetitionDetailPage from "@/app/competitions/[institutionSlug]/[slug]/page";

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
  routeState.viewer = null;
});

const freshPart = (): string => randomUUID().slice(0, 8);

// ── Planted rows ─────────────────────────────────────────────────────────────────────────────

// Planted directly: no sign-up path creates a platform_ops or a candidate account here.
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

const stageStaff = async (tx: Database): Promise<void> => {
  routeState.actorUserId = await seedUser(tx, "ops_cabang_reads", "platform_ops");
  routeState.actorRole = "platform_ops";
};

// Planted directly: the upload of a guidebook file goes through storage.
const plantGuidebookFile = async (tx: Database, competitionId: string) => {
  const [row] = await tx
    .insert(schema.repostGuidebookFiles)
    .values({
      competitionId,
      r2Key: `repost-guidebooks/${competitionId}/${freshPart()}.pdf`,
      fileName: "panduan.pdf",
      contentType: "application/pdf",
      byteSize: 1000,
    })
    .returning({
      id: schema.repostGuidebookFiles.id,
      uploadedAt: schema.repostGuidebookFiles.uploadedAt,
    });
  if (!row) throw new Error("No file row");
  return row;
};

const houseWorkspaceOf = async (tx: Database) => {
  const [row] = await tx
    .select({ id: schema.institutions.id, slug: schema.institutions.slug })
    .from(schema.institutions)
    .where(eq(schema.institutions.isHouseWorkspace, true));
  if (!row) throw new Error("No house workspace row");
  return row;
};

const slugOf = async (tx: Database, competitionId: string): Promise<string> => {
  const [row] = await tx
    .select({ slug: schema.competitions.slug })
    .from(schema.competitions)
    .where(eq(schema.competitions.id, competitionId));
  if (!row) throw new Error("No competition row");
  return row.slug;
};

// ── Calls through the real handlers ──────────────────────────────────────────────────────────

const jsonRequest = (method: string, body?: unknown): Request =>
  new Request("http://localhost/api/platform-ops/reposts", {
    method,
    headers: { "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(asSentByRepostForm(body)) }),
  });

const paramsOf = (competitionId: string) => ({ params: Promise.resolve({ competitionId }) });

type ReplyBody = { repost: { id: string } };

const replyOf = async (response: Response): Promise<{ status: number; body: ReplyBody }> => ({
  status: response.status,
  body: (await response.json()) as ReplyBody,
});

const postDraft = async (body: unknown) => replyOf(await createRoute(jsonRequest("POST", body)));

const patchRepost = async (competitionId: string, body: unknown) =>
  replyOf(await patchRoute(jsonRequest("PATCH", body), paramsOf(competitionId)));

const publishRepost = async (competitionId: string) =>
  replyOf(await publishRoute(jsonRequest("POST"), paramsOf(competitionId)));

// ── The Lomba under test ─────────────────────────────────────────────────────────────────────

const futureDate = (days: number): string =>
  new Date(Date.now() + days * DAY_MS).toISOString().slice(0, 10);

const wibMidnight = (date: string): Date => new Date(`${date}T00:00:00+07:00`);
const wibLastMinute = (date: string): Date => new Date(`${date}T23:59:00+07:00`);

type Body = Record<string, unknown>;

const cabang = (title: string, closeDays: number, overrides: Body = {}): Body => ({
  title,
  registrationEnd: { date: futureDate(closeDays), time: null },
  audience: ["umum"],
  mode: "individual",
  feeState: "free",
  topics: ["design"],
  ...overrides,
});

const unmovedCabang = (): Body[] => [
  cabang("Cabang Pertama", 10),
  cabang("Cabang Kedua", 20, { description: "Uraian cabang kedua." }),
  cabang("Cabang Ketiga", 3),
];

// By position, the amounts the cabang above hold while their repost is unmoved.
const UNMOVED_AMOUNTS: UnmovedCabangAmounts[] = [
  { prizeFirstAmount: null, prizeTotalAmount: null },
  { prizeFirstAmount: 1_000_000, prizeTotalAmount: 3_000_000 },
];

const lombaFields = (overrides: Body = {}): Body => ({
  title: "Lomba Uji Bacaan Publik",
  organizerDisplayName: "Himpunan Uji",
  sourcePlatform: "instagram",
  sourceAccount: "@himpunanuji",
  originalPostUrl: `https://instagram.com/p/${freshPart()}`,
  ...overrides,
});

const unmovedValues = () => ({
  description: "Keterangan umum lomba uji.",
  registrationUrl: `https://lomba.example/daftar/${freshPart()}`,
  guidebookUrl: `https://panduan.example/${freshPart()}`,
  registrationStartDate: futureDate(-2),
  eventStartDate: futureDate(30),
  eventEndDate: futureDate(32),
  awardingDate: futureDate(41),
  location: "offline" as const,
  locationCity: "Bandung",
});

const listedGuidebook = () => ({
  name: "Panduan",
  url: `https://panduan.example/${freshPart()}`,
});

const ownValues = (overrides: Body): Body => ({
  registrationUrl: `https://lomba.example/daftar/${freshPart()}`,
  location: "offline",
  ...overrides,
});

const posterCabang = (overrides: Body = {}): Body =>
  cabang(
    "Cabang Poster",
    20,
    ownValues({
      registrationStartDate: futureDate(-1),
      eventStartDate: futureDate(30),
      eventEndDate: futureDate(31),
      resultAnnouncementDate: futureDate(40),
      locationCity: "Bandung",
      description: "Uraian cabang poster.",
      ...overrides,
    }),
  );

const FOUR_PRIZE_ROWS = [
  { title: "Juara 1", description: "Rp 2.000.000" },
  { title: "Juara 2", description: "Rp 1.000.000" },
  { title: "Juara 3", description: "Piala" },
  { title: "Favorit", description: "Kaus" },
];

const debateCabang = (overrides: Body = {}): Body =>
  cabang(
    "Cabang Debat",
    25,
    ownValues({
      registrationStartDate: futureDate(-3),
      eventStartDate: futureDate(28),
      eventEndDate: futureDate(33),
      resultAnnouncementDate: futureDate(39),
      locationCity: "Surabaya",
      prizes: FOUR_PRIZE_ROWS,
      ...overrides,
    }),
  );

// Each of these cabang holds its own link, dates, place and prize rows.
const movedRepostBody = (categories: Body[], overrides: Body = {}): Body =>
  lombaFields({ categories, ...overrides });

// The staff session is staged by the caller.
const publishLomba = async (body: Body): Promise<string> => {
  const created = await postDraft(body);
  expect(created.status).toBe(201);
  const competitionId = created.body.repost.id;
  const published = await publishRepost(competitionId);
  expect(published.status).toBe(200);
  return competitionId;
};

// A published repost whose link, dates, place and general description stand on its row.
const publishUnmovedLomba = async (
  tx: Database,
  body: Body = {},
  categories: Body[] = unmovedCabang(),
  amounts: UnmovedCabangAmounts[] = UNMOVED_AMOUNTS,
) => {
  const linked = categories.map((entry) => ({
    ...entry,
    registrationUrl: `https://lomba.example/daftar/${freshPart()}`,
  }));
  const competitionId = await publishLomba(lombaFields({ ...body, categories: linked }));
  const values = unmovedValues();
  await plantUnmovedRepost(tx, competitionId, values, amounts);
  return { competitionId, values };
};

const saveCabang = async (competitionId: string, categories: Body[]): Promise<void> => {
  const saved = await patchRepost(competitionId, { categories });
  expect(saved.status).toBe(200);
};

// ── Reads ────────────────────────────────────────────────────────────────────────────────────

const listed = async (tx: Database, filters: PublicListingFilters) => {
  const house = await houseWorkspaceOf(tx);
  const result = await listPublicCompetitions(
    { institutionSlug: house.slug, limit: 50, ...filters },
    tx,
  );
  return result.data;
};

const listedIds = async (tx: Database, filters: PublicListingFilters): Promise<string[]> =>
  (await listed(tx, filters)).map((item) => item.id);

const listItemOf = async (tx: Database, competitionId: string) => {
  const items = await listed(tx, { status: "all" });
  const item = items.find((entry) => entry.id === competitionId);
  if (!item) throw new Error("The repost is not listed");
  return item;
};

const searchDocumentOf = async (tx: Database, competitionId: string) => {
  const [indexRow] = await tx
    .select(COMPETITION_INDEX_COLUMNS)
    .from(schema.competitions)
    .innerJoin(schema.institutions, eq(schema.institutions.id, schema.competitions.institutionId))
    .where(and(eq(schema.competitions.id, competitionId), publishedCompetitionsFilter()));
  if (!indexRow) throw new Error("No index row");
  return toCompetitionIndexDocument(indexRow);
};

const pageHtmlOf = async (tx: Database, competitionId: string): Promise<string> => {
  const house = await houseWorkspaceOf(tx);
  const slug = await slugOf(tx, competitionId);
  const page = await CompetitionDetailPage({
    params: Promise.resolve({ institutionSlug: house.slug, slug }),
  });
  const markup = renderToStaticMarkup(createElement(UIPrimitivesProvider, null, page));
  return markup.replaceAll("&quot;", '"').replaceAll("&amp;", "&");
};

// Every answer a caller with no session can read about one repost.
const signedOutAnswersOf = async (tx: Database, competitionId: string) => {
  const house = await houseWorkspaceOf(tx);
  const slug = await slugOf(tx, competitionId);
  const listItem = await listItemOf(tx, competitionId);
  const shortRead = await getPublicRepostTeaser(competitionId, tx);
  const searchDocument = await searchDocumentOf(tx, competitionId);
  const apiSearch = await searchOpenCompetitions({
    institutionSlug: house.slug,
    status: "all",
    limit: 50,
  });
  const apiSearchItem = apiSearch.data.find((item) => item.slug === slug);
  const apiRead = await readOpenCompetition(house.slug, slug);
  if (!shortRead || !apiSearchItem || !apiRead) throw new Error("A public read gave nothing");
  const pageHtml = await pageHtmlOf(tx, competitionId);
  return {
    listItem: JSON.stringify(listItem),
    shortRead: JSON.stringify(shortRead),
    searchDocument: JSON.stringify(searchDocument),
    apiSearch: JSON.stringify(apiSearchItem),
    apiRead: JSON.stringify(apiRead),
    pageHtml,
    hasRegistration: shortRead.hasRegistration,
  };
};

const fullCabangOf = async (tx: Database, competitionId: string) => {
  const detail = await getPublicRepostDetail(competitionId, tx);
  if (!detail) throw new Error("No full read");
  return detail.categories;
};

const textPrizes = (rows: { title: string; description: string }[]) =>
  rows.map((row) => ({
    rankLabel: null,
    title: row.title,
    description: row.description,
    cashAmount: null,
    isCertificate: false,
  }));

const AMOUNT_ROWS = [
  { title: "Juara 1", description: formatRupiah(1_000_000, "IDR") },
  { title: "Total hadiah", description: formatRupiah(3_000_000, "IDR") },
];

const describeDb = describe.skipIf(skipWithoutDatabase);

describeDb("the public reads of a repost whose cabang hold their own values", () => {
  it("the list item of a moved repost spans its cabang and carries three prize rows", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const moved = await publishLomba(movedRepostBody([posterCabang(), debateCabang()]));
      const { competitionId: old } = await publishUnmovedLomba(tx);

      const item = await listItemOf(tx, moved);
      const oldItem = await listItemOf(tx, old);

      expect(item).toMatchObject({
        registrationStartAt: wibMidnight(futureDate(-3)),
        eventStartAt: wibMidnight(futureDate(28)),
        eventEndAt: wibLastMinute(futureDate(33)),
        resultAnnouncementAt: null,
        location: "offline",
        categoryCount: 2,
      });
      expect(item.prizeRows).toEqual(FOUR_PRIZE_ROWS.slice(0, 3));
      expect(item.cabangDates).toHaveLength(2);
      expect(Object.keys(item).sort()).toEqual(Object.keys(oldItem).sort());
    });
  });

  it("the list item of an old repost makes its prize rows from the amounts", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const { competitionId: withAmounts } = await publishUnmovedLomba(tx);
      const { competitionId: withoutAmounts } = await publishUnmovedLomba(
        tx,
        {},
        [cabang("Cabang Pertama", 10)],
        [],
      );

      expect((await listItemOf(tx, withAmounts)).prizeRows).toEqual(AMOUNT_ROWS);
      expect((await listItemOf(tx, withoutAmounts)).prizeRows).toEqual([]);
    });
  });

  it("a search finds no number, link or account name of a repost description", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const description =
        "Hubungi CP 081234567890 atau bit.ly/lombauji dan @panitiauji untuk pendaftaran.";
      const moved = await publishLomba(movedRepostBody([posterCabang({ description })]));
      const { competitionId: old } = await publishUnmovedLomba(tx);
      // Planted directly: a repost saved before its cabang held the values keeps this text on its row.
      await tx
        .update(schema.competitions)
        .set({ description })
        .where(eq(schema.competitions.id, old));
      const hidden = ["0812", "081234567890", "bit.ly", "lombauji", "panitiauji"];

      for (const competitionId of [moved, old]) {
        for (const q of hidden) {
          const found = await listedIds(tx, { status: "all", q });
          expect(found, q).not.toContain(competitionId);
        }
        for (const q of ["pendaftaran", "Hubungi CP"]) {
          const found = await listedIds(tx, { status: "all", q });
          expect(found, q).toContain(competitionId);
        }
        const searchDocument = await searchDocumentOf(tx, competitionId);
        for (const piece of hidden) {
          expect(searchDocument.description).not.toContain(piece);
        }
        expect(searchDocument.description).toContain("pendaftaran");
      }
    });
  });

  it("a filter matches a moved repost through any one cabang", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const openOnline = cabang(
        "Cabang Daring",
        3,
        ownValues({ registrationStartDate: futureDate(-1), location: "online" }),
      );
      const laterOffline = cabang(
        "Cabang Luring",
        20,
        ownValues({ registrationStartDate: futureDate(5), locationCity: "Bandung" }),
      );
      const moved = await publishLomba(movedRepostBody([openOnline, laterOffline]));
      const { competitionId: old } = await publishUnmovedLomba(tx);

      expect(await listedIds(tx, { status: "closing" })).toContain(moved);
      expect(await listedIds(tx, { status: "upcoming" })).toContain(moved);
      expect(await listedIds(tx, { location: "online" })).toContain(moved);
      expect(await listedIds(tx, { location: "offline" })).toContain(moved);
      expect(await listedIds(tx, { status: "open" })).not.toContain(moved);
      expect(await listedIds(tx, { location: "hybrid" })).not.toContain(moved);
      expect(await listedIds(tx, { status: "open" })).toContain(old);
      expect(await listedIds(tx, { location: "offline" })).toContain(old);
      expect(await listedIds(tx, { status: "upcoming" })).not.toContain(old);
      expect(await listedIds(tx, { location: "online" })).not.toContain(old);
    });
  });

  it("the search finds a moved repost by the text of a cabang and not by the general text of its row", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const { competitionId } = await publishUnmovedLomba(tx);
      await saveCabang(competitionId, [posterCabang(), debateCabang()]);

      expect(await listedIds(tx, { status: "all", q: "poster." })).toContain(competitionId);
      expect(await listedIds(tx, { status: "all", q: "Keterangan umum" })).not.toContain(
        competitionId,
      );
    });
  });

  it("the full read gives each cabang its own values", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const first = posterCabang();
      const second = debateCabang();
      const moved = await publishLomba(movedRepostBody([first, second]));
      const { competitionId: old, values } = await publishUnmovedLomba(tx);

      const movedCabang = await fullCabangOf(tx, moved);
      const oldCabangViews = await fullCabangOf(tx, old);

      expect(movedCabang).toHaveLength(2);
      expect(movedCabang[0]).toMatchObject({
        registrationUrl: first.registrationUrl,
        registrationStartAt: wibMidnight(futureDate(-1)),
        eventStartAt: wibMidnight(futureDate(30)),
        eventEndAt: wibLastMinute(futureDate(31)),
        resultAnnouncementAt: wibMidnight(futureDate(40)),
        location: "offline",
        locationCity: "Bandung",
        prizes: [],
        prizeTotalAmount: null,
        prizeFirstAmount: null,
      });
      expect(movedCabang[1]).toMatchObject({
        registrationUrl: second.registrationUrl,
        registrationStartAt: wibMidnight(futureDate(-3)),
        eventStartAt: wibMidnight(futureDate(28)),
        eventEndAt: wibLastMinute(futureDate(33)),
        resultAnnouncementAt: wibMidnight(futureDate(39)),
        location: "offline",
        locationCity: "Surabaya",
        prizeTotalAmount: null,
        prizeFirstAmount: null,
      });
      expect(movedCabang[1]?.prizes).toEqual(textPrizes(FOUR_PRIZE_ROWS));

      expect(oldCabangViews).toHaveLength(3);
      for (const view of oldCabangViews) {
        expect(view).toMatchObject({
          registrationUrl: values.registrationUrl,
          registrationStartAt: wibMidnight(futureDate(-2)),
          eventStartAt: wibMidnight(futureDate(30)),
          eventEndAt: wibLastMinute(futureDate(32)),
          resultAnnouncementAt: wibMidnight(futureDate(41)),
          location: "offline",
          locationCity: "Bandung",
        });
      }
      expect(oldCabangViews.map((view) => view.description)).toEqual([
        "Keterangan umum lomba uji.",
        "Uraian cabang kedua.",
        "Keterangan umum lomba uji.",
      ]);
      expect(oldCabangViews[1]?.prizes).toEqual(textPrizes(AMOUNT_ROWS));
    });
  });

  it("the full read names the uploaded guidebook file of its list", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const competitionId = await publishLomba(movedRepostBody([posterCabang(), debateCabang()]));
      const file = await plantGuidebookFile(tx, competitionId);
      const guidebooks = [{ name: "Panduan", fileId: file.id }];
      expect((await patchRepost(competitionId, { guidebooks })).status).toBe(200);

      const detail = await getPublicRepostDetail(competitionId, tx);

      expect(detail?.guidebooks).toEqual([
        { name: "Panduan", url: null, file: { id: file.id, uploadedAt: file.uploadedAt } },
      ]);
      expect(JSON.stringify(detail)).not.toContain("repost-guidebooks/");
    });
  });

  it("nothing a signed-out visitor reads holds a link, a guidebook or a contact", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const shared = {
        contacts: [{ name: "Panitia Uji", phone: "081299990000", roleLabel: "Ketua" }],
        originalPostUrl: `https://instagram.com/p/${freshPart()}`,
        organizerWebsiteUrl: `https://situs.example/${freshPart()}`,
      };
      const first = posterCabang();
      const second = debateCabang();
      const movedShared = {
        ...shared,
        originalPostUrl: `https://instagram.com/p/${freshPart()}`,
      };
      const moved = await publishLomba(movedRepostBody([first, second], movedShared));
      const file = await plantGuidebookFile(tx, moved);
      const link = listedGuidebook();
      const guidebooks = [{ name: "Berkas", fileId: file.id }, link];
      const listed = await patchRepost(moved, { categories: [first, second], guidebooks });
      expect(listed.status).toBe(200);
      const { competitionId: old, values } = await publishUnmovedLomba(tx, shared);

      const hidden = [
        first.registrationUrl,
        second.registrationUrl,
        link.url,
        values.registrationUrl,
        values.guidebookUrl,
        file.id,
        "panduan.pdf",
        "repost-guidebooks/",
        shared.originalPostUrl,
        movedShared.originalPostUrl,
        shared.organizerWebsiteUrl,
        "81299990000",
      ] as string[];

      for (const competitionId of [moved, old]) {
        const { hasRegistration, ...answers } = await signedOutAnswersOf(tx, competitionId);

        for (const [name, answer] of Object.entries(answers)) {
          for (const value of hidden) expect(answer, `${name} ${value}`).not.toContain(value);
          if (name === "searchDocument") continue;
          expect(answer, name).not.toContain("Uraian cabang");
          expect(answer, name).not.toContain("Keterangan umum");
        }
        expect(answers.listItem).toContain("Juara 1");
        expect(answers.shortRead).toContain("Juara 1");
        expect(answers.apiRead).toContain("Juara 1");
        expect(answers.pageHtml).toContain("Juara 1");
        expect(hasRegistration).toBe(true);
      }
    });
  });

  it("the short read holds exactly its keys", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const competitionId = await publishLomba(movedRepostBody([posterCabang(), debateCabang()]));

      const teaser = await getPublicRepostTeaser(competitionId, tx);

      expect(Object.keys(teaser?.categories[0] ?? {}).sort()).toEqual([
        "audience",
        "eventEndAt",
        "eventStartAt",
        "feeBasis",
        "feeState",
        "hasOtherPricesToday",
        "id",
        "location",
        "locationCity",
        "mode",
        "prizes",
        "registrationEndAt",
        "registrationEndHasTime",
        "registrationStartAt",
        "title",
        "todayPrice",
        "topics",
      ]);
    });
  });

  it("a lomba that has begun does not hide the cabang that are still open", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const competitionId = await publishLomba(
        movedRepostBody([
          posterCabang(),
          debateCabang({ registrationEnd: { date: futureDate(20), time: null } }),
        ]),
      );
      // Planted directly after the publish, because a publish refuses a passed close.
      await tx
        .update(schema.competitionCategories)
        .set({
          registrationEndAt: wibLastMinute(futureDate(-5)),
          eventStartAt: wibMidnight(futureDate(-2)),
        })
        .where(
          and(
            eq(schema.competitionCategories.competitionId, competitionId),
            eq(schema.competitionCategories.position, 0),
          ),
        );
      const house = await houseWorkspaceOf(tx);
      const slug = await slugOf(tx, competitionId);

      const detail = await getPublicCompetitionDetail(house.slug, slug, tx);
      const search = await searchOpenCompetitions({
        institutionSlug: house.slug,
        status: "all",
        limit: 50,
      });

      expect(detail?.phase).toBe("registration_open");
      expect(search.data.find((item) => item.slug === slug)?.phase).toBe("registration_open");
    });
  });

  it("a repost stays open after one cabang closed and closes after the last one", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const first = posterCabang();
      const second = debateCabang({ registrationEnd: { date: futureDate(10), time: null } });
      const competitionId = await publishLomba(movedRepostBody([first, second]));
      const viewerId = await seedUser(tx, "candidate_reader", "candidate");
      routeState.viewer = {
        user: { id: viewerId, role: "candidate", verifiedRoles: ["candidate"] },
      };
      const passedClose = wibLastMinute(futureDate(-1));
      // Planted directly after the publish, because a publish refuses a passed close.
      const closeCabang = (position: number) =>
        tx
          .update(schema.competitionCategories)
          .set({ registrationEndAt: passedClose })
          .where(
            and(
              eq(schema.competitionCategories.competitionId, competitionId),
              eq(schema.competitionCategories.position, position),
            ),
          );
      const badge = '<span class="status-badge">Pendaftaran ditutup</span>';

      await closeCabang(0);
      const openHtml = await pageHtmlOf(tx, competitionId);

      expect(await listedIds(tx, { status: "open" })).toContain(competitionId);
      expect(await listedIds(tx, { status: "closed" })).not.toContain(competitionId);
      expect(openHtml).toContain(`href="${second.registrationUrl as string}"`);
      expect(openHtml).not.toContain(`href="${first.registrationUrl as string}"`);
      expect(openHtml.split(badge)).toHaveLength(2);
      expect(openHtml.split('role="tabpanel"')[1]).toContain(badge);

      await closeCabang(1);
      // The save keeps the Lomba close equal to the latest cabang close.
      await tx
        .update(schema.competitions)
        .set({ registrationEndAt: passedClose })
        .where(eq(schema.competitions.id, competitionId));
      const closedHtml = await pageHtmlOf(tx, competitionId);

      expect(await listedIds(tx, { status: "open" })).not.toContain(competitionId);
      expect(await listedIds(tx, { status: "closed" })).toContain(competitionId);
      expect(closedHtml).toMatch(/<button [^>]*disabled[^>]*>(<[^>]*>)*Pendaftaran ditutup/);
      expect(closedHtml).not.toContain(`href="${second.registrationUrl as string}"`);
    });
  });

  it("a saved moved repost sits in the phase of its open cabang", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const competitionId = await publishLomba(movedRepostBody([posterCabang(), debateCabang()]));
      const candidateId = await seedUser(tx, "candidate_saver", "candidate");
      await saveCompetition(candidateId, competitionId, tx);

      const saved = await listSavedCompetitions(candidateId, { registrationWindow: "open" }, tx);

      expect(saved.data.map((entry) => entry.competitionId)).toContain(competitionId);
    });
  });

  it.each([
    { place: "Aula Utama", given: "Aula Utama" },
    { place: "goo.gl/maps/AbCd12", given: null },
  ])("the open read of a place without a known format gives $given", async ({ place, given }) => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const competitionId = await publishLomba(
        movedRepostBody([posterCabang(), debateCabang({ locationCity: "Bandung" })]),
      );
      // Planted directly: a save refuses a place with a link.
      await tx
        .update(schema.competitionCategories)
        .set({ location: null, locationCity: place })
        .where(eq(schema.competitionCategories.competitionId, competitionId));
      const house = await houseWorkspaceOf(tx);

      const answer = await readOpenCompetition(house.slug, await slugOf(tx, competitionId));

      expect(answer).toMatchObject({ channel: "repost", location: null, city: given });
    });
  });

  it("a saved repost is finished once its last known day lies behind it", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const open = await publishLomba(movedRepostBody([posterCabang(), debateCabang()]));
      const over = await publishLomba(movedRepostBody([posterCabang(), debateCabang()]));
      const daysAgo = (days: number): Date => wibMidnight(futureDate(-days));
      await tx
        .update(schema.competitionCategories)
        .set({
          registrationStartAt: daysAgo(30),
          registrationEndAt: daysAgo(20),
          eventStartAt: daysAgo(10),
          eventEndAt: daysAgo(9),
          resultAnnouncementAt: daysAgo(5),
        })
        .where(eq(schema.competitionCategories.competitionId, over));
      const candidateId = await seedUser(tx, "candidate_saver", "candidate");
      await saveCompetition(candidateId, open, tx);
      await saveCompetition(candidateId, over, tx);

      const saved = await listSavedCompetitions(candidateId, {}, tx);

      const finishedById = new Map(
        saved.data.map((entry) => [entry.competitionId, entry.isFinished]),
      );
      expect(finishedById.get(open)).toBe(false);
      expect(finishedById.get(over)).toBe(true);
    });
  });

  it("the shared detail read of a repost carries no description and no guidebook link", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const { competitionId: old } = await publishUnmovedLomba(tx);
      const moved = await publishLomba(movedRepostBody([posterCabang(), debateCabang()]));
      const house = await houseWorkspaceOf(tx);

      for (const competitionId of [old, moved]) {
        const slug = await slugOf(tx, competitionId);

        const detail = await getPublicCompetitionDetail(house.slug, slug, tx);

        expect(detail).toMatchObject({ description: "", guidebookUrl: null });
      }
    });
  });

  it("the signed-out page of a moved repost shows its places, dates and prizes and none of its hidden values", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const posterDeadline = futureDate(26);
      const debateDeadline = futureDate(27);
      const first = posterCabang({ submissionDeadline: { date: posterDeadline, time: null } });
      const second = debateCabang({ submissionDeadline: { date: debateDeadline, time: null } });
      const link = listedGuidebook();
      const moved = await publishLomba(movedRepostBody([first, second], { guidebooks: [link] }));

      const html = await pageHtmlOf(tx, moved);

      expect(html).toContain("Pelaksanaan");
      expect(html).toContain("Bandung dan Surabaya");
      for (const row of FOUR_PRIZE_ROWS) expect(html).toContain(row.description);
      const links = [first.registrationUrl, second.registrationUrl, link.url] as string[];
      for (const link of links) expect(html).not.toContain(link);
      // A card of another lomba in the rail may carry its own dates.
      const withoutRail = html.replace(/<article data-card-props=[\s\S]*?<\/article>/g, "");
      const hiddenInstants = [
        wibLastMinute(posterDeadline),
        wibLastMinute(debateDeadline),
        wibMidnight(futureDate(40)),
        wibMidnight(futureDate(39)),
      ];
      for (const instant of hiddenInstants) {
        expect(withoutRail).not.toContain(instant.toISOString());
      }
    });
  });
});
