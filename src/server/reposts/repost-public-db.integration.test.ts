// @vitest-environment node

// What the public reads return for a repost with several cabang lomba, against real rows. Every
// repost is built through the staff routes (draft, update with its cabang, publish), so the rows
// under test are the rows production writes. A row is planted directly only where no production
// path reaches it yet, and each such place says so. Every test runs in a transaction that is rolled
// back.
//
// The fee ranges use the ends of the 25000 step of the slider: readFeeRange reads an amount off the
// step as the end of the track, which narrows nothing.

import { randomUUID } from "node:crypto";
import { TransactionRollbackError, and, asc, eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/server/db/schema";
import type { Database } from "@/server/db/client";
import { assertSessionRole, type AuthenticatedSession } from "@/server/auth/access-core";
import type { AppRole } from "@/lib/access/roles";
import { FEE_LOWEST } from "@/lib/competitions/fee-range";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";
import {
  asSentByRepostForm,
  plantUnmovedRepost,
  type UnmovedRepostValues,
} from "@/server/testing/repost-cabang-seed";

const routeState = vi.hoisted(() => ({
  transaction: null as Database | null,
  actorUserId: null as string | null,
  actorRole: "platform_ops" as string,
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
  // The page is read with no session. The staff routes below read requireSessionRole.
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

import { POST as createRoute } from "@/app/api/platform-ops/reposts/route";
import { PATCH as patchRoute } from "@/app/api/platform-ops/reposts/[competitionId]/route";
import { POST as publishRoute } from "@/app/api/platform-ops/reposts/[competitionId]/publish/route";
import { POST as takedownRoute } from "@/app/api/platform-ops/reposts/[competitionId]/takedown/route";
import {
  getPublicCompetitionDetail,
  listPublicCompetitions,
  listSitemapCompetitions,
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
import {
  findRedirectTarget,
  getPublicRepostDetail,
  getPublicRepostTeaser,
  isTakenDownRepostAt,
} from "@/server/reposts/repost-public-read";
import { INSTAGRAM_WORKER_USER_ID } from "@/server/instagram-worker/instagram-worker-account";
import { createStaffRepostDraft } from "@/server/reposts/repost-staff-service";

import CompetitionDetailPage from "@/app/competitions/[institutionSlug]/[slug]/page";

const DAY_MS = 24 * 60 * 60 * 1000;
const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;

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

// A unique part with no digit, for a word that a repost's hidden description can be searched by.
const freshLetters = (): string =>
  freshPart().replace(/\d/g, (digit) => "ghijklmnop".charAt(Number(digit)));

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
  routeState.actorUserId = await seedUser(tx, "ops_public", "platform_ops");
  routeState.actorRole = "platform_ops";
};

const houseWorkspaceOf = async (tx: Database) => {
  const [row] = await tx
    .select({ id: schema.institutions.id, slug: schema.institutions.slug })
    .from(schema.institutions)
    .where(eq(schema.institutions.isHouseWorkspace, true));
  if (!row) throw new Error("No house workspace row");
  return row;
};

const rowOf = async (tx: Database, competitionId: string) => {
  const [row] = await tx
    .select()
    .from(schema.competitions)
    .where(eq(schema.competitions.id, competitionId));
  if (!row) throw new Error("No competition row");
  return row;
};

const categoryRowsOf = (tx: Database, competitionId: string) =>
  tx
    .select()
    .from(schema.competitionCategories)
    .where(eq(schema.competitionCategories.competitionId, competitionId))
    .orderBy(asc(schema.competitionCategories.position));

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

const takedownRepost = async (competitionId: string, body: unknown) =>
  replyOf(await takedownRoute(jsonRequest("POST", body), paramsOf(competitionId)));

// ── The Lomba under test ─────────────────────────────────────────────────────────────────────

const futureDate = (days: number): string =>
  new Date(Date.now() + days * DAY_MS).toISOString().slice(0, 10);

const yesterdayInWib = (): string =>
  new Date(Date.now() + WIB_OFFSET_MS - DAY_MS).toISOString().slice(0, 10);

const twoDaysAgoInWib = (): string =>
  new Date(Date.now() + WIB_OFFSET_MS - 2 * DAY_MS).toISOString().slice(0, 10);

type Body = Record<string, unknown>;

const cabangA = (overrides: Body = {}): Body => ({
  title: "Cabang Olimpiade",
  registrationEnd: { date: futureDate(10), time: null },
  audience: ["sma_smk"],
  mode: "individual",
  feeState: "free",
  topics: ["olympiad"],
  ...overrides,
});

const cabangB = (title: string, overrides: Body = {}): Body => ({
  title,
  registrationEnd: { date: futureDate(20), time: null },
  audience: ["mahasiswa"],
  mode: "team",
  minTeamSize: 2,
  maxTeamSize: 4,
  feeState: "stated",
  feeBasis: "per_team",
  feeWaves: [
    { amount: 50000, endsOn: yesterdayInWib() },
    { amount: 75000, endsOn: null },
  ],
  topics: ["business"],
  ...overrides,
});

const cabangC = (overrides: Body = {}): Body => ({
  title: "Cabang Terbuka",
  registrationEnd: { date: futureDate(3), time: null },
  audience: ["umum"],
  feeState: "not_stated",
  topics: ["olympiad"],
  ...overrides,
});

const THREE_CABANG_B_TITLE = "Cabang Rencana Bisnis";

const threeCabang = (): Body[] => [cabangA(), cabangB(THREE_CABANG_B_TITLE), cabangC()];

// The links, the place and the description stand on each cabang, and a value a cabang holds itself is
// kept.
const lombaFields = (overrides: Body = {}): Body => {
  const {
    categories = threeCabang(),
    registrationUrl = `https://lomba.example/daftar/${freshPart()}`,
    guidebookUrl,
    location = "online",
    description,
    ...lomba
  } = overrides;
  const shared = { registrationUrl, location, description };
  const guidebooks = guidebookUrl ? [{ name: "Panduan", url: guidebookUrl }] : [];
  return {
    guidebooks,
    title: "Lomba Uji Cabang",
    organizerDisplayName: "Himpunan Uji",
    sourcePlatform: "instagram",
    sourceAccount: "@himpunanuji",
    originalPostUrl: `https://instagram.com/p/${freshPart()}`,
    ...lomba,
    categories: (categories as Body[]).map((cabang) => ({ ...shared, ...cabang })),
  };
};

// The staff session is staged by the caller. The repost is written by the create route and
// published by the publish route.
const publishLomba = async (overrides: Body = {}): Promise<string> => {
  const created = await postDraft(lombaFields(overrides));
  expect(created.status).toBe(201);
  const competitionId = created.body.repost.id;
  const published = await publishRepost(competitionId);
  expect(published.status).toBe(200);
  return competitionId;
};

// A published repost whose link, place, dates and description stand on its row.
const publishUnmovedLomba = async (tx: Database, values: UnmovedRepostValues): Promise<string> => {
  const competitionId = await publishLomba();
  const registrationUrl = `https://lomba.example/daftar/${freshPart()}`;
  await plantUnmovedRepost(tx, competitionId, { registrationUrl, location: "online", ...values });
  return competitionId;
};

const listedIds = async (tx: Database, filters: PublicListingFilters): Promise<string[]> => {
  const house = await houseWorkspaceOf(tx);
  const result = await listPublicCompetitions(
    { institutionSlug: house.slug, limit: 50, ...filters },
    tx,
  );
  return result.data.map((item) => item.id);
};

const describeDb = describe.skipIf(skipWithoutDatabase);

const PAID_TITLE = "Cabang Berbayar";

const freeAndPaidCabang = (): Body[] => [
  cabangA(),
  cabangB(PAID_TITLE, { feeWaves: [{ amount: 100000, endsOn: null }] }),
];

// Planted directly: the columns the minimum participants check writes when it cancels a cabang.
const plantCancelledCabang = async (
  tx: Database,
  competitionId: string,
  title: string,
): Promise<void> => {
  await tx
    .update(schema.competitionCategories)
    .set({
      minimumParticipantEntries: 1,
      cancelledAt: sql`${schema.competitionCategories.registrationEndAt}`,
      cancellationReason: "insufficient_participants",
    })
    .where(
      and(
        eq(schema.competitionCategories.competitionId, competitionId),
        eq(schema.competitionCategories.title, title),
      ),
    );
};

const listedPriceFactsOf = async (tx: Database, competitionId: string) => {
  const house = await houseWorkspaceOf(tx);
  const result = await listPublicCompetitions(
    { institutionSlug: house.slug, limit: 50, status: "all" },
    tx,
  );
  const item = result.data.find((listed) => listed.id === competitionId);
  return {
    lowest: item?.repostLowestPriceToday,
    everyCabangStates: item?.repostEveryCabangStatesPrice,
    allEqual: item?.repostStatedPricesAllEqual,
  };
};

describeDb("the price of a repost with a cancelled cabang", () => {
  it("takes its price from the open cabang alone", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const competitionId = await publishLomba({ categories: freeAndPaidCabang() });
      await plantCancelledCabang(tx, competitionId, "Cabang Olimpiade");

      expect(await listedPriceFactsOf(tx, competitionId)).toEqual({
        lowest: 100000,
        everyCabangStates: true,
        allEqual: true,
      });
    });
  });

  it("takes the prices of all cabang when every cabang is cancelled", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const competitionId = await publishLomba({ categories: freeAndPaidCabang() });
      await plantCancelledCabang(tx, competitionId, "Cabang Olimpiade");
      await plantCancelledCabang(tx, competitionId, PAID_TITLE);

      expect(await listedPriceFactsOf(tx, competitionId)).toEqual({
        lowest: 0,
        everyCabangStates: true,
        allEqual: false,
      });
      expect(await listedIds(tx, { feeMax: String(FEE_LOWEST) })).toContain(competitionId);
      expect(await listedIds(tx, { feeMin: "100000", feeMax: "100000" })).toContain(competitionId);
    });
  });

  it("leaves a cancelled cabang out of the fee filters and in the other filters", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const competitionId = await publishLomba({ categories: freeAndPaidCabang() });
      await plantCancelledCabang(tx, competitionId, "Cabang Olimpiade");

      expect(await listedIds(tx, { feeMax: String(FEE_LOWEST) })).not.toContain(competitionId);
      expect(await listedIds(tx, { feeMin: "100000", feeMax: "100000" })).toContain(competitionId);
      expect(await listedIds(tx, { topics: ["olympiad"] })).toContain(competitionId);
      expect(await listedIds(tx, { audience: "sma_smk" })).toContain(competitionId);
    });
  });
});

describeDb("the public list of a repost with several cabang lomba", () => {
  it("repost matches a topic filter through one cabang", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const competitionId = await publishLomba();

      expect(await listedIds(tx, { topics: ["business"] })).toContain(competitionId);
    });
  });

  it("repost matches an audience filter through one cabang", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const competitionId = await publishLomba();

      expect(await listedIds(tx, { audience: "mahasiswa" })).toContain(competitionId);
      expect(await listedIds(tx, { audience: "tk" })).toContain(competitionId);
    });
  });

  it("repost with no cabang of the audience and no umum is left out", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const competitionId = await publishLomba();
      const cabang = [cabangA(), cabangB(THREE_CABANG_B_TITLE), cabangC({ audience: ["smp"] })];
      const { categories } = lombaFields({ categories: cabang });
      const changed = await patchRepost(competitionId, { categories });
      expect(changed.status).toBe(200);

      expect(await listedIds(tx, { audience: "tk" })).not.toContain(competitionId);
    });
  });

  it("repost matches a team range through one cabang", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const competitionId = await publishLomba();

      expect(await listedIds(tx, { teamMin: "3", teamMax: "3" })).toContain(competitionId);
    });
  });

  it("cabang without a mode never matches a team range", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const competitionId = await publishLomba({ categories: [cabangC()] });

      expect(await listedIds(tx, { teamMin: "2", teamMax: "2" })).not.toContain(competitionId);
    });
  });

  it("today's price is the current wave", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const competitionId = await publishLomba();

      expect(await listedIds(tx, { feeMin: "75000", feeMax: "75000" })).toContain(competitionId);
      expect(await listedIds(tx, { feeMin: "25000", feeMax: "50000" })).not.toContain(
        competitionId,
      );
    });
  });

  it("the listing returns the fee facts of a repost's cabang today", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const house = await houseWorkspaceOf(tx);
      const mixed = await publishLomba({
        categories: [
          cabangA(),
          cabangB("Cabang Berbayar", { feeWaves: [{ amount: 50000, endsOn: null }] }),
        ],
      });
      const unstated = await publishLomba({ categories: [cabangC()] });

      const result = await listPublicCompetitions(
        { institutionSlug: house.slug, limit: 50, status: "all" },
        tx,
      );

      const mixedItem = result.data.find((item) => item.id === mixed);
      const unstatedItem = result.data.find((item) => item.id === unstated);
      expect(mixedItem?.repostLowestPriceToday).toBe(0);
      expect(mixedItem?.repostEveryCabangStatesPrice).toBe(true);
      expect(mixedItem?.repostStatedPricesAllEqual).toBe(false);
      expect(unstatedItem?.repostLowestPriceToday).toBeNull();
      expect(unstatedItem?.repostEveryCabangStatesPrice).toBe(false);
    });
  });

  it("free fee filter matches a free cabang", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const competitionId = await publishLomba();

      expect(await listedIds(tx, { feeMax: String(FEE_LOWEST) })).toContain(competitionId);
    });
  });

  it("not stated fee matches no fee filter", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const competitionId = await publishLomba({ categories: [cabangC()] });

      expect(await listedIds(tx, { feeMax: String(FEE_LOWEST) })).not.toContain(competitionId);
      expect(await listedIds(tx, { feeMin: "25000" })).not.toContain(competitionId);
    });
  });

  it("status closing reads the cabang closes", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const competitionId = await publishLomba();

      expect(await listedIds(tx, { status: "closing" })).toContain(competitionId);
      expect(await listedIds(tx, { status: "open" })).toContain(competitionId);
    });
  });

  it("location filter leaves out a repost without a location", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const competitionId = await publishLomba({ location: null });

      expect(await listedIds(tx, { location: "online" })).not.toContain(competitionId);
    });
  });

  it("database text search finds a cabang title", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const competitionId = await publishLomba();
      const house = await houseWorkspaceOf(tx);

      // A status keeps the query on the database path, as it does for every narrowing filter.
      const result = await listPublicCompetitions(
        { institutionSlug: house.slug, q: THREE_CABANG_B_TITLE, status: "all" },
        tx,
      );

      expect(result.meta.searchEngine).toBe("db");
      expect(result.data.map((item) => item.id)).toContain(competitionId);
    });
  });
});

describeDb("a taken-down or hidden repost", () => {
  it("taken-down repost leaves every public read", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const competitionId = await publishLomba();
      const row = await rowOf(tx, competitionId);
      const house = await houseWorkspaceOf(tx);
      const candidateId = await seedUser(tx, "candidate_saver", "candidate");
      await saveCompetition(candidateId, competitionId, tx);
      expect((await listSavedCompetitions(candidateId, {}, tx)).data).toHaveLength(1);

      const taken = await takedownRepost(competitionId, { reason: "Lomba dibatalkan." });
      expect(taken.status).toBe(200);

      const listed = await listPublicCompetitions(
        { institutionSlug: house.slug, status: "all" },
        tx,
      );
      expect(listed.data.map((item) => item.id)).not.toContain(competitionId);
      expect(listed.meta.total).toBe(listed.data.length);
      expect(await getPublicCompetitionDetail(house.slug, row.slug, tx)).toBeNull();
      const sitemap = await listSitemapCompetitions(tx);
      expect(sitemap.map((entry) => entry.slug)).not.toContain(row.slug);
      const saved = await listSavedCompetitions(candidateId, {}, tx);
      expect(saved.data).toHaveLength(0);
      expect(saved.meta.total).toBe(0);
      expect(await isTakenDownRepostAt(house.slug, row.slug, tx)).toBe(true);
      const indexRows = await tx
        .select(COMPETITION_INDEX_COLUMNS)
        .from(schema.competitions)
        .innerJoin(
          schema.institutions,
          eq(schema.institutions.id, schema.competitions.institutionId),
        )
        .where(and(eq(schema.competitions.id, competitionId), publishedCompetitionsFilter()));
      expect(indexRows).toHaveLength(0);
    });
  });

  it("repost of a suspended workspace is hidden", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const competitionId = await publishLomba();
      const row = await rowOf(tx, competitionId);
      const house = await houseWorkspaceOf(tx);
      await tx
        .update(schema.institutions)
        .set({ suspendedAt: new Date() })
        .where(eq(schema.institutions.id, house.id));

      expect(await listedIds(tx, {})).not.toContain(competitionId);
      expect(await getPublicCompetitionDetail(house.slug, row.slug, tx)).toBeNull();
    });
  });
});

describeDb("what the public reads return for a published repost", () => {
  it("list item of a repost", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const named = await publishLomba();
      const unnamed = await publishLomba({ organizerDisplayName: null });
      const house = await houseWorkspaceOf(tx);

      const result = await listPublicCompetitions(
        { institutionSlug: house.slug, limit: 50, status: "all" },
        tx,
      );

      const namedItem = result.data.find((item) => item.id === named);
      const unnamedItem = result.data.find((item) => item.id === unnamed);
      expect(namedItem?.institutionName).toBe("Himpunan Uji");
      expect(unnamedItem?.institutionName).toBe("@himpunanuji");
      expect(namedItem?.primaryTopic).toBe("olympiad");
      expect(namedItem?.mode).toBeNull();
      expect(namedItem?.categoryCount).toBe(3);
      expect(namedItem?.channel).toBe("staff_repost");
    });
  });

  it("list item of a repost carries no description, and a search for its words still finds it", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const wordOnlyInDescription = `kataunik${freshLetters()}`;
      const competitionId = await publishUnmovedLomba(tx, {
        description: `Deskripsi dengan ${wordOnlyInDescription} di dalamnya.`,
      });
      const house = await houseWorkspaceOf(tx);
      expect((await rowOf(tx, competitionId)).description).toContain(wordOnlyInDescription);

      const listed = await listPublicCompetitions(
        { institutionSlug: house.slug, limit: 50, status: "all" },
        tx,
      );
      const searched = await listPublicCompetitions(
        { institutionSlug: house.slug, q: wordOnlyInDescription, status: "all" },
        tx,
      );

      const item = listed.data.find((listedItem) => listedItem.id === competitionId);
      expect(item?.description).toBe("");
      expect(JSON.stringify(listed.data)).not.toContain(wordOnlyInDescription);
      expect(searched.meta.searchEngine).toBe("db");
      const found = searched.data.find((foundItem) => foundItem.id === competitionId);
      expect(found?.description).toBe("");
    });
  });

  it("reads a typed _ or % in a search as itself, so no hidden description is matched by a pattern", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const word = `kataunik${freshLetters()}`;
      const competitionId = await publishUnmovedLomba(tx, {
        description: `Deskripsi dengan ${word} di dalamnya.`,
      });
      const house = await houseWorkspaceOf(tx);

      const searchFor = (q: string) =>
        listPublicCompetitions({ institutionSlug: house.slug, q, status: "all" }, tx);
      const exact = await searchFor(word);
      const underscored = await searchFor(`${word.slice(0, -1)}_`);
      const percented = await searchFor(`${word.slice(0, 6)}%${word.slice(-3)}`);

      expect(exact.data.map((item) => item.id)).toContain(competitionId);
      expect(underscored.data.map((item) => item.id)).not.toContain(competitionId);
      expect(percented.data.map((item) => item.id)).not.toContain(competitionId);
    });
  });

  it("search document of a repost", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const competitionId = await publishLomba();
      const categories = await categoryRowsOf(tx, competitionId);

      const [indexRow] = await tx
        .select(COMPETITION_INDEX_COLUMNS)
        .from(schema.competitions)
        .innerJoin(
          schema.institutions,
          eq(schema.institutions.id, schema.competitions.institutionId),
        )
        .where(and(eq(schema.competitions.id, competitionId), publishedCompetitionsFilter()));
      if (!indexRow) throw new Error("No index row");
      const document = toCompetitionIndexDocument(indexRow);

      const closeOfB = categories[1]?.registrationEndAt;
      expect(document.topics).toEqual(["olympiad", "business"]);
      expect(document.institutionName).toBe("Himpunan Uji");
      expect(document.mode).toBeNull();
      expect(document.deadline).toBe(Math.floor((closeOfB as Date).getTime() / 1000));
    });
  });

  it("repost detail read", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const competitionId = await publishLomba();

      const detail = await getPublicRepostDetail(competitionId, tx);

      expect(detail?.categories).toHaveLength(3);
      const [categoryA, categoryB, categoryC] = detail?.categories ?? [];
      expect(categoryA?.title).toBe("Cabang Olimpiade");
      expect(categoryB?.title).toBe(THREE_CABANG_B_TITLE);
      expect(categoryB?.feeWaves.map((wave) => wave.isCurrent)).toEqual([false, true]);
      expect(categoryB?.todayPrice).toBe(75000);
      expect(categoryA?.todayPrice).toBe(0);
      expect(categoryC?.todayPrice).toBeNull();
    });
  });

  it("charges the last wave until the close though an older save gave it an end date that passed", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const competitionId = await publishLomba();
      const categoryB = (await categoryRowsOf(tx, competitionId))[1];
      if (!categoryB) throw new Error("No cabang B");
      const setEndOfWave = (position: number, endsOn: string) =>
        tx
          .update(schema.competitionCategoryFeeWaves)
          .set({ endsOn })
          .where(
            and(
              eq(schema.competitionCategoryFeeWaves.categoryId, categoryB.id),
              eq(schema.competitionCategoryFeeWaves.position, position),
            ),
          );
      await setEndOfWave(0, twoDaysAgoInWib());
      await setEndOfWave(1, yesterdayInWib());

      const teaser = await getPublicRepostTeaser(competitionId, tx);
      const detail = await getPublicRepostDetail(competitionId, tx);

      expect(teaser?.categories[1]?.todayPrice).toBe(75000);
      expect(detail?.categories[1]?.todayPrice).toBe(75000);
      expect(detail?.categories[1]?.feeWaves.map((wave) => wave.isCurrent)).toEqual([false, true]);
    });
  });

  it("repost teaser read holds the opening facts and none of what waits behind sign in", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const hidden = {
        registrationUrl: `https://lomba.example/daftar/${freshPart()}`,
        originalPostUrl: `https://instagram.com/p/${freshPart()}`,
        organizerWebsiteUrl: `https://situs.example/${freshPart()}`,
        guidebookUrl: `https://panduan.example/${freshPart()}`,
        sourceAccount: "@akunsumberuji",
        description: "Deskripsi yang hanya untuk pembaca yang masuk.",
      };
      const competitionId = await publishLomba({
        ...hidden,
        contacts: [{ name: "Panitia Uji", phone: "081299990000", roleLabel: "Ketua" }],
      });
      const full = await getPublicRepostDetail(competitionId, tx);
      expect(full?.categories[0]?.registrationUrl).toBe(hidden.registrationUrl);
      expect(full?.contacts[0]?.phone).toBe("6281299990000");

      const teaser = await getPublicRepostTeaser(competitionId, tx);

      expect(teaser?.organizerLine).toBe("Himpunan Uji");
      expect(teaser?.hasRegistration).toBe(true);
      expect(teaser?.firstPosterId).toBeNull();
      expect(teaser?.takedownContacts).toEqual([
        { id: full?.contacts[0]?.id, name: "Panitia Uji", roleLabel: "Ketua" },
      ]);
      const [categoryA, categoryB, categoryC] = teaser?.categories ?? [];
      expect(Object.keys(categoryB ?? {}).sort()).toEqual([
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
      expect(categoryA?.todayPrice).toBe(0);
      expect(categoryB?.todayPrice).toBe(75000);
      expect(categoryC?.todayPrice).toBeNull();
      const teaserText = JSON.stringify(teaser);
      for (const value of [...Object.values(hidden), "81299990000"]) {
        expect(teaserText).not.toContain(value);
      }
    });
  });

  it("never hands the source post link to a public read", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const sourcePostLink = `https://instagram.com/p/SUMBER${freshPart()}`;
      const competitionId = await publishLomba({ originalPostUrl: sourcePostLink });
      expect((await rowOf(tx, competitionId)).originalPostUrl).toBe(sourcePostLink);

      const signedInAnswer = await getPublicRepostDetail(competitionId, tx);
      const signedOutAnswer = await getPublicRepostTeaser(competitionId, tx);

      expect(JSON.stringify(signedInAnswer)).not.toContain(sourcePostLink);
      expect(JSON.stringify(signedOutAnswer)).not.toContain(sourcePostLink);
    });
  });

  it("page of a repost, read with no session, sends none of what waits behind sign in: not its own and not that of a repost in its rail", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const hidden = {
        registrationUrl: `https://lomba.example/daftar/${freshPart()}`,
        originalPostUrl: `https://instagram.com/p/${freshPart()}`,
        organizerWebsiteUrl: `https://situs.example/${freshPart()}`,
        guidebookUrl: `https://panduan.example/${freshPart()}`,
        sourceAccount: "@akunsumberuji",
        description: "Deskripsi yang hanya untuk pembaca yang masuk.",
      };
      const shownId = await publishLomba({
        ...hidden,
        contacts: [{ name: "Panitia Uji", phone: "081299990000", roleLabel: "Ketua" }],
      });
      const railDescription = "Deskripsi lomba di rel, hanya untuk pembaca yang masuk.";
      const railId = await publishLomba({
        title: "Lomba Uji Di Rel",
        description: railDescription,
      });
      // Planted: the rail shows featured Lomba first, and how many of those the database holds is
      // not this test's to know. With none featured, the newest Lomba lead the rail.
      await tx
        .update(schema.competitions)
        .set({ isFeatured: false, featuredOrder: null })
        .where(eq(schema.competitions.isFeatured, true));
      const house = await houseWorkspaceOf(tx);
      const shown = await rowOf(tx, shownId);

      const page = await CompetitionDetailPage({
        params: Promise.resolve({ institutionSlug: house.slug, slug: shown.slug }),
      });
      const html = renderToStaticMarkup(page).replaceAll("&quot;", '"').replaceAll("&amp;", "&");

      expect(html).toContain("Masuk untuk mendaftar");
      expect(html).toContain('"name":"Panitia Uji","roleLabel":"Ketua"');
      expect(html).toContain(`"id":"${railId}"`);
      const hiddenValues = [...Object.values(hidden), "81299990000", "Rp 50.000", railDescription];
      for (const value of hiddenValues) expect(html).not.toContain(value);
    });
  });

  const signedOutPageOf = async (tx: Database, competitionId: string): Promise<string> => {
    const house = await houseWorkspaceOf(tx);
    const { slug } = await rowOf(tx, competitionId);
    const page = await CompetitionDetailPage({
      params: Promise.resolve({ institutionSlug: house.slug, slug }),
    });
    return renderToStaticMarkup(page);
  };

  it("a repost the reader made shows no info source, signed in or not", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const draft = await createStaffRepostDraft(
        INSTAGRAM_WORKER_USER_ID,
        { title: "Lomba Uji Pembaca" },
        tx,
        new Date(),
        {
          repostOrigin: "instagram_worker",
          possibleDuplicateOfId: null,
          workerReviewNotes: { checks: [], notes: [] },
          organizerInstagramHandle: null,
        },
      );
      const saved = await patchRepost(draft.id, lombaFields({ title: "Lomba Uji Pembaca" }));
      expect(saved.status).toBe(200);
      const published = await publishRepost(draft.id);
      expect(published.status).toBe(200);

      const signedInRead = await getPublicRepostDetail(draft.id, tx);
      const signedOutRead = await getPublicRepostTeaser(draft.id, tx);
      const signedOutPage = await signedOutPageOf(tx, draft.id);

      expect(signedInRead?.showsInfoSource).toBe(false);
      expect(signedOutRead?.showsInfoSource).toBe(false);
      expect(signedInRead).not.toHaveProperty("repostOrigin");
      expect(signedOutRead).not.toHaveProperty("repostOrigin");
      expect(signedOutPage).toContain("<dt>Situs penyelenggara</dt>");
      expect(signedOutPage).not.toContain("<dt>Sumber info</dt>");
    });
  });

  it("a repost staff typed keeps its info source, signed in or not", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const competitionId = await publishLomba();

      const signedInRead = await getPublicRepostDetail(competitionId, tx);
      const signedOutRead = await getPublicRepostTeaser(competitionId, tx);
      const signedOutPage = await signedOutPageOf(tx, competitionId);

      expect(signedInRead?.showsInfoSource).toBe(true);
      expect(signedOutRead?.showsInfoSource).toBe(true);
      expect(signedOutPage).toContain("<dt>Sumber info</dt>");
    });
  });

  it("repost teaser read answers null for an id that names no competition", async () => {
    await inRollback(async (tx) => {
      expect(await getPublicRepostTeaser(randomUUID(), tx)).toBeNull();
    });
  });

  it("redirect target", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const competitionId = await publishLomba();
      const row = await rowOf(tx, competitionId);
      const house = await houseWorkspaceOf(tx);
      const oldCompetitionSlug = `lama-${freshPart()}`;
      // Planted directly: no service moves a competition's address yet.
      await tx.insert(schema.competitionAddressRedirects).values({
        oldInstitutionSlug: "slug-lama",
        oldCompetitionSlug,
        competitionId,
      });

      expect(await findRedirectTarget("slug-lama", oldCompetitionSlug, tx)).toEqual({
        institutionSlug: house.slug,
        competitionSlug: row.slug,
      });
      expect(await findRedirectTarget("slug-lama", `tanpa-${freshPart()}`, tx)).toBeNull();
    });
  });
});

const NOT_STATED: Body = {
  audience: [],
  topics: [],
  audienceNotStated: true,
};

const wibMidnightOf = (date: string): Date => new Date(`${date}T00:00:00+07:00`);

const searchDocumentOf = async (tx: Database, competitionId: string) => {
  const [indexRow] = await tx
    .select(COMPETITION_INDEX_COLUMNS)
    .from(schema.competitions)
    .innerJoin(schema.institutions, eq(schema.institutions.id, schema.competitions.institutionId))
    .where(and(eq(schema.competitions.id, competitionId), publishedCompetitionsFilter()));
  if (!indexRow) throw new Error("No index row");
  return toCompetitionIndexDocument(indexRow);
};

const listedThroughTopics = async (
  tx: Database,
  filters: Partial<PublicListingFilters>,
): Promise<{ engine: string; ids: string[] }> => {
  const house = await houseWorkspaceOf(tx);
  const result = await listPublicCompetitions(
    { institutionSlug: house.slug, limit: 50, status: "all", ...filters },
    tx,
  );
  return { engine: result.meta.searchEngine, ids: result.data.map((item) => item.id) };
};

describeDb("a repost cabang that does not state its audience or topic", () => {
  it("a lomba whose only cabang is not stated is found with no audience or topic filter and not through one", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const competitionId = await publishLomba({ categories: [cabangA(NOT_STATED)] });

      expect(await listedIds(tx, {})).toContain(competitionId);
      expect(await listedIds(tx, { audience: "umum" })).toContain(competitionId);
      expect(await listedIds(tx, { audience: "mahasiswa" })).not.toContain(competitionId);
      const withTopic = await listedThroughTopics(tx, { topics: ["olympiad"] });
      const withoutTopic = await listedThroughTopics(tx, {});
      expect(withTopic.engine).toBe("db");
      expect(withTopic.ids).not.toContain(competitionId);
      expect(withoutTopic.ids).toContain(competitionId);
    });
  });

  it("a lomba is found through its stated cabang when another cabang is not stated", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const competitionId = await publishLomba({
        categories: [cabangA(NOT_STATED), cabangB(THREE_CABANG_B_TITLE)],
      });

      expect(await listedIds(tx, { audience: "mahasiswa" })).toContain(competitionId);
      const withTopic = await listedThroughTopics(tx, { topics: ["business"] });
      expect(withTopic.engine).toBe("db");
      expect(withTopic.ids).toContain(competitionId);
    });
  });

  it("search document of a repost whose only cabang states no topic", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const competitionId = await publishLomba({ categories: [cabangA(NOT_STATED)] });

      const document = await searchDocumentOf(tx, competitionId);

      expect(document.topics).toEqual([]);
      expect(JSON.stringify(document)).not.toContain("Tidak disebut");
    });
  });

  it("the public reads of a not-stated cabang", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const competitionId = await publishLomba({
        categories: [cabangA(NOT_STATED), cabangB(THREE_CABANG_B_TITLE)],
      });
      const house = await houseWorkspaceOf(tx);

      const detail = await getPublicRepostDetail(competitionId, tx);
      const teaser = await getPublicRepostTeaser(competitionId, tx);
      const listed = await listPublicCompetitions(
        { institutionSlug: house.slug, limit: 50, status: "all" },
        tx,
      );

      expect(detail?.categories[0]?.audience).toBeNull();
      expect(detail?.categories[0]?.topics).toEqual([]);
      expect(teaser?.categories[0]?.audience).toBeNull();
      expect(teaser?.categories[0]?.topics).toEqual([]);
      const item = listed.data.find((entry) => entry.id === competitionId);
      expect(item?.primaryTopic).toBeNull();
    });
  });

  it("neither read of a repost carries the awards date beside a result date", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const competitionId = await publishUnmovedLomba(tx, {
        resultAnnouncementDate: futureDate(40),
        awardingDate: futureDate(41),
      });

      const detail = await getPublicRepostDetail(competitionId, tx);
      const teaser = await getPublicRepostTeaser(competitionId, tx);

      const awardingAt = wibMidnightOf(futureDate(41));
      for (const read of [detail, teaser]) {
        expect(read).not.toBeNull();
        expect(Object.keys(read ?? {})).not.toContain("awardingAt");
        expect(JSON.stringify(read)).not.toContain(awardingAt.toISOString());
      }
    });
  });
});
