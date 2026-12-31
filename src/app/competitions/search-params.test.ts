// @vitest-environment node

// A REPEATED QUERY PARAMETER ARRIVES AS AN ARRAY.
//
// `?q=a&q=b` gives Next `{ q: ["a", "b"] }`, and the listing page declared its params as plain
// strings. That compiled, so nothing objected until the array reached `filters.q?.trim()` in the
// listing service and the public page answered HTTP 500 — on the one surface this step exists to
// make readable by crawlers, which are exactly the callers that follow a malformed link.
//
// The sibling path never had the defect: `/api/v1/competitions` reads through
// `URLSearchParams.get`, which returns the first value and drops the rest. These tests pin the page
// to that same behaviour, so the two paths cannot answer a repeated parameter differently again.

import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { drizzle } from "drizzle-orm/pg-proxy";
import {
  CARRIED_FILTERS,
  CLEAR_FEE_PARAMS,
  DEFAULT_FILTER_SELECTION,
  competitionsHref,
  describeFeeAmount,
  describeFeeForSpeech,
  describeFeeRange,
  describeTeamRange,
  describeTeamSizeForSpeech,
  feeRangeToParams,
  readCompetitionSearchParams,
  readFilterSelection,
  selectionToParams,
  teamRangeToParams,
} from "./search-params";

import { formatRupiah } from "@/lib/finance/payment-display";
import PublicCompetitionsPage from "./page";

// The page is drawn with the listing service it really calls, on a database that records what it
// is sent. The two controls above the list are left out.
const database = vi.hoisted(() => ({ sent: [] as unknown[] }));

vi.mock("@/server/db/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/db/client")>()),
  getDb: () =>
    drizzle(async (_query, params) => {
      database.sent.push(...params);
      return { rows: [] };
    }),
}));
vi.mock("@/server/search/availability", () => ({ isMeilisearchAvailable: () => false }));
vi.mock("@/server/language/request-language", () => ({
  readRequestLanguage: async () => "id",
}));
vi.mock("./competition-filter-bar", () => ({ CompetitionFilterBar: () => null }));
vi.mock("./competition-search-form", () => ({ CompetitionSearchForm: () => null }));
vi.mock("./remember-listing-address", () => ({ RememberListingAddress: () => null }));

// formatRupiah separates "Rp" from the digits with a no-break space.
const rupiah = (digits: string): string => `Rp ${digits}`;

describe("readCompetitionSearchParams", () => {
  it("takes the first value of every repeated parameter but topic, as URLSearchParams.get does", () => {
    const narrowed = readCompetitionSearchParams({
      q: ["a", "b"],
      topic: ["hackathon", "essay"],
      mode: ["online", "offline"],
      status: ["all", "open"],
      teamSize: ["solo", "small"],
      teamMin: ["2", "3"],
      teamMax: ["4", "5"],
      location: ["online", "offline"],
      audience: ["mahasiswa,smp", "sd"],
      feeMin: ["25000", "50000"],
      feeMax: ["100000", "150000"],
      sort: ["deadline_asc", "created_desc"],
      page: ["2", "9"],
    });

    expect(narrowed).toEqual({
      q: "a",
      topic: ["hackathon", "essay"],
      mode: "online",
      status: "all",
      teamSize: "solo",
      teamMin: "2",
      teamMax: "4",
      location: "online",
      audience: "mahasiswa,smp",
      feeMin: "25000",
      feeMax: "100000",
      sort: "deadline_asc",
      page: "2",
    });
  });

  it("reads no fee parameter, so an old fee=free link asks for nothing", () => {
    expect(readCompetitionSearchParams({ fee: "free" })).not.toHaveProperty("fee");
  });

  it("leaves a plain scalar untouched", () => {
    expect(readCompetitionSearchParams({ q: "hackathon", page: "3" })).toMatchObject({
      q: "hackathon",
      page: "3",
    });
  });

  it("returns undefined for an absent parameter and for an empty repetition", () => {
    const narrowed = readCompetitionSearchParams({ q: [] });

    expect(narrowed.q).toBeUndefined();
    expect(narrowed.topic).toEqual([]);
  });

  it("reads every repeated topic parameter in the order given", () => {
    expect(readCompetitionSearchParams({ topic: ["essay", "debate"] }).topic).toEqual([
      "essay",
      "debate",
    ]);
  });

  it("reads a single topic parameter as a list of one", () => {
    expect(readCompetitionSearchParams({ topic: "essay" }).topic).toEqual(["essay"]);
  });

  it("drops a topic token that is not on the list", () => {
    expect(readCompetitionSearchParams({ topic: "sports" }).topic).toEqual([]);
    expect(readCompetitionSearchParams({ topic: ["sports", "law", "law"] }).topic).toEqual(["law"]);
  });

  it("reads no category parameter, so an old ?category= link asks for nothing", () => {
    expect(readCompetitionSearchParams({ category: "hackathon" })).not.toHaveProperty("category");
  });

  it("yields values a string consumer can call string methods on", () => {
    // The actual crash, reproduced at the boundary that now prevents it: the listing service calls
    // `.trim()` on `q`. An array has no `.trim`, so this is the assertion that would have caught
    // the 500 before it shipped.
    const { q } = readCompetitionSearchParams({ q: ["  hackathon  ", "b"] });

    expect(() => q?.trim()).not.toThrow();
    expect(q?.trim()).toBe("hackathon");
  });

  it("ignores query parameters the listing does not read", () => {
    const narrowed = readCompetitionSearchParams({ utm_source: "x", q: "y" });

    expect(narrowed).not.toHaveProperty("utm_source");
    expect(narrowed.q).toBe("y");
  });
});

describe("the team size range in the address", () => {
  it("writes both ends for a range inside the track and leaves an end on the track end out", () => {
    expect(teamRangeToParams({ min: 2, max: 4 })).toEqual({ teamMin: "2", teamMax: "4" });
    expect(teamRangeToParams({ min: 2, max: 10 })).toEqual({
      teamMin: "2",
      teamMax: undefined,
    });
    expect(teamRangeToParams({ min: 1, max: 1 })).toEqual({
      teamMin: undefined,
      teamMax: "1",
    });
    expect(teamRangeToParams({ min: 1, max: 10 })).toEqual({
      teamMin: undefined,
      teamMax: undefined,
    });
  });

  it("says Individu in place of 1 at the start of a range", () => {
    expect(describeTeamRange({ min: 1, max: 1 }, "id")).toBe("Individu");
    expect(describeTeamRange({ min: 1, max: 5 }, "id")).toBe("Individu sampai 5");
    expect(describeTeamRange({ min: 1, max: 10 }, "id")).toBe("Individu sampai 10+");
    expect(describeTeamRange({ min: 2, max: 4 }, "id")).toBe("2 sampai 4");
    expect(describeTeamRange({ min: 2, max: 5 }, "id")).toBe("2 sampai 5");
  });

  it("says Individu for a handle on 1 and keeps the other numbers for speech", () => {
    expect(describeTeamSizeForSpeech(1, "id")).toBe("Individu");
    expect(describeTeamSizeForSpeech(2, "id")).toBe("2");
    expect(describeTeamSizeForSpeech(10, "id")).toBe("10 atau lebih");
  });

  it("is carried through a search and into a link", () => {
    expect(CARRIED_FILTERS).toContain("teamMin");
    expect(CARRIED_FILTERS).toContain("teamMax");
    expect(CARRIED_FILTERS).toContain("mode");
    expect(CARRIED_FILTERS).toContain("teamSize");
    expect(competitionsHref({ teamMin: "2", teamMax: "4" }, { page: "3" })).toBe(
      "/competitions?teamMin=2&teamMax=4&page=3",
    );
  });
});

describe("competitionsHref query", () => {
  it("drops what an override clears, and is the bare path when nothing is left", () => {
    expect(competitionsHref({ q: "a", topic: ["law"] }, { topic: undefined })).toBe(
      "/competitions?q=a",
    );
    expect(competitionsHref({})).toBe("/competitions");
  });

  it("carries every picked topic through a search and into a link", () => {
    expect(CARRIED_FILTERS).toContain("topic");
    expect(competitionsHref({ topic: ["essay", "debate"] }, { page: "2" })).toBe(
      "/competitions?topic=essay&topic=debate&page=2",
    );
  });
});

describe("the fee range in the address", () => {
  it("writes both ends for a range inside the track and leaves an end on the track end out", () => {
    expect(feeRangeToParams({ min: 25_000, max: 100_000 })).toEqual({
      feeMin: "25000",
      feeMax: "100000",
    });
    expect(feeRangeToParams({ min: 50_000, max: 250_000 })).toEqual({
      feeMin: "50000",
      feeMax: undefined,
    });
    expect(feeRangeToParams({ min: 0, max: 0 })).toEqual({ feeMin: undefined, feeMax: "0" });
    expect(feeRangeToParams({ min: 0, max: 250_000 })).toEqual(CLEAR_FEE_PARAMS);
  });
});

describe("the words of the fee range", () => {
  it("says Gratis at 0, Rp 250.000+ at the top of the track and formatRupiah between", () => {
    expect(describeFeeAmount(0, "id")).toBe("Gratis");
    expect(describeFeeAmount(25_000, "id")).toBe(rupiah("25.000"));
    expect(describeFeeAmount(250_000, "id")).toBe(`${rupiah("250.000")}+`);
  });

  it("says Gratis for a handle on 0 and atau lebih at the top of the track for speech", () => {
    expect(describeFeeForSpeech(0, "id")).toBe("Gratis");
    expect(describeFeeForSpeech(25_000, "id")).toBe(rupiah("25.000"));
    expect(describeFeeForSpeech(250_000, "id")).toBe(`${rupiah("250.000")} atau lebih`);
  });

  it.each([
    [{ min: 0, max: 0 }, "Gratis"],
    [{ min: 0, max: 100_000 }, `Gratis sampai ${rupiah("100.000")}`],
    [{ min: 0, max: 250_000 }, `Gratis sampai ${rupiah("250.000")}+`],
    [{ min: 25_000, max: 100_000 }, `${rupiah("25.000")} sampai ${rupiah("100.000")}`],
    [{ min: 50_000, max: 250_000 }, `${rupiah("50.000")} sampai ${rupiah("250.000")}+`],
  ])("words %j as %s", (range, words) => {
    expect(describeFeeRange(range, "id")).toBe(words);
  });
});

describe("a filter selection", () => {
  it("reads the defaults from an empty address", () => {
    expect(readFilterSelection({})).toEqual(DEFAULT_FILTER_SELECTION);
  });

  it("reads an old mode or teamSize link as the range it stands for", () => {
    expect(readFilterSelection({ mode: "team" }).teamRange).toEqual({ min: 2, max: 10 });
    expect(readFilterSelection({ teamSize: "small" }).teamRange).toEqual({ min: 2, max: 4 });
  });

  it("becomes address parameters, and a team range replaces an old mode and teamSize word", () => {
    const params = selectionToParams({
      topic: ["debate", "essay"],
      status: "open",
      sort: "deadline_asc",
      teamRange: { min: 2, max: 4 },
      location: "online",
      audience: ["mahasiswa", "smp"],
      feeRange: { min: 0, max: 250_000 },
    });

    expect(params).toEqual({
      topic: ["debate", "essay"],
      status: "open",
      sort: "deadline_asc",
      location: "online",
      audience: "mahasiswa,smp",
      mode: undefined,
      teamSize: undefined,
      teamMin: "2",
      teamMax: "4",
      feeMin: undefined,
      feeMax: undefined,
    });
  });

  it("reads a location and an audience from the address, keeping only the known ones", () => {
    expect(readFilterSelection({ location: "hybrid", audience: "smp,mahasiswa" })).toMatchObject({
      location: "hybrid",
      audience: ["mahasiswa", "smp"],
    });
    expect(readFilterSelection({ location: "mars", audience: "umum,mars" })).toMatchObject({
      location: "",
      audience: [],
    });
  });

  it("carries the location and the audience through a search", () => {
    expect(CARRIED_FILTERS).toEqual(expect.arrayContaining(["location", "audience"]));
  });

  it("carries the two fee ends through a search, and no fee word", () => {
    expect(CARRIED_FILTERS).toEqual(expect.arrayContaining(["feeMin", "feeMax"]));
    expect(CARRIED_FILTERS).not.toContain("fee");
  });

  it("reads the fee range from the address, an absent end as the end of the track", () => {
    expect(readFilterSelection({}).feeRange).toEqual({ min: 0, max: 250_000 });
    expect(readFilterSelection({ feeMin: "50000", feeMax: "100000" }).feeRange).toEqual({
      min: 50_000,
      max: 100_000,
    });
    expect(readFilterSelection({ feeMax: "0" }).feeRange).toEqual({ min: 0, max: 0 });
    expect(readFilterSelection({ feeMin: "50000" }).feeRange).toEqual({
      min: 50_000,
      max: 250_000,
    });
  });

  it("writes the fee range into the address, leaving an end at the end of the track out", () => {
    const withFeeRange = (feeRange: { min: number; max: number }) =>
      selectionToParams({ ...DEFAULT_FILTER_SELECTION, feeRange });

    expect(withFeeRange({ min: 0, max: 0 })).toMatchObject({ feeMin: undefined, feeMax: "0" });
    expect(withFeeRange({ min: 0, max: 250_000 })).toMatchObject({
      feeMin: undefined,
      feeMax: undefined,
    });
    expect(withFeeRange({ min: 25_000, max: 100_000 })).toMatchObject({
      feeMin: "25000",
      feeMax: "100000",
    });
  });

  it("drops both fee ends from an address when the whole track is chosen", () => {
    const stale = { feeMin: "25000", feeMax: "100000" };

    const href = competitionsHref(stale, feeRangeToParams({ min: 0, max: 250_000 }));

    expect(href).toBe("/competitions");
  });

  it("leaves every filter out of the address when nothing is chosen", () => {
    const href = competitionsHref(
      { mode: "team", teamSize: "small" },
      selectionToParams(DEFAULT_FILTER_SELECTION),
    );

    expect(href).toBe("/competitions");
  });

  it("writes no sort for the default and takes a default sort out of an address that had one", () => {
    expect(selectionToParams(DEFAULT_FILTER_SELECTION).sort).toBeUndefined();

    const href = competitionsHref(
      { sort: "created_desc", topic: ["debate"] },
      selectionToParams({ ...DEFAULT_FILTER_SELECTION, topic: ["debate"] }),
    );

    expect(href).toBe("/competitions?topic=debate");
  });
});

describe("the rows of a page in the address", () => {
  it("reads one of the four choices and nothing else", () => {
    const readRows = (baris: string | string[] | undefined) =>
      readCompetitionSearchParams({ baris }).baris;

    expect([readRows("5"), readRows("50"), readRows(["10", "5"])]).toEqual(["5", "50", "10"]);
    expect([readRows("7"), readRows("100000"), readRows(""), readRows(undefined)]).toEqual([
      undefined,
      undefined,
      undefined,
      undefined,
    ]);
  });

  it("stays in the address when a filter changes and the page is dropped", () => {
    const params = readCompetitionSearchParams({ q: "robot", baris: "5", page: "3" });

    expect(competitionsHref(params, { status: "open", page: undefined })).toBe(
      "/competitions?q=robot&status=open&baris=5",
    );
  });
});

describe("ranges in English", () => {
  it("words a team range", () => {
    expect(describeTeamRange({ min: 1, max: 1 }, "en")).toBe("Individual");
    expect(describeTeamRange({ min: 2, max: 4 }, "en")).toBe("2 to 4");
  });

  it("says or more for a team handle at the end of the track", () => {
    expect(describeTeamSizeForSpeech(10, "en")).toBe("10 or more");
  });

  it("words a fee range", () => {
    const upperFee = formatRupiah(100_000, "IDR", "en");

    expect(describeFeeRange({ min: 0, max: 0 }, "en")).toBe("Free");
    expect(describeFeeRange({ min: 0, max: 100_000 }, "en")).toBe(`Free to ${upperFee}`);
  });

  it("says or more for a fee handle at the end of the track", () => {
    const topFee = formatRupiah(250_000, "IDR", "en");

    expect(describeFeeForSpeech(250_000, "en")).toBe(`${topFee} or more`);
  });
});

describe("the length of the search text of an address", () => {
  it("reads the first 100 characters of a longer q", () => {
    const narrowed = readCompetitionSearchParams({ q: `${"a".repeat(100)}b` });

    expect(narrowed.q).toBe("a".repeat(100));
  });

  it("keeps a q of 100 characters", () => {
    expect(readCompetitionSearchParams({ q: "a".repeat(100) }).q).toBe("a".repeat(100));
  });

  it("leaves a surrogate pair at the border out as a whole", () => {
    const narrowed = readCompetitionSearchParams({ q: `${"a".repeat(99)}\u{1F600}` });

    expect(narrowed.q).toBe("a".repeat(99));
  });

  it("keeps a surrogate pair that ends at the border", () => {
    const narrowed = readCompetitionSearchParams({ q: `${"a".repeat(98)}\u{1F600}b` });

    expect(narrowed.q).toBe(`${"a".repeat(98)}\u{1F600}`);
  });
});

describe("the search text the competition list page sends to the database", () => {
  it("carries a NUL of the address as a space", async () => {
    const page = await PublicCompetitionsPage({
      searchParams: Promise.resolve({ q: "kopi\u0000susu" }),
    });
    renderToStaticMarkup(page);

    const sent = database.sent.map(String);
    expect(sent.some((value) => value.includes("kopi"))).toBe(true);
    expect(sent.filter((value) => value.includes("\u0000"))).toEqual([]);
  });
});
