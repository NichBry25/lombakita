// @vitest-environment node

// Who gets the name of a price, against real rows. The repost is made and published through the staff
// routes, and every read is the production one. Each test runs in a transaction that is rolled back.

import { afterAll, describe, expect, it, vi } from "vitest";
import type { Database } from "@/server/db/client";
import { assertSessionRole, type AuthenticatedSession } from "@/server/auth/access-core";
import type { AppRole } from "@/lib/access/roles";
import { skipWithoutDatabase } from "@/server/testing/database-url";

const routeState = vi.hoisted(() => ({
  transaction: null as Database | null,
  actorUserId: null as string | null,
  actorRole: "platform_ops" as string,
  storedObjects: new Map<string, { sizeBytes: number; contentType: string | null }>(),
  scheduled: [] as Array<() => unknown>,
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

// after() needs the request scope of the framework. Its tasks are held and never run.
vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  after: (task: () => unknown) => {
    routeState.scheduled.push(task);
  },
}));

vi.mock("@/server/db/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/db/client")>();
  return { ...actual, getDb: () => routeState.transaction ?? actual.getDb() };
});

vi.mock("@/server/redis/rate-limit", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/redis/rate-limit")>()),
  checkFixedWindowLimit: async () => ({ allowed: true, retryAfterSeconds: 0 }),
}));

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

import { GET as openSearchRoute } from "@/app/api/open/v1/competitions/route";
import { GET as openReadRoute } from "@/app/api/open/v1/competitions/[institutionSlug]/[slug]/route";
import { GET as siteListRoute } from "@/app/api/v1/competitions/route";
import { getPublicCompetitionDetail } from "@/server/competitions/competition-public-service";
import { readCompetitionTool } from "@/server/mcp/read-competition-tool";
import { readRepostDetailsTool } from "@/server/mcp/read-repost-details-tool";
import { searchCompetitionsTool } from "@/server/mcp/search-competitions-tool";
import { getPublicRepostDetail, getPublicRepostTeaser } from "@/server/reposts/repost-public-read";
import {
  bindRouteState,
  closeFixtureDatabase,
  competitionRowOf,
  inRollback,
  institutionSlugOf,
  publishedStaffRepost,
  repostCabang,
  repostFields,
} from "@/server/testing/open-competition-fixtures";

const PRICE_NAME = "Transfer BCA 1234567890 a.n. Budi";

bindRouteState(routeState);
afterAll(closeFixtureDatabase);

const publishRepostWithPriceName = async (tx: Database) => {
  const waves = [{ amount: 75000, endsOn: null, name: PRICE_NAME }];
  const cabang = repostCabang("Cabang Uji Harga", { feeWaves: waves });
  const competitionId = await publishedStaffRepost(tx, repostFields({ categories: [cabang] }));
  const { slug, title } = await competitionRowOf(tx, competitionId);
  const institutionSlug = await institutionSlugOf(tx, competitionId);
  return { competitionId, institutionSlug, slug, title };
};

const readOpenAnswers = async (institutionSlug: string, slug: string, title: string) => {
  const query = new URLSearchParams({ institutionSlug, status: "all", q: title });
  const search = await openSearchRoute(
    new Request(`http://localhost/api/open/v1/competitions?${query}`),
  );
  const single = await openReadRoute(
    new Request(`http://localhost/api/open/v1/competitions/${institutionSlug}/${slug}`),
    { params: Promise.resolve({ institutionSlug, slug }) },
  );
  return [await search.text(), await single.text()];
};

const readListingAnswer = async (institutionSlug: string, title: string): Promise<string> => {
  const query = new URLSearchParams({ institutionSlug, status: "all", q: title });
  const listed = await siteListRoute(new Request(`http://localhost/api/v1/competitions?${query}`));
  return listed.text();
};

const readToolAnswers = async (institutionSlug: string, slug: string, title: string) => {
  const searchInput = searchCompetitionsTool.inputSchema.parse({ q: title });
  const detailsInput = readRepostDetailsTool.inputSchema.parse({ institutionSlug, slug });
  const answers = [
    await searchCompetitionsTool.run(searchInput),
    await readCompetitionTool.run({ institutionSlug, slug }),
    await readRepostDetailsTool.run(detailsInput),
  ];
  return answers.map((answer) => JSON.stringify(answer));
};

describe.skipIf(skipWithoutDatabase)("who gets the name of a price", () => {
  it("gives a signed-in visitor the price name as it was typed", async () => {
    await inRollback(async (tx) => {
      const { competitionId } = await publishRepostWithPriceName(tx);

      const repost = await getPublicRepostDetail(competitionId, tx);

      expect(repost?.categories[0]?.feeWaves.map((wave) => wave.name)).toEqual([PRICE_NAME]);
    });
  });

  it("gives a visitor who is not signed in no price name", async () => {
    await inRollback(async (tx) => {
      const repost = await publishRepostWithPriceName(tx);
      const { competitionId, institutionSlug, slug, title } = repost;

      const teaser = await getPublicRepostTeaser(competitionId, tx);
      const detail = await getPublicCompetitionDetail(institutionSlug, slug);
      const listing = await readListingAnswer(institutionSlug, title);
      const openAnswers = await readOpenAnswers(institutionSlug, slug, title);
      const toolAnswers = await readToolAnswers(institutionSlug, slug, title);

      const answers = [
        JSON.stringify(teaser),
        JSON.stringify(detail),
        listing,
        ...openAnswers,
        ...toolAnswers,
      ];
      // Each read answered this repost, so none of them is empty or a refusal.
      for (const answer of [listing, ...openAnswers, ...toolAnswers])
        expect(answer).toContain(slug);
      expect(answers.filter((answer) => answer.includes(PRICE_NAME))).toEqual([]);
      expect(answers.filter((answer) => answer.includes("1234567890"))).toEqual([]);
    });
  });
});
