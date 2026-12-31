// @vitest-environment node

import { afterEach, describe, expect, it, vi } from "vitest";
import { PgDialect } from "drizzle-orm/pg-core";
import type { SQL } from "drizzle-orm";
import type { Database } from "@/server/db/client";
import type {
  PublicCompetitionItem,
  PublicListingFilters,
} from "@/server/competitions/competition-public-service";

// Meilisearch is stubbed out for all DB-path tests.
vi.mock("@/server/search/availability", () => ({ isMeilisearchAvailable: vi.fn(() => false) }));
vi.mock("@/server/search/client", () => ({ getMeilisearchClient: vi.fn() }));

// Signing is stubbed at the storage client so the real key resolution and signing wrapper run.
vi.mock("@/server/storage/r2.client", () => ({
  isR2Available: vi.fn(() => true),
  generatePresignedGetUrl: vi.fn(
    async (key: string, expirySeconds: number) =>
      `https://files.test/${key}?expires=${expirySeconds}`,
  ),
}));
vi.mock("@/lib/logger", () => ({
  logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));

import {
  buildAudienceCondition,
  buildFeeCondition,
  buildLocationCondition,
  buildPublicListingCondition,
  buildTeamRangeCondition,
  listPublicCompetitions,
  listFeaturedCompetitions,
  deriveCTAState,
  resolveUseSearch,
  countPublicRegistrants,
} from "@/server/competitions/competition-public-service";
import { generatePresignedGetUrl, isR2Available } from "@/server/storage/r2.client";
import { logger } from "@/lib/logger";

// The mocked DB rows carry the raw projection shape, not the output shape: institutionName on
// the result is read from institutionDisplayName, and institutionLogoUrl is signed from the logo
// key column.
type RawListingRow = Omit<
  PublicCompetitionItem,
  "institutionName" | "institutionLogoUrl" | "coverImageUrl"
> & {
  institutionLogoR2Key: string | null;
  coverImageR2Key: string | null;
  institutionDisplayName: string;
};

// Builds a chainable Drizzle mock where:
//   first db.select() → resolves rows after full chain .from().innerJoin().where().orderBy().limit().offset()
//   second db.select() → resolves count array after .from().innerJoin().where()
const makeDb = (rows: RawListingRow[], total: number): Database => {
  const rowsChain = {
    from: vi.fn().mockReturnThis(),
    innerJoin: vi.fn().mockReturnThis(),
    where: vi.fn().mockReturnThis(),
    orderBy: vi.fn().mockReturnThis(),
    limit: vi.fn().mockReturnThis(),
    offset: vi.fn().mockResolvedValue(rows),
  };
  const countChain = {
    from: vi.fn().mockReturnThis(),
    innerJoin: vi.fn().mockReturnThis(),
    where: vi.fn().mockResolvedValue([{ count: total }]),
  };
  let callIdx = 0;
  return {
    select: vi.fn(() => (callIdx++ === 0 ? rowsChain : countChain)),
  } as unknown as Database;
};

const makeRow = (overrides: Partial<RawListingRow> = {}): RawListingRow => ({
  id: "comp_1",
  slug: "lomba-x",
  title: "Lomba X",
  description: "Deskripsi",
  primaryTopic: "hackathon",
  mode: "individual",
  location: null,
  minTeamSize: null,
  maxTeamSize: null,
  registrationStartAt: null,
  registrationEndAt: null,
  eventStartAt: null,
  eventEndAt: null,
  resultAnnouncementAt: null,
  cancelledAt: null,
  hasPublishedResult: false,
  publishedAt: new Date("2026-05-01"),
  createdAt: new Date("2026-05-01"),
  updatedAt: new Date("2026-05-01"),
  isFeatured: false,
  institutionSlug: "lk-univ",
  institutionDisplayName: "Universitas LK",
  institutionLogoR2Key: null,
  channel: "hosted",
  categoryCount: 0,
  feeAmount: null,
  feeCurrency: null,
  repostLowestPriceToday: null,
  repostEveryCabangStatesPrice: false,
  repostStatedPricesAllEqual: false,
  coverImageR2Key: null,
  ...overrides,
});

describe("listPublicCompetitions — DB path", () => {
  afterEach(() => vi.clearAllMocks());

  it("returns data + meta shape with searchEngine db", async () => {
    const db = makeDb([makeRow()], 1);
    const result = await listPublicCompetitions({}, db);

    expect(result.data).toHaveLength(1);
    expect(result.meta.searchEngine).toBe("db");
    expect(result.meta.total).toBe(1);
    expect(result.meta.page).toBe(1);
  });

  it("resolves a full institution's stored name as the organizer name", async () => {
    const db = makeDb([makeRow()], 1);
    const result = await listPublicCompetitions({}, db);
    expect(result.data[0]!.institutionName).toBe("Universitas LK");
  });

  it("defaults page to 1 and limit to 20", async () => {
    const db = makeDb([], 0);
    const result = await listPublicCompetitions({}, db);
    expect(result.meta.page).toBe(1);
    expect(result.meta.limit).toBe(20);
  });

  it("clamps limit to 50 when caller requests higher", async () => {
    const db = makeDb([], 0);
    const result = await listPublicCompetitions({ limit: 999 }, db);
    expect(result.meta.limit).toBe(50);
  });

  it("computes totalPages correctly", async () => {
    const db = makeDb([], 45);
    const result = await listPublicCompetitions({ limit: 20 }, db);
    expect(result.meta.totalPages).toBe(3); // ceil(45/20) = 3
  });

  it("returns empty data array when no competitions exist", async () => {
    const db = makeDb([], 0);
    const result = await listPublicCompetitions({}, db);
    expect(result.data).toHaveLength(0);
    expect(result.meta.total).toBe(0);
  });

  it("passes page and resolves correct meta.page", async () => {
    const db = makeDb([], 60);
    const result = await listPublicCompetitions({ page: 3, limit: 20 }, db);
    expect(result.meta.page).toBe(3);
    expect(result.meta.totalPages).toBe(3);
  });

  // A page number this large reached Postgres as an OFFSET past what bigint can hold and the
  // public listing answered 500 — measured live at page=99999999999999999999 both here and on
  // /api/v1/competitions, since both call through this same function. `Number.isFinite` does not
  // catch it: `Number.parseInt("99999999999999999999", 10)` returns a huge but FINITE number, it
  // only loses precision. The clamp is what stops it, not the finiteness check.
  it("clamps an absurdly large page to a bounded result instead of erroring", async () => {
    const db = makeDb([], 0);
    const result = await listPublicCompetitions(
      { page: 99_999_999_999_999_999_999, limit: 20 },
      db,
    );

    expect(result.meta.page).toBe(100_000);
    expect(Number.isSafeInteger(result.meta.page)).toBe(true);
  });

  it("keeps the offset passed to the database within a safe integer range for the same input", async () => {
    const rowsChain = {
      from: vi.fn().mockReturnThis(),
      innerJoin: vi.fn().mockReturnThis(),
      where: vi.fn().mockReturnThis(),
      orderBy: vi.fn().mockReturnThis(),
      limit: vi.fn().mockReturnThis(),
      offset: vi.fn().mockResolvedValue([]),
    };
    const countChain = {
      from: vi.fn().mockReturnThis(),
      innerJoin: vi.fn().mockReturnThis(),
      where: vi.fn().mockResolvedValue([{ count: 0 }]),
    };
    let callIdx = 0;
    const db = {
      select: vi.fn(() => (callIdx++ === 0 ? rowsChain : countChain)),
    } as unknown as Database;

    await listPublicCompetitions({ page: 99_999_999_999_999_999_999, limit: 50 }, db);

    const offsetPassed = rowsChain.offset.mock.calls[0]?.[0];
    expect(Number.isSafeInteger(offsetPassed)).toBe(true);
    expect(offsetPassed).toBe((100_000 - 1) * 50);
  });

  it("asks the database for the 5 rows asked for, from the offset of its page, and the total is the count of the whole list", async () => {
    const rowsChain = {
      from: vi.fn().mockReturnThis(),
      innerJoin: vi.fn().mockReturnThis(),
      where: vi.fn().mockReturnThis(),
      orderBy: vi.fn().mockReturnThis(),
      limit: vi.fn().mockReturnThis(),
      offset: vi.fn().mockResolvedValue([]),
    };
    const countChain = {
      from: vi.fn().mockReturnThis(),
      innerJoin: vi.fn().mockReturnThis(),
      where: vi.fn().mockResolvedValue([{ count: 12 }]),
    };
    let callIdx = 0;
    const db = {
      select: vi.fn(() => (callIdx++ === 0 ? rowsChain : countChain)),
    } as unknown as Database;

    const result = await listPublicCompetitions({ page: 2, limit: 5 }, db);

    expect(rowsChain.limit).toHaveBeenCalledWith(5);
    expect(rowsChain.offset).toHaveBeenCalledWith(5);
    expect(result.meta).toMatchObject({ total: 12, page: 2, limit: 5, totalPages: 3 });
  });

  it("ends every sort order with the id of the competition, so two rows that tie keep one order over all pages", async () => {
    const dialect = new PgDialect();
    const lastOrderTermOf = async (sort: string): Promise<string> => {
      const rowsChain = {
        from: vi.fn().mockReturnThis(),
        innerJoin: vi.fn().mockReturnThis(),
        where: vi.fn().mockReturnThis(),
        orderBy: vi.fn().mockReturnThis(),
        limit: vi.fn().mockReturnThis(),
        offset: vi.fn().mockResolvedValue([]),
      };
      const countChain = {
        from: vi.fn().mockReturnThis(),
        innerJoin: vi.fn().mockReturnThis(),
        where: vi.fn().mockResolvedValue([{ count: 0 }]),
      };
      let callIdx = 0;
      const db = {
        select: vi.fn(() => (callIdx++ === 0 ? rowsChain : countChain)),
      } as unknown as Database;

      await listPublicCompetitions({ sort }, db);

      const terms = rowsChain.orderBy.mock.calls[0] ?? [];
      return dialect.sqlToQuery(terms[terms.length - 1] as SQL).sql;
    };

    expect(
      await Promise.all(["created_desc", "deadline_asc", "deadline_desc"].map(lastOrderTermOf)),
    ).toEqual(['"competitions"."id" asc', '"competitions"."id" asc', '"competitions"."id" asc']);
  });
});

describe("listPublicCompetitions — Meilisearch degradation", () => {
  afterEach(() => vi.clearAllMocks());

  it("falls back to DB when Meilisearch throws at runtime", async () => {
    const { isMeilisearchAvailable } = await import("@/server/search/availability");
    vi.mocked(isMeilisearchAvailable).mockReturnValue(true);

    const { getMeilisearchClient } = await import("@/server/search/client");
    vi.mocked(getMeilisearchClient).mockReturnValue({
      index: () => ({
        search: vi.fn().mockRejectedValue(new Error("connection refused")),
      }),
    } as unknown as ReturnType<typeof getMeilisearchClient>);

    const db = makeDb([makeRow()], 1);
    const result = await listPublicCompetitions({ q: "lomba" }, db);

    // Falls back to DB — searchEngine must be "db"
    expect(result.meta.searchEngine).toBe("db");
    expect(result.data).toHaveLength(1);
  });
});

// Builds a DB mock for the Meilisearch hydration path.
// listFromMeilisearch issues a single db.select() that terminates at .where() — no orderBy/limit/offset.
const makeHydrationDb = (rows: RawListingRow[]): Database =>
  ({
    select: vi.fn().mockReturnValue({
      from: vi.fn().mockReturnValue({
        innerJoin: vi.fn().mockReturnValue({
          where: vi.fn().mockResolvedValue(rows),
        }),
      }),
    }),
  }) as unknown as Database;

// DB mock for the Meili-hits-fail-hydration fallthrough: 1st select() serves the Meili
// hydration (from→innerJoin→where), 2nd serves listFromDb rows
// (from→innerJoin→where→orderBy→limit→offset), 3rd serves the count (from→innerJoin→where).
const makeMeiliThenDbMock = (
  hydrationRows: RawListingRow[],
  dbRows: RawListingRow[],
  total: number,
): Database => {
  const hydrationChain = {
    from: vi.fn().mockReturnThis(),
    innerJoin: vi.fn().mockReturnThis(),
    where: vi.fn().mockResolvedValue(hydrationRows),
  };
  const rowsChain = {
    from: vi.fn().mockReturnThis(),
    innerJoin: vi.fn().mockReturnThis(),
    where: vi.fn().mockReturnThis(),
    orderBy: vi.fn().mockReturnThis(),
    limit: vi.fn().mockReturnThis(),
    offset: vi.fn().mockResolvedValue(dbRows),
  };
  const countChain = {
    from: vi.fn().mockReturnThis(),
    innerJoin: vi.fn().mockReturnThis(),
    where: vi.fn().mockResolvedValue([{ count: total }]),
  };
  const chains = [hydrationChain, rowsChain, countChain];
  let idx = 0;
  return { select: vi.fn(() => chains[idx++]) } as unknown as Database;
};

describe("listPublicCompetitions — Meilisearch happy path", () => {
  afterEach(() => vi.clearAllMocks());

  it("returns results in Meilisearch relevance order, not DB row order", async () => {
    const { isMeilisearchAvailable } = await import("@/server/search/availability");
    vi.mocked(isMeilisearchAvailable).mockReturnValue(true);

    // Meilisearch returns comp_2 first (higher relevance), then comp_1.
    const { getMeilisearchClient } = await import("@/server/search/client");
    vi.mocked(getMeilisearchClient).mockReturnValue({
      index: () => ({
        search: vi.fn().mockResolvedValue({
          hits: [{ id: "comp_2" }, { id: "comp_1" }],
          estimatedTotalHits: 2,
        }),
      }),
    } as unknown as ReturnType<typeof getMeilisearchClient>);

    // DB hydration returns rows in a different order (comp_1 first, as returned by inArray query).
    const row1 = makeRow({ id: "comp_1", title: "Lomba A", slug: "lomba-a" });
    const row2 = makeRow({ id: "comp_2", title: "Lomba B", slug: "lomba-b" });
    const db = makeHydrationDb([row1, row2]);

    const result = await listPublicCompetitions({ q: "lomba" }, db);

    expect(result.meta.searchEngine).toBe("meilisearch");
    expect(result.data).toHaveLength(2);
    // Response must follow Meilisearch order: comp_2 before comp_1.
    expect(result.data[0]!.id).toBe("comp_2");
    expect(result.data[1]!.id).toBe("comp_1");
  });

  it("excludes stale Meilisearch IDs that are no longer published in DB (stale-index safety net)", async () => {
    const { isMeilisearchAvailable } = await import("@/server/search/availability");
    vi.mocked(isMeilisearchAvailable).mockReturnValue(true);

    // Meilisearch returns two IDs — comp_1 is stale (unpublished since indexing).
    const { getMeilisearchClient } = await import("@/server/search/client");
    vi.mocked(getMeilisearchClient).mockReturnValue({
      index: () => ({
        search: vi.fn().mockResolvedValue({
          hits: [{ id: "comp_1" }, { id: "comp_2" }],
          estimatedTotalHits: 2,
        }),
      }),
    } as unknown as ReturnType<typeof getMeilisearchClient>);

    // DB hydration only returns comp_2 — comp_1 is no longer status=published, so the
    // DB re-guard filters it out and it is absent from the hydration result set.
    const row2 = makeRow({ id: "comp_2", title: "Lomba B", slug: "lomba-b" });
    const db = makeHydrationDb([row2]);

    const result = await listPublicCompetitions({ q: "lomba" }, db);

    expect(result.meta.searchEngine).toBe("meilisearch");
    expect(result.data).toHaveLength(1);
    expect(result.data[0]!.id).toBe("comp_2");
  });
});

// DB mock for a search that reads the database before it asks the search server: the listing query,
// the count query, then the hydration of the search server's hits.
const makeDbThenMeiliMock = (
  dbRows: RawListingRow[],
  total: number,
  hydrationRows: RawListingRow[],
): Database => {
  const rowsChain = {
    from: vi.fn().mockReturnThis(),
    innerJoin: vi.fn().mockReturnThis(),
    where: vi.fn().mockReturnThis(),
    orderBy: vi.fn().mockReturnThis(),
    limit: vi.fn().mockReturnThis(),
    offset: vi.fn().mockResolvedValue(dbRows),
  };
  const countChain = {
    from: vi.fn().mockReturnThis(),
    innerJoin: vi.fn().mockReturnThis(),
    where: vi.fn().mockResolvedValue([{ count: total }]),
  };
  const hydrationChain = {
    from: vi.fn().mockReturnThis(),
    innerJoin: vi.fn().mockReturnThis(),
    where: vi.fn().mockResolvedValue(hydrationRows),
  };
  const chains = [rowsChain, countChain, hydrationChain];
  let idx = 0;
  return { select: vi.fn(() => chains[idx++]) } as unknown as Database;
};

const useSearchServer = async (search: ReturnType<typeof vi.fn>) => {
  const { isMeilisearchAvailable } = await import("@/server/search/availability");
  vi.mocked(isMeilisearchAvailable).mockReturnValue(true);
  const { getMeilisearchClient } = await import("@/server/search/client");
  vi.mocked(getMeilisearchClient).mockReturnValue({
    index: () => ({ search }),
  } as unknown as ReturnType<typeof getMeilisearchClient>);
};

describe("listPublicCompetitions — a search with a listed word", () => {
  afterEach(() => vi.clearAllMocks());

  it("answers from the database and does not ask the search server", async () => {
    const search = vi.fn();
    await useSearchServer(search);

    const result = await listPublicCompetitions({ q: "debate" }, makeDb([makeRow()], 1));

    expect(result.meta.searchEngine).toBe("db");
    expect(result.data.map((item) => item.id)).toEqual(["comp_1"]);
    expect(search).not.toHaveBeenCalled();
  });

  it("keeps the database answer on a page after the last one", async () => {
    const search = vi.fn();
    await useSearchServer(search);

    const result = await listPublicCompetitions({ q: "debate", page: 2 }, makeDb([], 5));

    expect(result.meta.searchEngine).toBe("db");
    expect(result.meta.total).toBe(5);
    expect(result.data).toEqual([]);
    expect(search).not.toHaveBeenCalled();
  });

  it("asks the search server when the database total is 0, and hands back its rows", async () => {
    const search = vi.fn().mockResolvedValue({ hits: [{ id: "comp_1" }], estimatedTotalHits: 1 });
    await useSearchServer(search);

    const result = await listPublicCompetitions(
      { q: "debate" },
      makeDbThenMeiliMock([], 0, [makeRow()]),
    );

    expect(search).toHaveBeenCalledTimes(1);
    expect(result.meta.searchEngine).toBe("meilisearch");
    expect(result.data.map((item) => item.id)).toEqual(["comp_1"]);
  });

  it("answers empty with one database search when the search server hydrates no row", async () => {
    const search = vi.fn().mockResolvedValue({ hits: [{ id: "stale" }], estimatedTotalHits: 1 });
    await useSearchServer(search);
    const db = makeDbThenMeiliMock([], 0, []);

    const result = await listPublicCompetitions({ q: "debate" }, db);

    expect(search).toHaveBeenCalledTimes(1);
    expect(result.meta).toMatchObject({ searchEngine: "db", total: 0 });
    expect(result.data).toEqual([]);
    // The listing query, the count query and the hydration.
    expect(db.select).toHaveBeenCalledTimes(3);
  });

  it("answers empty with one database search when the search server throws", async () => {
    const search = vi.fn().mockRejectedValue(new Error("connection refused"));
    await useSearchServer(search);
    const db = makeDbThenMeiliMock([], 0, []);

    const result = await listPublicCompetitions({ q: "debate" }, db);

    expect(search).toHaveBeenCalledTimes(1);
    expect(result.meta).toMatchObject({ searchEngine: "db", total: 0 });
    expect(result.data).toEqual([]);
    // The listing query and the count query.
    expect(db.select).toHaveBeenCalledTimes(2);
  });

  it("never asks the search server with a status filter", async () => {
    const search = vi.fn();
    await useSearchServer(search);

    const result = await listPublicCompetitions({ q: "debate", status: "closed" }, makeDb([], 0));

    expect(result.meta.searchEngine).toBe("db");
    expect(search).not.toHaveBeenCalled();
  });
});

describe("resolveUseSearch — Meili routing (spec §6)", () => {
  it("is false for a word by word search with the engine available", () => {
    expect(resolveUseSearch({ q: "lomba", textMatch: "by_word" }, true)).toBe(false);
  });

  it("uses search when q present, meili available, and no new filters", () => {
    expect(resolveUseSearch({ q: "lomba" }, true)).toBe(true);
  });

  it("forces DB path when status is active", () => {
    expect(resolveUseSearch({ q: "lomba", status: "closed" }, true)).toBe(false);
  });

  it("forces DB path when teamSize is active", () => {
    expect(resolveUseSearch({ q: "lomba", teamSize: "small" }, true)).toBe(false);
  });

  it("does not use search when meili unavailable", () => {
    expect(resolveUseSearch({ q: "lomba" }, false)).toBe(false);
  });

  it("does not use search when q is absent", () => {
    expect(resolveUseSearch({ topics: ["hackathon"] }, true)).toBe(false);
  });

  it("treats empty-string status/teamSize as absent", () => {
    expect(resolveUseSearch({ q: "lomba", status: "", teamSize: "" }, true)).toBe(true);
  });

  it("does not use search for a token-less query (punctuation only)", () => {
    expect(resolveUseSearch({ q: ";" }, true)).toBe(false);
    expect(resolveUseSearch({ q: "  " }, true)).toBe(false);
    expect(resolveUseSearch({ q: "!@#$" }, true)).toBe(false);
  });

  it("uses search for a query with a listed word", () => {
    expect(resolveUseSearch({ q: "debate" }, true)).toBe(true);
    expect(resolveUseSearch({ q: "lomba debat" }, true)).toBe(true);
  });

  it("uses search for general words and for words that are not listed", () => {
    expect(resolveUseSearch({ q: "lomba" }, true)).toBe(true);
    expect(resolveUseSearch({ q: "lomba robot" }, true)).toBe(true);
  });

  it("uses search for a listed word in a query of 9 words", () => {
    const nineWords = "debate satu dua tiga empat lima enam tujuh delapan";

    expect(resolveUseSearch({ q: nineWords }, true)).toBe(true);
  });

  it("uses search for a query that has at least one letter or digit", () => {
    expect(resolveUseSearch({ q: "a" }, true)).toBe(true);
    expect(resolveUseSearch({ q: "2026" }, true)).toBe(true);
  });
});

describe("resolveUseSearch — the location and audience filters", () => {
  it("leaves the search index when a location is chosen, with a search term", () => {
    expect(resolveUseSearch({ q: "lomba", location: "online" }, true)).toBe(false);
    expect(resolveUseSearch({ q: "lomba", location: "hybrid" }, true)).toBe(false);
  });

  it("leaves the search index when an audience level is ticked", () => {
    expect(resolveUseSearch({ q: "lomba", audience: "mahasiswa" }, true)).toBe(false);
    expect(resolveUseSearch({ q: "lomba", audience: "umum,smp" }, true)).toBe(false);
  });

  it("keeps the search index when the audience narrows nothing", () => {
    expect(resolveUseSearch({ q: "lomba", audience: "umum" }, true)).toBe(true);
    expect(resolveUseSearch({ q: "lomba", audience: "umum,mars" }, true)).toBe(true);
    expect(resolveUseSearch({ q: "lomba", audience: "mars" }, true)).toBe(true);
    expect(resolveUseSearch({ q: "lomba", audience: "" }, true)).toBe(true);
  });

  it("keeps the search index when the location is unknown or empty", () => {
    expect(resolveUseSearch({ q: "lomba", location: "mars" }, true)).toBe(true);
    expect(resolveUseSearch({ q: "lomba", location: "" }, true)).toBe(true);
  });
});

describe("resolveUseSearch — the fee filter", () => {
  it("leaves the search index when the fee range is narrowed, with a search term", () => {
    expect(resolveUseSearch({ q: "lomba", feeMax: "0" }, true)).toBe(false);
    expect(resolveUseSearch({ q: "lomba", feeMax: "100000" }, true)).toBe(false);
    expect(resolveUseSearch({ q: "lomba", feeMin: "25000" }, true)).toBe(false);
  });

  it("keeps the search index when the fee range is the whole track or unreadable", () => {
    expect(resolveUseSearch({ q: "lomba" }, true)).toBe(true);
    expect(resolveUseSearch({ q: "lomba", feeMin: "0", feeMax: "250000" }, true)).toBe(true);
    expect(resolveUseSearch({ q: "lomba", feeMin: "abc", feeMax: "30000" }, true)).toBe(true);
    expect(resolveUseSearch({ q: "lomba", feeMin: "", feeMax: "" }, true)).toBe(true);
  });

  it("ignores an old fee parameter", () => {
    const oldLink = { q: "lomba", fee: "free" };

    expect(resolveUseSearch(oldLink, true)).toBe(true);
  });
});

describe("buildFeeCondition", () => {
  it("applies no condition for the whole track, or an unreadable or old fee value", () => {
    expect(buildFeeCondition({})).toBeUndefined();
    expect(buildFeeCondition({ feeMin: "0", feeMax: "250000" })).toBeUndefined();
    expect(buildFeeCondition({ feeMin: "30000", feeMax: "300000" })).toBeUndefined();
  });

  it("ignores an old fee parameter", () => {
    const oldLink = { fee: "free", feeMin: "0" };

    expect(buildFeeCondition(oldLink)).toBeUndefined();
  });

  it("applies a condition for Gratis alone, a range from Gratis and a range from a price", () => {
    expect(buildFeeCondition({ feeMax: "0" })).toBeDefined();
    expect(buildFeeCondition({ feeMax: "100000" })).toBeDefined();
    expect(buildFeeCondition({ feeMin: "50000" })).toBeDefined();
    expect(buildFeeCondition({ feeMin: "25000", feeMax: "100000" })).toBeDefined();
  });

  const feeQueryFor = (filters: PublicListingFilters) =>
    new PgDialect().sqlToQuery(buildFeeCondition(filters)!);

  it("holds free competitions only for Gratis to Gratis, with no paid clause", () => {
    const query = feeQueryFor({ feeMax: "0" });

    expect(query.sql).toContain("is null");
    expect(query.sql).not.toContain("fee_currency");
  });

  it("holds free competitions and paid ones up to the upper end for a range from Gratis", () => {
    const query = feeQueryFor({ feeMax: "100000" });

    expect(query.sql).toContain("is null");
    expect(query.sql).toContain("fee_currency");
    expect(query.params).toContain("IDR");
    expect(query.params).toContain(100_000);
  });

  it("holds paid competitions only, from the lower end, for a range from a price", () => {
    const query = feeQueryFor({ feeMin: "50000" });

    expect(query.sql).not.toContain("is null");
    expect(query.sql).toContain("fee_currency");
    expect(query.params).toContain(50_000);
  });

  it("states no upper end when the range reaches the top of the track", () => {
    const query = feeQueryFor({ feeMin: "50000", feeMax: "250000" });

    expect(query.params).toContain(50_000);
    expect(query.params).not.toContain(250_000);
  });
});

describe("buildLocationCondition and buildAudienceCondition", () => {
  it("apply no condition for an unknown location or an audience that narrows nothing", () => {
    expect(buildLocationCondition({})).toBeUndefined();
    expect(buildLocationCondition({ location: "mars" })).toBeUndefined();
    expect(buildLocationCondition({ location: "Online" })).toBeUndefined();
    expect(buildAudienceCondition({})).toBeUndefined();
    expect(buildAudienceCondition({ audience: "umum" })).toBeUndefined();
    expect(buildAudienceCondition({ audience: "mars,umum,," })).toBeUndefined();
  });

  it("apply a condition for a known location and for a narrowing audience", () => {
    expect(buildLocationCondition({ location: "online" })).toBeDefined();
    expect(buildAudienceCondition({ audience: "umum,mahasiswa" })).toBeDefined();
  });
});

describe("listPublicCompetitions — token-less query never hits Meilisearch", () => {
  afterEach(() => vi.clearAllMocks());

  it("routes a punctuation-only query to the DB path even when Meili is available", async () => {
    const { isMeilisearchAvailable } = await import("@/server/search/availability");
    vi.mocked(isMeilisearchAvailable).mockReturnValue(true);

    const { getMeilisearchClient } = await import("@/server/search/client");
    const getClient = vi.mocked(getMeilisearchClient);

    const db = makeDb([], 0);
    const result = await listPublicCompetitions({ q: ";" }, db);

    expect(result.meta.searchEngine).toBe("db");
    expect(getClient).not.toHaveBeenCalled();
  });
});

describe("listPublicCompetitions — status/teamSize force the DB path", () => {
  afterEach(() => vi.clearAllMocks());

  it("uses the DB path (not Meilisearch) when a status filter is active, even with q", async () => {
    const { isMeilisearchAvailable } = await import("@/server/search/availability");
    vi.mocked(isMeilisearchAvailable).mockReturnValue(true);

    const { getMeilisearchClient } = await import("@/server/search/client");
    const getClient = vi.mocked(getMeilisearchClient);

    const db = makeDb([makeRow()], 1);
    const result = await listPublicCompetitions({ q: "lomba", status: "closed" }, db);

    expect(result.meta.searchEngine).toBe("db");
    expect(getClient).not.toHaveBeenCalled();
  });

  it("uses the DB path when a teamSize filter is active, even with q", async () => {
    const { isMeilisearchAvailable } = await import("@/server/search/availability");
    vi.mocked(isMeilisearchAvailable).mockReturnValue(true);

    const { getMeilisearchClient } = await import("@/server/search/client");
    const getClient = vi.mocked(getMeilisearchClient);

    const db = makeDb([makeRow()], 1);
    const result = await listPublicCompetitions({ q: "lomba", teamSize: "small" }, db);

    expect(result.meta.searchEngine).toBe("db");
    expect(getClient).not.toHaveBeenCalled();
  });
});

describe("countPublicRegistrants", () => {
  afterEach(() => vi.clearAllMocks());

  const makeCountDb = (rows: Array<{ count: number }>): Database =>
    ({
      select: vi.fn().mockReturnValue({
        from: vi.fn().mockReturnValue({
          where: vi.fn().mockResolvedValue(rows),
        }),
      }),
    }) as unknown as Database;

  it("returns the confirmed-registration count", async () => {
    const db = makeCountDb([{ count: 42 }]);
    expect(await countPublicRegistrants("comp_1", db)).toBe(42);
  });

  it("returns 0 when the count query yields no row", async () => {
    const db = makeCountDb([]);
    expect(await countPublicRegistrants("comp_1", db)).toBe(0);
  });
});

describe("deriveCTAState", () => {
  const past = new Date("2026-04-01T00:00:00Z");
  const future = new Date("2026-09-01T00:00:00Z");
  const now = new Date("2026-05-09T12:00:00Z");

  it("returns not_yet_open when now is before registration window", () => {
    expect(deriveCTAState(future, new Date("2026-10-01T00:00:00Z"), now)).toBe("not_yet_open");
  });

  it("returns open when now is within registration window", () => {
    expect(deriveCTAState(past, future, now)).toBe("open");
  });

  it("returns closed when now is after registration window", () => {
    expect(deriveCTAState(past, new Date("2026-04-30T00:00:00Z"), now)).toBe("closed");
  });

  it("returns closed when startAt is null", () => {
    expect(deriveCTAState(null, future, now)).toBe("closed");
  });

  it("returns closed when endAt is null", () => {
    expect(deriveCTAState(past, null, now)).toBe("closed");
  });

  it("deriveCTAState closes registration under review", () => {
    expect(deriveCTAState(past, future, now, null, true)).toBe("closed");
    expect(deriveCTAState(past, future, now, null, false)).toBe("open");
  });
});

describe("listPublicCompetitions — featured sort", () => {
  afterEach(() => vi.clearAllMocks());

  it("returns isFeatured field on each item", async () => {
    const featuredRow = makeRow({ id: "comp_f", isFeatured: true });
    const regularRow = makeRow({ id: "comp_r", isFeatured: false });
    const db = makeDb([featuredRow, regularRow], 2);
    const result = await listPublicCompetitions({}, db);
    expect(result.data.at(0)?.isFeatured).toBe(true);
    expect(result.data.at(1)?.isFeatured).toBe(false);
  });

  it("featured row appears before non-featured in DB result order", async () => {
    const featuredRow = makeRow({ id: "comp_f", title: "Unggulan", isFeatured: true });
    const regularRow = makeRow({ id: "comp_r", title: "Biasa", isFeatured: false });
    // DB mock returns rows in the order the service query would produce:
    // featured rows first (service passes isFeatured DESC as first orderBy).
    const db = makeDb([featuredRow, regularRow], 2);
    const result = await listPublicCompetitions({}, db);
    expect(result.data.at(0)?.id).toBe("comp_f");
    expect(result.data.at(1)?.id).toBe("comp_r");
  });
});

describe("F15 — deadline filter on Meilisearch path", () => {
  afterEach(() => vi.clearAllMocks());

  it("passes a deadline filter expression to Meilisearch search()", async () => {
    const { isMeilisearchAvailable } = await import("@/server/search/availability");
    vi.mocked(isMeilisearchAvailable).mockReturnValue(true);

    const searchFn = vi.fn().mockResolvedValue({ hits: [{ id: "comp_1" }], estimatedTotalHits: 1 });
    const { getMeilisearchClient } = await import("@/server/search/client");
    vi.mocked(getMeilisearchClient).mockReturnValue({
      index: () => ({ search: searchFn }),
    } as unknown as ReturnType<typeof getMeilisearchClient>);

    const db = makeHydrationDb([makeRow()]);
    await listPublicCompetitions({ q: "lomba" }, db);

    const [, searchOptions] = searchFn.mock.calls[0] as [unknown, { filter: string }];
    // Filter string must reference deadline with a numeric (unquoted) epoch comparison
    // and a null guard so past-deadline and no-deadline competitions are handled correctly.
    expect(searchOptions.filter).toContain("deadline");
    expect(searchOptions.filter).toContain("IS NULL");
    // Deadline stored as epoch seconds — comparison must be unquoted numeric, not ISO string.
    expect(searchOptions.filter).toMatch(/deadline >= \d+/);
  });

  describe("the topic filter", () => {
    const searchWith = async (topics: string[]): Promise<string> => {
      const { isMeilisearchAvailable } = await import("@/server/search/availability");
      vi.mocked(isMeilisearchAvailable).mockReturnValue(true);
      const searchFn = vi
        .fn()
        .mockResolvedValue({ hits: [{ id: "comp_1" }], estimatedTotalHits: 1 });
      const { getMeilisearchClient } = await import("@/server/search/client");
      vi.mocked(getMeilisearchClient).mockReturnValue({
        index: () => ({ search: searchFn }),
      } as unknown as ReturnType<typeof getMeilisearchClient>);

      await listPublicCompetitions({ q: "lomba", topics }, makeHydrationDb([makeRow()]));

      const [, searchOptions] = searchFn.mock.calls[0] as [unknown, { filter: string }];
      return searchOptions.filter;
    };

    it("puts topics IN the picked tokens, in the order picked, in the filter", async () => {
      expect(await searchWith(["essay", "debate"])).toContain('topics IN ["essay","debate"]');
    });

    it("drops a token that is not on the list and asks for no topic when none is left", async () => {
      expect(await searchWith(["sports", "law"])).toContain('topics IN ["law"]');
      expect(await searchWith(["sports"])).not.toContain("topics");
    });
  });

  it("featured-but-past-deadline: hydration empties, then falls through to the DB path", async () => {
    const { isMeilisearchAvailable } = await import("@/server/search/availability");
    vi.mocked(isMeilisearchAvailable).mockReturnValue(true);

    // Meilisearch returned a featured competition (stale index, deadline already passed).
    const { getMeilisearchClient } = await import("@/server/search/client");
    vi.mocked(getMeilisearchClient).mockReturnValue({
      index: () => ({
        search: vi
          .fn()
          .mockResolvedValue({ hits: [{ id: "comp_featured_stale" }], estimatedTotalHits: 1 }),
      }),
    } as unknown as ReturnType<typeof getMeilisearchClient>);

    // Meili hydration returns empty (deadline guard removed it); the DB fallthrough also finds
    // nothing. The user must never see a phantom count over an empty grid.
    const db = makeMeiliThenDbMock([], [], 0);
    const result = await listPublicCompetitions({ q: "unggulan" }, db);

    expect(result.meta.searchEngine).toBe("db");
    expect(result.meta.total).toBe(0);
    expect(result.data).toHaveLength(0);
  });

  it("stale-index: a Meili hit that fails hydration falls through to DB and surfaces the live row", async () => {
    const { isMeilisearchAvailable } = await import("@/server/search/availability");
    vi.mocked(isMeilisearchAvailable).mockReturnValue(true);

    // Meilisearch matches by a stale id that no longer hydrates from the DB.
    const { getMeilisearchClient } = await import("@/server/search/client");
    vi.mocked(getMeilisearchClient).mockReturnValue({
      index: () => ({
        search: vi.fn().mockResolvedValue({ hits: [{ id: "stale_id" }], estimatedTotalHits: 1 }),
      }),
    } as unknown as ReturnType<typeof getMeilisearchClient>);

    // Hydration of the stale id returns nothing, but the live row exists in the DB and is found
    // by the literal ILIKE fallthrough.
    const liveRow = makeRow({ id: "live_id", title: "National Business Case Competition" });
    const db = makeMeiliThenDbMock([], [liveRow], 1);
    const result = await listPublicCompetitions({ q: "competition" }, db);

    expect(result.meta.searchEngine).toBe("db");
    expect(result.meta.total).toBe(1);
    expect(result.data).toHaveLength(1);
    expect(result.data[0]!.title).toBe("National Business Case Competition");
  });
});

// DB mock for listFeaturedCompetitions: one select that ends at .limit().
const makeFeaturedDb = (rows: RawListingRow[]): Database =>
  ({
    select: vi.fn().mockReturnValue({
      from: vi.fn().mockReturnThis(),
      innerJoin: vi.fn().mockReturnThis(),
      where: vi.fn().mockReturnThis(),
      orderBy: vi.fn().mockReturnThis(),
      limit: vi.fn().mockResolvedValue(rows),
    }),
  }) as unknown as Database;

const useMeilisearchHits = async (ids: string[]) => {
  const { isMeilisearchAvailable } = await import("@/server/search/availability");
  vi.mocked(isMeilisearchAvailable).mockReturnValue(true);
  const { getMeilisearchClient } = await import("@/server/search/client");
  vi.mocked(getMeilisearchClient).mockReturnValue({
    index: () => ({
      search: vi.fn().mockResolvedValue({
        hits: ids.map((id) => ({ id })),
        estimatedTotalHits: ids.length,
      }),
    }),
  } as unknown as ReturnType<typeof getMeilisearchClient>);
};

const signedUrlFor = (key: string) => `https://files.test/${key}?expires=3600`;

describe("organiser logo address — database path", () => {
  afterEach(() => vi.clearAllMocks());

  it("returns the signed logo address of the institution's own logo", async () => {
    const db = makeDb([makeRow({ institutionLogoR2Key: "logos/lk.png" })], 1);

    const result = await listPublicCompetitions({}, db);

    expect(result.data[0]!.institutionLogoUrl).toBe(signedUrlFor("logos/lk.png"));
  });

  it("returns null and signs nothing for an institution with no logo", async () => {
    const db = makeDb([makeRow()], 1);

    const result = await listPublicCompetitions({}, db);

    expect(result.data[0]!.institutionLogoUrl).toBeNull();
    expect(generatePresignedGetUrl).not.toHaveBeenCalled();
  });

  it("never puts a storage key on the public item", async () => {
    const db = makeDb([makeRow({ institutionLogoR2Key: "logos/lk.png" })], 1);

    const result = await listPublicCompetitions({}, db);

    expect(result.data[0]).not.toHaveProperty("institutionLogoR2Key");
  });

  it("reads a page's logo keys in the listing query, not one query per card", async () => {
    const rows = [
      makeRow({ id: "comp_1", institutionLogoR2Key: "logos/a.png" }),
      makeRow({ id: "comp_2", institutionLogoR2Key: "logos/b.png" }),
      makeRow({ id: "comp_3", institutionLogoR2Key: "logos/c.png" }),
    ];
    const db = makeDb(rows, 3);

    await listPublicCompetitions({}, db);

    // The rows query and the count query, and nothing for the logos.
    expect(vi.mocked(db.select)).toHaveBeenCalledTimes(2);
  });

  it("signs one address per distinct logo, so one organiser's cards sign once", async () => {
    const rows = [
      makeRow({ id: "comp_1", institutionLogoR2Key: "logos/a.png" }),
      makeRow({ id: "comp_2", institutionLogoR2Key: "logos/a.png" }),
      makeRow({ id: "comp_3", institutionLogoR2Key: "logos/b.png" }),
    ];
    const db = makeDb(rows, 3);

    const result = await listPublicCompetitions({}, db);

    expect(generatePresignedGetUrl).toHaveBeenCalledTimes(2);
    expect(result.data.map((item) => item.institutionLogoUrl)).toEqual([
      signedUrlFor("logos/a.png"),
      signedUrlFor("logos/a.png"),
      signedUrlFor("logos/b.png"),
    ]);
  });

  it("signs for longer than the 300 seconds the home page caches its HTML", async () => {
    const db = makeDb([makeRow({ institutionLogoR2Key: "logos/lk.png" })], 1);

    await listPublicCompetitions({}, db);

    const expirySeconds = vi.mocked(generatePresignedGetUrl).mock.calls[0]![1];
    expect(expirySeconds).toBeGreaterThan(300);
  });

  it("falls back to no logo, and logs it, when a logo cannot be signed", async () => {
    vi.mocked(generatePresignedGetUrl).mockRejectedValueOnce(new Error("sign failed"));
    const rows = [
      makeRow({ id: "comp_1", institutionLogoR2Key: "logos/a.png" }),
      makeRow({ id: "comp_2", institutionLogoR2Key: "logos/b.png" }),
    ];
    const db = makeDb(rows, 2);

    const result = await listPublicCompetitions({}, db);

    expect(result.data).toHaveLength(2);
    const addresses = result.data.map((item) => item.institutionLogoUrl);
    expect(addresses).toContain(null);
    expect(addresses.filter(Boolean)).toHaveLength(1);
    expect(logger.warn).toHaveBeenCalledWith(
      "institution.media.read-url.failed",
      expect.objectContaining({ error: "sign failed" }),
    );
  });

  it("gives every card no logo, and still returns every row, when the store is unavailable", async () => {
    vi.mocked(isR2Available).mockReturnValue(false);
    const rows = [
      makeRow({ id: "comp_1", institutionLogoR2Key: "logos/a.png" }),
      makeRow({ id: "comp_2", institutionLogoR2Key: "logos/b.png" }),
      makeRow({ id: "comp_3" }),
    ];
    const db = makeDb(rows, 3);

    try {
      const result = await listPublicCompetitions({}, db);

      expect(result.data.map((item) => item.id)).toEqual(["comp_1", "comp_2", "comp_3"]);
      expect(result.data.map((item) => item.institutionLogoUrl)).toEqual([null, null, null]);
      expect(generatePresignedGetUrl).not.toHaveBeenCalled();
    } finally {
      vi.mocked(isR2Available).mockReturnValue(true);
    }
  });

  it("selects the institution's logo key and no key of its owner in the listing projection", async () => {
    const db = makeDb([makeRow()], 1);

    await listPublicCompetitions({}, db);

    const projection = vi.mocked(db.select).mock.calls[0]![0] as unknown as Record<string, unknown>;
    expect(projection).toHaveProperty("institutionLogoR2Key");
    expect(projection).not.toHaveProperty("institutionOwnerAvatarKey");
  });
});

describe("organiser logo address — search-index path", () => {
  afterEach(() => vi.clearAllMocks());

  it("returns cards with their signed logo addresses", async () => {
    await useMeilisearchHits(["comp_1", "comp_2"]);
    const db = makeHydrationDb([
      makeRow({ id: "comp_1", institutionLogoR2Key: "logos/a.png" }),
      makeRow({ id: "comp_2" }),
    ]);

    const result = await listPublicCompetitions({ q: "lomba" }, db);

    expect(result.meta.searchEngine).toBe("meilisearch");
    expect(result.data[0]!.institutionLogoUrl).toBe(signedUrlFor("logos/a.png"));
    expect(result.data[1]!.institutionLogoUrl).toBeNull();
  });

  it("reads the logo keys in the one hydration query", async () => {
    await useMeilisearchHits(["comp_1", "comp_2", "comp_3"]);
    const db = makeHydrationDb([
      makeRow({ id: "comp_1", institutionLogoR2Key: "logos/a.png" }),
      makeRow({ id: "comp_2", institutionLogoR2Key: "logos/b.png" }),
      makeRow({ id: "comp_3", institutionLogoR2Key: "logos/c.png" }),
    ]);

    await listPublicCompetitions({ q: "lomba" }, db);

    expect(vi.mocked(db.select)).toHaveBeenCalledTimes(1);
  });
});

describe("organiser logo address — featured list", () => {
  afterEach(() => vi.clearAllMocks());

  it("returns featured cards with their signed logo addresses, from one query", async () => {
    const db = makeFeaturedDb([
      makeRow({ id: "comp_1", isFeatured: true, institutionLogoR2Key: "logos/a.png" }),
      makeRow({ id: "comp_2", isFeatured: true, institutionLogoR2Key: "logos/b.png" }),
    ]);

    const result = await listFeaturedCompetitions(4, db);

    expect(result.map((item) => item.institutionLogoUrl)).toEqual([
      signedUrlFor("logos/a.png"),
      signedUrlFor("logos/b.png"),
    ]);
    expect(vi.mocked(db.select)).toHaveBeenCalledTimes(1);
  });
});

// ---------------------------------------------------------------------------------------------
// The team size range condition.
//
// The condition is SQL and these tests run without a database, so the SQL that production builds is
// compiled and then evaluated row by row by the small reader below. The reader understands only the
// pieces this condition uses and throws on anything else, so a change to a different SQL shape
// fails here instead of being skipped. The expected answer comes from `allowedSizesOverlap`, which
// states the rule in plain code and shares nothing with the condition.
// ---------------------------------------------------------------------------------------------

type TeamRow = {
  mode: "individual" | "team" | "both" | null;
  min: number | null;
  max: number | null;
};

const COLUMN_FOR_SQL_NAME: Record<string, keyof TeamRow> = {
  mode: "mode",
  min_team_size: "min",
  max_team_size: "max",
};

const SQL_TOKEN = /\s*(\(|\)|"competitions"\."[a-z_]+"|\$\d+|>=|<=|=|\bis null\b|\band\b|\bor\b)/y;

const tokenizeSql = (text: string): string[] => {
  const tokens: string[] = [];
  SQL_TOKEN.lastIndex = 0;
  while (SQL_TOKEN.lastIndex < text.trimEnd().length) {
    const match = SQL_TOKEN.exec(text);
    if (!match)
      throw new Error(
        `The test reader cannot read this SQL near: ${text.slice(SQL_TOKEN.lastIndex)}`,
      );
    tokens.push(match[1]!);
  }
  return tokens;
};

const evaluateCondition = (condition: SQL, row: TeamRow): boolean => {
  const compiled = new PgDialect().sqlToQuery(condition);
  const tokens = tokenizeSql(compiled.sql);
  let position = 0;

  const next = () => tokens[position++]!;
  const peek = () => tokens[position];

  const readColumnValue = (token: string): number | string | null => {
    const sqlName = /"competitions"\."([a-z_]+)"/.exec(token)?.[1];
    const key = sqlName ? COLUMN_FOR_SQL_NAME[sqlName] : undefined;
    if (!key) throw new Error(`The test reader does not know the column ${token}`);
    return row[key];
  };

  const readComparison = (): boolean => {
    const left = readColumnValue(next());
    const operator = next();
    if (operator === "is null") return left === null;
    const placeholder = next();
    const right = compiled.params[Number.parseInt(placeholder.slice(1), 10) - 1] as number | string;
    // As in SQL, a comparison with null is never true.
    if (left === null) return false;
    if (operator === "=") return left === right;
    if (operator === ">=") return (left as number) >= (right as number);
    if (operator === "<=") return (left as number) <= (right as number);
    throw new Error(`The test reader does not know the operator ${operator}`);
  };

  const readAtom = (): boolean => {
    if (peek() !== "(") return readComparison();
    next();
    const inner = readOr();
    if (next() !== ")") throw new Error("The test reader expected a closing bracket");
    return inner;
  };

  const readAnd = (): boolean => {
    let result = readAtom();
    while (peek() === "and") {
      next();
      const right = readAtom();
      result = result && right;
    }
    return result;
  };

  function readOr(): boolean {
    let result = readAnd();
    while (peek() === "or") {
      next();
      const right = readAnd();
      result = result || right;
    }
    return result;
  }

  const answer = readOr();
  if (position !== tokens.length)
    throw new Error("The test reader stopped before the end of the SQL");
  return answer;
};

// The rule, written the plain way: what sizes a competition allows, and whether they touch the range.
const allowedSizesOverlap = (row: TeamRow, range: { min: number; max: number | null }): boolean => {
  const unbounded = Number.POSITIVE_INFINITY;
  const spans = {
    individual: { from: 1, to: 1 },
    team: { from: row.min ?? 2, to: row.max ?? unbounded },
    both: { from: 1, to: row.max ?? unbounded },
  };
  if (row.mode === null) return false;
  const span = spans[row.mode];
  return span.from <= (range.max ?? unbounded) && span.to >= range.min;
};

const TEAM_ROWS: TeamRow[] = [
  { mode: "individual", min: null, max: null },
  { mode: "individual", min: 3, max: 5 },
  { mode: "team", min: null, max: null },
  { mode: "team", min: 2, max: 4 },
  { mode: "team", min: 1, max: 3 },
  { mode: "team", min: 5, max: null },
  { mode: "team", min: null, max: 3 },
  { mode: "team", min: 6, max: 8 },
  { mode: "team", min: 12, max: 20 },
  { mode: "both", min: null, max: null },
  { mode: "both", min: null, max: 4 },
  { mode: "both", min: 3, max: 6 },
  { mode: "both", min: null, max: 1 },
  { mode: null, min: 2, max: 4 },
];

describe("buildTeamRangeCondition", () => {
  it("shows exactly the competitions whose allowed sizes overlap the range, for every range", () => {
    for (let low = 1; low <= 10; low++) {
      for (let high = low; high <= 10; high++) {
        const isWholeTrack = low === 1 && high === 10;
        if (isWholeTrack) continue;
        const condition = buildTeamRangeCondition({ teamMin: String(low), teamMax: String(high) });
        const range = { min: low, max: high === 10 ? null : high };

        for (const row of TEAM_ROWS) {
          const shown = evaluateCondition(condition!, row);
          expect({ range: [low, high], row, shown }).toEqual({
            range: [low, high],
            row,
            shown: allowedSizesOverlap(row, range),
          });
        }
      }
    }
  });

  it("reads teamMax 10 as no upper bound", () => {
    const condition = buildTeamRangeCondition({ teamMin: "5", teamMax: "10" })!;

    expect(evaluateCondition(condition, { mode: "team", min: 12, max: 20 })).toBe(true);
    expect(evaluateCondition(condition, { mode: "team", min: 2, max: 4 })).toBe(false);
  });

  it("reads a missing end as open", () => {
    const fromTwo = buildTeamRangeCondition({ teamMin: "2" })!;
    const upToFour = buildTeamRangeCondition({ teamMax: "4" })!;

    expect(evaluateCondition(fromTwo, { mode: "team", min: 12, max: 20 })).toBe(true);
    expect(evaluateCondition(fromTwo, { mode: "individual", min: null, max: null })).toBe(false);
    expect(evaluateCondition(upToFour, { mode: "team", min: 6, max: 8 })).toBe(false);
    expect(evaluateCondition(upToFour, { mode: "individual", min: null, max: null })).toBe(true);
  });

  it("shows only individual and both competitions when both ends sit on 1", () => {
    const condition = buildTeamRangeCondition({ teamMin: "1", teamMax: "1" })!;

    expect(evaluateCondition(condition, { mode: "individual", min: null, max: null })).toBe(true);
    expect(evaluateCondition(condition, { mode: "both", min: null, max: 4 })).toBe(true);
    expect(evaluateCondition(condition, { mode: "team", min: null, max: null })).toBe(false);
    expect(evaluateCondition(condition, { mode: "team", min: 1, max: 3 })).toBe(true);
  });

  it("applies no condition when the range covers every size or no range is given", () => {
    expect(buildTeamRangeCondition({})).toBeUndefined();
    expect(buildTeamRangeCondition({ teamMin: "1", teamMax: "10" })).toBeUndefined();
    expect(buildTeamRangeCondition({ teamMin: "1" })).toBeUndefined();
    expect(buildTeamRangeCondition({ teamMax: "10" })).toBeUndefined();
  });

  it("treats an unreadable end as open", () => {
    expect(buildTeamRangeCondition({ teamMin: "abc", teamMax: "11" })).toBeUndefined();
    expect(buildTeamRangeCondition({ teamMin: "0", teamMax: "-2" })).toBeUndefined();
    expect(buildTeamRangeCondition({ teamMin: "2.5" })).toBeUndefined();
  });

  it("filters an old teamSize link as the range it stands for", () => {
    const small = buildTeamRangeCondition({ teamSize: "small" })!;
    const asRange = buildTeamRangeCondition({ teamMin: "2", teamMax: "4" })!;

    for (const row of TEAM_ROWS) {
      expect(evaluateCondition(small, row)).toBe(evaluateCondition(asRange, row));
    }
    expect(buildTeamRangeCondition({ teamSize: "solo" })).toBeDefined();
    expect(buildTeamRangeCondition({ teamSize: "large" })).toBeDefined();
    expect(buildTeamRangeCondition({ teamSize: "huge" })).toBeUndefined();
  });

  it("lets a range override an old teamSize word", () => {
    const condition = buildTeamRangeCondition({ teamSize: "solo", teamMin: "5", teamMax: "6" })!;

    expect(evaluateCondition(condition, { mode: "individual", min: null, max: null })).toBe(false);
    expect(evaluateCondition(condition, { mode: "team", min: 5, max: 6 })).toBe(true);
  });

  it("filters an old mode link as the range it stands for", () => {
    const individual = buildTeamRangeCondition({ mode: "individual" })!;
    const team = buildTeamRangeCondition({ mode: "team" })!;
    const individualAsRange = buildTeamRangeCondition({ teamMin: "1", teamMax: "1" })!;
    const teamAsRange = buildTeamRangeCondition({ teamMin: "2" })!;

    for (const row of TEAM_ROWS) {
      expect(evaluateCondition(individual, row)).toBe(evaluateCondition(individualAsRange, row));
      expect(evaluateCondition(team, row)).toBe(evaluateCondition(teamAsRange, row));
    }
  });

  it("applies no condition for mode both or a mode it does not know", () => {
    expect(buildTeamRangeCondition({ mode: "both" })).toBeUndefined();
    expect(buildTeamRangeCondition({ mode: "online" })).toBeUndefined();
  });

  it("filters a link that has both old parameters on the narrower overlap of the two", () => {
    const condition = buildTeamRangeCondition({ mode: "team", teamSize: "small" })!;
    const asRange = buildTeamRangeCondition({ teamMin: "2", teamMax: "4" })!;

    for (const row of TEAM_ROWS) {
      expect(evaluateCondition(condition, row)).toBe(evaluateCondition(asRange, row));
    }
  });

  it("lets a range override an old mode word", () => {
    const condition = buildTeamRangeCondition({ mode: "individual", teamMin: "5", teamMax: "6" })!;

    expect(evaluateCondition(condition, { mode: "individual", min: null, max: null })).toBe(false);
    expect(evaluateCondition(condition, { mode: "team", min: 5, max: 6 })).toBe(true);
  });

  it("answers a reversed range with the rows of the range the slider shows", () => {
    const reversed = buildTeamRangeCondition({ teamMin: "7", teamMax: "3" })!;
    const shownOnSlider = buildTeamRangeCondition({ teamMin: "3", teamMax: "3" })!;

    for (const row of TEAM_ROWS) {
      expect(evaluateCondition(reversed, row)).toBe(evaluateCondition(shownOnSlider, row));
    }
  });
});

describe("resolveUseSearch — the team range forces the DB path", () => {
  it("forces the DB path when teamMin or teamMax is present", () => {
    expect(resolveUseSearch({ q: "lomba", teamMin: "2" }, true)).toBe(false);
    expect(resolveUseSearch({ q: "lomba", teamMax: "4" }, true)).toBe(false);
  });

  it("treats empty teamMin and teamMax as absent", () => {
    expect(resolveUseSearch({ q: "lomba", teamMin: "", teamMax: "" }, true)).toBe(true);
  });

  it("forces the DB path for an old mode link that stands for a range, and not for mode both", () => {
    expect(resolveUseSearch({ q: "lomba", mode: "team" }, true)).toBe(false);
    expect(resolveUseSearch({ q: "lomba", mode: "individual" }, true)).toBe(false);
    expect(resolveUseSearch({ q: "lomba", mode: "both" }, true)).toBe(true);
  });

  it("does not force the DB path for a range that covers the whole track", () => {
    expect(resolveUseSearch({ q: "lomba", teamMin: "1", teamMax: "10" }, true)).toBe(true);
  });
});

describe("listPublicCompetitions — the filters reach the database query", () => {
  afterEach(() => vi.clearAllMocks());

  // Hands back the WHERE of the rows query and of the count query as compiled SQL with its values.
  const compiledWheres = async (filters: Parameters<typeof listPublicCompetitions>[0]) => {
    const rowsWheres: unknown[] = [];
    const countWheres: unknown[] = [];
    const rowsChain = {
      from: vi.fn().mockReturnThis(),
      innerJoin: vi.fn().mockReturnThis(),
      where: vi.fn((condition: unknown) => {
        rowsWheres.push(condition);
        return rowsChain;
      }),
      orderBy: vi.fn().mockReturnThis(),
      limit: vi.fn().mockReturnThis(),
      offset: vi.fn().mockResolvedValue([]),
    };
    const countChain = {
      from: vi.fn().mockReturnThis(),
      innerJoin: vi.fn().mockReturnThis(),
      where: vi.fn((condition: unknown) => {
        countWheres.push(condition);
        return Promise.resolve([{ count: 0 }]);
      }),
    };
    let callIndex = 0;
    const db = {
      select: vi.fn(() => (callIndex++ === 0 ? rowsChain : countChain)),
    } as unknown as Database;

    await listPublicCompetitions(filters, db);
    const dialect = new PgDialect();
    return {
      rows: dialect.sqlToQuery(rowsWheres[0] as SQL),
      count: dialect.sqlToQuery(countWheres[0] as SQL),
    };
  };

  const compiledListingWhere = async (filters: Parameters<typeof listPublicCompetitions>[0]) =>
    (await compiledWheres(filters)).rows;

  const withoutPlaceholderNumbers = (text: string) => text.replace(/\$\d+/g, "$");

  // The listing reads the range on the columns of the cabang, and buildTeamRangeCondition writes
  // the same rule on the competition's own columns.
  const onCabangColumns = (text: string) =>
    text.replace(
      /"competitions"\."(mode|min_team_size|max_team_size)"/g,
      '"competition_categories"."$1"',
    );

  it("puts the team range condition into the query for teamMin and teamMax", async () => {
    const filters = { teamMin: "2", teamMax: "4" };
    const compiled = await compiledListingWhere(filters);
    const expected = new PgDialect().sqlToQuery(buildTeamRangeCondition(filters)!);

    expect(withoutPlaceholderNumbers(compiled.sql)).toContain(
      withoutPlaceholderNumbers(onCabangColumns(expected.sql)),
    );
  });

  it("puts the same condition into the query for an old teamSize link", async () => {
    const compiled = await compiledListingWhere({ teamSize: "large" });
    const expected = new PgDialect().sqlToQuery(buildTeamRangeCondition({ teamSize: "large" })!);

    expect(withoutPlaceholderNumbers(compiled.sql)).toContain(
      withoutPlaceholderNumbers(onCabangColumns(expected.sql)),
    );
  });

  it("leaves the team columns out when no range is asked for", async () => {
    const compiled = await compiledListingWhere({});

    expect(compiled.sql).not.toContain("min_team_size");
    expect(compiled.sql).not.toContain("max_team_size");
  });

  it("filters an old mode link through the range it stands for and not a second time", async () => {
    const fromMode = await compiledListingWhere({ mode: "team" });
    const fromRange = await compiledListingWhere({ teamMin: "2" });

    expect(fromMode).toEqual(fromRange);
  });

  it("leaves the mode column out for an old mode both link", async () => {
    const compiled = await compiledListingWhere({ mode: "both" });

    expect(compiled.sql).not.toContain('"competitions"."mode"');
  });

  it("carries the team range into the count query, with the same condition as the rows", async () => {
    const filters = { teamMin: "2", teamMax: "4" };
    const { rows, count } = await compiledWheres(filters);
    const range = new PgDialect().sqlToQuery(buildTeamRangeCondition(filters)!);

    expect(count).toEqual(rows);
    expect(withoutPlaceholderNumbers(count.sql)).toContain(
      withoutPlaceholderNumbers(onCabangColumns(range.sql)),
    );
    expect(count.params).toEqual(expect.arrayContaining(range.params));
  });

  it("combines the range with the public listing condition by AND", async () => {
    const filters = { teamMin: "2", teamMax: "4" };
    const compiled = await compiledListingWhere(filters);
    const visibility = new PgDialect().sqlToQuery(buildPublicListingCondition());
    const range = new PgDialect().sqlToQuery(buildTeamRangeCondition(filters)!);

    const sql = withoutPlaceholderNumbers(compiled.sql);
    expect(sql.startsWith(`(${withoutPlaceholderNumbers(visibility.sql)} and `)).toBe(true);
    expect(sql).toContain(withoutPlaceholderNumbers(onCabangColumns(range.sql)));
  });
});

describe("listPublicCompetitions — an institution filter that is no slug", () => {
  it("gives an empty page and calls neither the search engine nor the database", async () => {
    const { isMeilisearchAvailable } = await import("@/server/search/availability");
    vi.mocked(isMeilisearchAvailable).mockReturnValue(true);
    const { getMeilisearchClient } = await import("@/server/search/client");
    const search = vi.fn(async () => ({ hits: [], estimatedTotalHits: 0 }));
    vi.mocked(getMeilisearchClient).mockReturnValue({
      index: () => ({ search }),
    } as unknown as ReturnType<typeof getMeilisearchClient>);
    const db = makeDb([], 0);

    const result = await listPublicCompetitions(
      { q: "robot", institutionSlug: 'kampus" OR status = "draft', page: 2, limit: 5 },
      db,
    );

    expect(search).not.toHaveBeenCalled();
    expect(db.select).not.toHaveBeenCalled();
    expect(result).toEqual({
      data: [],
      meta: { total: 0, page: 2, limit: 5, totalPages: 0, searchEngine: "db" },
    });
  });
});
