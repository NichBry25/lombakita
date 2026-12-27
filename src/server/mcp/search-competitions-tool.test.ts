// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const { searchOpenCompetitions } = vi.hoisted(() => ({ searchOpenCompetitions: vi.fn() }));

vi.mock("@/server/open-api/open-competitions", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/open-api/open-competitions")>()),
  searchOpenCompetitions,
}));

vi.mock("@/config/env.server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/config/env.server")>();
  return { ...actual, serverEnv: { ...actual.serverEnv, redisUrl: undefined } };
});

import { logger } from "@/lib/logger";
import { runToolCall } from "@/server/mcp/run-tool-call";

const ALLOWED_FIELDS =
  "Only these fields are allowed: q, topics, audience, location, status, teamMin, teamMax, " +
  "feeMin, feeMax, institutionSlug, sort, page, limit.";

const search = (input: Record<string, unknown>) =>
  runToolCall("search_competitions", input, "203.0.113.20");

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(logger, "info").mockImplementation(() => {});
  vi.spyOn(logger, "warn").mockImplementation(() => {});
  searchOpenCompetitions.mockResolvedValue({
    data: [],
    meta: { total: 0, page: 1, limit: 10, totalPages: 0 },
  });
});

describe("the input of the search tool", () => {
  it.each([
    ["a fee above the track", { feeMax: 60000 }, "feeMax must match ", "60000"],
    [
      "crossed fee bounds",
      { feeMin: 50000, feeMax: 25000 },
      "feeMin must not be above feeMax.",
      "50000",
    ],
    ["a team above the track", { teamMin: 11 }, "teamMin must match ", "11"],
    ["crossed team bounds", { teamMin: 5, teamMax: 2 }, "teamMin must not be above teamMax.", "5"],
    ["a filter that is not offered", { mode: "team" }, ALLOWED_FIELDS, "mode"],
    ["an unknown topic", { topics: ["astrologi"] }, "topics must match ", "astrologi"],
    ["a line break in q", { q: "robot\nbaris" }, "q must match ", "baris"],
  ])(
    "a bound that the site would drop is refused: %s",
    async (_name, input, nextStepStart, sentValue) => {
      const result = await search(input);

      const { error } = result.structuredContent as {
        error: { code: string; nextStep: string };
      };
      expect(result.isError).toBe(true);
      expect(error.code).toBe("invalid_input");
      expect(error.nextStep.startsWith(nextStepStart), error.nextStep).toBe(true);
      // The allowed values of our own schema can hold the same digits as a sent number.
      const isShortNumber = /^\d{1,2}$/.test(sentValue);
      if (!isShortNumber) expect(JSON.stringify(result)).not.toContain(sentValue);
      expect(searchOpenCompetitions).not.toHaveBeenCalled();
    },
  );

  it("hands every filter to the public search as that search reads it", async () => {
    await search({
      q: "  robot  ",
      topics: ["essay", "debate"],
      audience: ["mahasiswa", "smp"],
      location: "online",
      status: "open",
      teamMin: 2,
      teamMax: 3,
      feeMin: 0,
      feeMax: 50000,
      institutionSlug: "ruang",
      sort: "deadline_asc",
      page: 2,
    });

    expect(searchOpenCompetitions.mock.calls).toEqual([
      [
        {
          q: "robot",
          topics: ["essay", "debate"],
          audience: "mahasiswa,smp",
          location: "online",
          status: "open",
          teamMin: "2",
          teamMax: "3",
          feeMin: "0",
          feeMax: "50000",
          institutionSlug: "ruang",
          sort: "deadline_asc",
          page: 2,
          limit: 10,
        },
      ],
    ]);
  });
});
