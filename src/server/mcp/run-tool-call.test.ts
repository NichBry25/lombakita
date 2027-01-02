// @vitest-environment node
//
// The Redis client is a stand-in that keeps real counts and real texts.

import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  redisState,
  searchOpenCompetitions,
  readOpenCompetition,
  toSearchItemAnswer,
  reportUnexpectedErrorWithoutText,
  runDraftTool,
  recordConnectedAppCall,
} = vi.hoisted(() => ({
  redisState: {
    counts: new Map<string, number>(),
    texts: new Map<string, string>(),
    isDown: false,
  },
  searchOpenCompetitions: vi.fn(),
  readOpenCompetition: vi.fn(),
  toSearchItemAnswer: vi.fn(),
  reportUnexpectedErrorWithoutText: vi.fn(),
  runDraftTool: vi.fn(),
  recordConnectedAppCall: vi.fn(),
}));

vi.mock("@/server/connected-apps/connected-app-call-record", () => ({ recordConnectedAppCall }));

// Tools that stand in for one that writes a draft, one that writes a save, and one that only reads
// and yet asks for the draft permission.
vi.mock("@/server/mcp/mcp-tools", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/mcp/mcp-tools")>();
  const { z } = await import("zod");
  const draftTool = {
    ...actual.MCP_TOOLS[0]!,
    name: "write_a_draft",
    requiredScope: "competitions_draft" as const,
    annotations: { readOnlyHint: false },
    isAnswerCopied: false,
    inputSchema: z.strictObject({}),
    outputSchema: z.strictObject({ saved: z.boolean() }),
    run: runDraftTool,
  };
  const saveTool = {
    ...draftTool,
    name: "write_a_save",
    requiredScope: "candidate_saves" as const,
  };
  const draftReader = { ...draftTool, name: "read_a_draft", annotations: { readOnlyHint: true } };
  const standIns = [draftTool, saveTool, draftReader];
  return {
    ...actual,
    MCP_TOOLS: [...actual.MCP_TOOLS, ...standIns],
    MCP_TOOL_NAMES: [...actual.MCP_TOOL_NAMES, ...standIns.map((tool) => tool.name)],
  };
});

vi.mock("@/server/redis/client", () => ({
  getRedisClient: () => ({
    status: "ready",
    incr: async (key: string) => {
      if (redisState.isDown) throw new Error("Redis does not answer");
      const count = (redisState.counts.get(key) ?? 0) + 1;
      redisState.counts.set(key, count);
      return count;
    },
    expire: async () => 1,
    ttl: async () => 60,
    get: async (key: string) => redisState.texts.get(key) ?? null,
    set: async (key: string, value: string) => {
      redisState.texts.set(key, value);
      return "OK";
    },
  }),
}));

vi.mock("@/config/env.server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/config/env.server")>();
  return { ...actual, serverEnv: { ...actual.serverEnv, redisUrl: "redis://stand-in" } };
});

vi.mock("@/server/open-api/open-competitions", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/open-api/open-competitions")>()),
  searchOpenCompetitions,
  readOpenCompetition,
}));

vi.mock("@/server/mcp/competition-answers", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/mcp/competition-answers")>();
  toSearchItemAnswer.mockImplementation(actual.toSearchItemAnswer);
  return { ...actual, toSearchItemAnswer };
});

vi.mock("@/server/observability/report-unexpected-error", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/observability/report-unexpected-error")>()),
  reportUnexpectedErrorWithoutText,
}));

import { serverEnv } from "@/config/env.server";
import { logger } from "@/lib/logger";
import { runToolCall } from "@/server/mcp/run-tool-call";
import { changedSinceReadError } from "@/server/mcp/tool-error";
import { searchCompetitionsTool } from "@/server/mcp/search-competitions-tool";
import type { OpenRepostCompetition, OpenSearchItem } from "@/server/open-api/open-competitions";

const ADDRESS = "203.0.113.30";

const item = (title: string): OpenSearchItem => ({
  url: "https://lombakita.example/competitions/ruang/lomba",
  institutionSlug: "ruang",
  slug: "lomba",
  channel: "hosted",
  title,
  organizerName: "Panitia",
  location: "online",
  registrationStartAt: new Date("2027-01-01T00:00:00.000Z"),
  registrationEndAt: new Date("2027-02-01T00:00:00.000Z"),
  eventStartAt: null,
  eventEndAt: null,
  phase: "registration_open",
  cancelledAt: null,
  cabangCount: 1,
  mode: "individual",
  primaryTopic: "essay",
  price: { state: "free", lowestAmount: 0, currency: "IDR", samePriceInEveryCabang: true },
  description: "Deskripsi",
  descriptionNeedsSignIn: false,
});

// Each search answers with the text it was asked for, so two inputs never answer alike.
const answerWithTitleOfQuery = async ({ q }: { q?: string }) => ({
  data: [item(q ?? "semua")],
  meta: { total: 1, page: 1, limit: 10, totalPages: 1 },
});

const search = (input: Record<string, unknown>) =>
  runToolCall("search_competitions", input, ADDRESS);

const textOf = (result: Awaited<ReturnType<typeof runToolCall>>): string =>
  (result.content[0] as { text: string }).text;

const errorCodeOf = (result: Awaited<ReturnType<typeof runToolCall>>): string | undefined =>
  (JSON.parse(textOf(result)) as { error?: { code: string } }).error?.code;

const readOne = () =>
  runToolCall("read_competition", { institutionSlug: "ruang", slug: "lomba" }, ADDRESS);

const repost: OpenRepostCompetition = {
  url: "https://lombakita.example/competitions/ruang/lomba",
  institutionSlug: "ruang",
  slug: "lomba",
  channel: "repost",
  title: "Lomba",
  organizerName: "Panitia",
  location: "online",
  city: null,
  registrationStartAt: null,
  registrationEndAt: new Date("2027-02-01T00:00:00.000Z"),
  eventStartAt: null,
  eventEndAt: null,
  phase: "registration_open",
  cancelledAt: null,
  price: { state: "free", lowestAmount: 0, currency: "IDR", samePriceInEveryCabang: true },
  description: null,
  descriptionNeedsSignIn: true,
  cabang: [],
  stages: [],
};

const setDisabledTools = (value: string | undefined): void => {
  (serverEnv as { mcpDisabledTools?: string }).mcpDisabledTools = value;
};

beforeEach(() => {
  vi.clearAllMocks();
  redisState.counts.clear();
  redisState.texts.clear();
  redisState.isDown = false;
  recordConnectedAppCall.mockResolvedValue(true);
  runDraftTool.mockResolvedValue({ answer: { saved: true } });
  setDisabledTools(undefined);
  vi.spyOn(logger, "info").mockImplementation(() => {});
  vi.spyOn(logger, "warn").mockImplementation(() => {});
  searchOpenCompetitions.mockImplementation(answerWithTitleOfQuery);
});

const expectHiddenFailure = (
  result: Awaited<ReturnType<typeof runToolCall>>,
  plantedWord: string,
): void => {
  expect(JSON.stringify(result)).not.toContain(plantedWord);
  expect(result.isError).toBe(true);
  expect(errorCodeOf(result)).toBe("temporarily_unavailable");
};

describe("one tool call", () => {
  it("a thrown error never reaches the caller", async () => {
    const error = new Error("relation KATARAHASIA does not exist");
    searchOpenCompetitions.mockRejectedValue(error);

    const result = await search({});

    expectHiddenFailure(result, "KATARAHASIA");
    expect(reportUnexpectedErrorWithoutText.mock.calls).toEqual([
      ["mcp.tool", error, "A tool call failed: search_competitions: Error"],
    ]);
  });

  it("an answer with an extra field is not sent", async () => {
    const { toSearchItemAnswer: buildItem } = await vi.importActual<
      typeof import("@/server/mcp/competition-answers")
    >("@/server/mcp/competition-answers");
    toSearchItemAnswer.mockImplementationOnce((found: OpenSearchItem) => ({
      ...buildItem(found),
      contactPhone: "KATARAHASIA",
    }));

    const result = await search({});

    expectHiddenFailure(result, "KATARAHASIA");
    expect(reportUnexpectedErrorWithoutText).toHaveBeenCalledWith(
      "mcp.tool",
      expect.any(Error),
      "A tool call failed: search_competitions: ZodError unrecognized_keys at results.0",
    );
    expect(redisState.texts.size).toBe(0);
  });

  it("names the field of a failed output check and not its value", async () => {
    const { toSearchItemAnswer: buildItem } = await vi.importActual<
      typeof import("@/server/mcp/competition-answers")
    >("@/server/mcp/competition-answers");
    const value = "Zaki 081234567804";
    // The value of an unknown key stands in the message of the check, a wrong value does not.
    toSearchItemAnswer.mockImplementationOnce((found: OpenSearchItem) => ({
      ...buildItem(found),
      phase: value,
      [value]: true,
    }));

    const result = await search({});

    expectHiddenFailure(result, "Zaki");
    expect(reportUnexpectedErrorWithoutText).toHaveBeenCalledWith(
      "mcp.tool",
      expect.any(Error),
      "A tool call failed: search_competitions: ZodError " +
        "invalid_value at results.0.phase, unrecognized_keys at results.0",
    );
  });

  it("names at most five fields of a failed output check", async () => {
    const { toSearchItemAnswer: buildItem } = await vi.importActual<
      typeof import("@/server/mcp/competition-answers")
    >("@/server/mcp/competition-answers");
    toSearchItemAnswer.mockImplementationOnce((found: OpenSearchItem) => ({
      ...buildItem(found),
      url: null,
      institutionSlug: null,
      slug: null,
      title: null,
      organizerName: null,
      cabangCount: null,
      descriptionNeedsSignIn: null,
    }));

    await search({});

    expect(reportUnexpectedErrorWithoutText).toHaveBeenCalledWith(
      "mcp.tool",
      expect.any(Error),
      "A tool call failed: search_competitions: ZodError " +
        "invalid_type at results.0.url, invalid_type at results.0.institutionSlug, " +
        "invalid_type at results.0.slug, invalid_type at results.0.title, " +
        "invalid_type at results.0.organizerName",
    );
  });

  it("calls an issue without a path the answer", async () => {
    vi.spyOn(searchCompetitionsTool, "run").mockResolvedValueOnce({ answer: null });

    await search({});

    expect(reportUnexpectedErrorWithoutText).toHaveBeenCalledWith(
      "mcp.tool",
      expect.any(Error),
      "A tool call failed: search_competitions: ZodError invalid_type at the answer",
    );
  });

  it("a switched-off tool answers tool_disabled and reads nothing, with a copy waiting too", async () => {
    await search({ q: "robot" });
    setDisabledTools("search_competitions");

    const withCopy = await search({ q: "robot" });
    const withoutCopy = await search({ q: "debat" });

    expect(errorCodeOf(withCopy)).toBe("tool_disabled");
    expect(errorCodeOf(withoutCopy)).toBe("tool_disabled");
    expect(searchOpenCompetitions).toHaveBeenCalledTimes(1);
  });

  it("a second equal call is answered from the copy, and different inputs never share one", async () => {
    const first = await search({ q: "robot", location: "online" });
    const second = await search({ location: "online", q: "robot" });
    const other = await search({ q: "debat", location: "online" });

    expect(second).toEqual(first);
    expect(JSON.stringify(other)).not.toContain("robot");
    expect(searchOpenCompetitions).toHaveBeenCalledTimes(2);
    expect(JSON.parse(textOf(first))).toEqual(first.structuredContent);

    for (const wrongCopy of ['{"results":"salah"}', "bukan json"]) {
      for (const key of redisState.texts.keys()) redisState.texts.set(key, wrongCopy);
      searchOpenCompetitions.mockClear();

      const answer = await search({ q: "robot", location: "online" });

      expect(answer).toEqual(first);
      expect(searchOpenCompetitions).toHaveBeenCalledTimes(1);
    }
  });

  it("the log line never holds the search text or the address", async () => {
    await search({ q: "KATARAHASIA" });
    await search({ q: "KATARAHASIA" });
    await search({ q: "KATARAHASIA", mode: "team" });
    await runToolCall("KATARAHASIA", {}, ADDRESS);

    const logged = JSON.stringify([
      vi.mocked(logger.info).mock.calls,
      vi.mocked(logger.warn).mock.calls,
    ]);
    expect(logged).not.toContain("KATARAHASIA");
    expect(logged).not.toContain(ADDRESS);
    const lines = vi.mocked(logger.info).mock.calls.map(([event, meta]) => {
      const { durationMs, ...rest } = meta as { durationMs: number };
      expect(durationMs).toBeGreaterThanOrEqual(0);
      return [event, rest];
    });
    const line = (tool: string, outcome: string, fromCopy: boolean) => [
      "mcp.tool_call",
      { tool, outcome, fromCopy, callerGroup: "other" },
    ];
    expect(lines).toEqual([
      line("search_competitions", "ok", false),
      line("search_competitions", "ok", true),
      line("search_competitions", "invalid_input", false),
      line("unknown", "unknown_tool", false),
    ]);
  });

  it.each([
    [
      "rate_limited",
      () => {
        redisState.counts.set(`rl:public-competition-read:${ADDRESS}`, 60);
        return search({});
      },
    ],
    ["unknown_tool", () => runToolCall("delete_competition", {}, ADDRESS)],
    [
      "tool_disabled",
      () => {
        setDisabledTools("search_competitions");
        return search({});
      },
    ],
    ["invalid_input", () => search({ mode: "team" })],
    [
      "competition_not_found",
      () => {
        readOpenCompetition.mockResolvedValue(null);
        return readOne();
      },
    ],
    [
      "temporarily_unavailable",
      () => {
        searchOpenCompetitions.mockRejectedValue(new Error("gagal"));
        return search({});
      },
    ],
  ])("an error has no structured content: %s", async (code, callInError) => {
    const result = await callInError();

    expect(result).not.toHaveProperty("structuredContent");
    expect(result.isError).toBe(true);
    expect(errorCodeOf(result)).toBe(code);
  });

  it("a read is never answered from a copy", async () => {
    readOpenCompetition.mockResolvedValue(repost);

    const first = await readOne();
    const second = await readOne();

    expect(readOpenCompetition).toHaveBeenCalledTimes(2);
    expect(first.isError).toBe(false);
    expect(second).toEqual(first);
    expect(redisState.texts.size).toBe(0);
  });

  it("a competition that is not public answers competition_not_found", async () => {
    readOpenCompetition.mockResolvedValue(null);

    const result = await readOne();

    expect(errorCodeOf(result)).toBe("competition_not_found");
    expect(readOpenCompetition.mock.calls).toEqual([["ruang", "lomba"]]);
  });
});

const person = { grantId: "grant-id", userId: "user-id" };
const writeDraft = () => runToolCall("write_a_draft", {}, ADDRESS, person);

describe("a call of a tool that writes", () => {
  it("writes no row for a run that wrote its own", async () => {
    runDraftTool.mockResolvedValue({ answer: { saved: true }, isRecorded: true });

    const result = await writeDraft();

    expect(result.structuredContent).toEqual({ saved: true });
    expect(recordConnectedAppCall).not.toHaveBeenCalled();
  });

  it("writes one row for a refused run", async () => {
    runDraftTool.mockResolvedValue({ error: changedSinceReadError() });

    const result = await writeDraft();

    expect(errorCodeOf(result)).toBe("changed_since_read");
    expect(recordConnectedAppCall.mock.calls).toEqual([
      [{ grantId: "grant-id", tool: "write_a_draft", outcome: "refused" }],
    ]);
  });

  it("does not parse a recorded answer again", async () => {
    const answer = { savedAt: new Date("2027-01-01T00:00:00.000Z") };
    runDraftTool.mockResolvedValue({ answer, isRecorded: true });

    const result = await writeDraft();

    expect(result.isError).toBe(false);
    expect(result.structuredContent).toEqual({ savedAt: "2027-01-01T00:00:00.000Z" });
  });

  it("refuses the 21st call of a writing tool in a minute and still answers a reading one", async () => {
    for (let call = 0; call < 20; call += 1) expect((await writeDraft()).isError).toBe(false);

    const refusedCall = await writeDraft();
    const read = await runToolCall("search_competitions", {}, ADDRESS, person);

    expect(errorCodeOf(refusedCall)).toBe("rate_limited");
    expect(runDraftTool).toHaveBeenCalledTimes(20);
    expect(read.isError).toBe(false);
    expect(redisState.counts.get("rl:connected-app-write:user-id")).toBe(21);
  });

  it("counts a tool that writes, whatever permission it asks for", async () => {
    await runToolCall("write_a_save", {}, ADDRESS, person);

    expect(redisState.counts.get("rl:connected-app-write:user-id")).toBe(1);
  });

  it("does not count a tool that only reads, whatever permission it asks for", async () => {
    const result = await runToolCall("read_a_draft", {}, ADDRESS, person);

    expect(result.isError).toBe(false);
    expect(redisState.counts.has("rl:connected-app-write:user-id")).toBe(false);
  });

  it("lets a writing call through when Redis does not answer", async () => {
    redisState.isDown = true;

    const result = await writeDraft();

    expect(result.isError).toBe(false);
    expect(runDraftTool).toHaveBeenCalledTimes(1);
  });
});

const PICTURE_DATA = "R0FNQkFSUkFIQVNJQQ==";
const PICTURE = { data: PICTURE_DATA, mimeType: "image/jpeg" } as const;

const readADraft = () => runToolCall("read_a_draft", {}, ADDRESS, person);

describe("a call of a tool that answers with a picture", () => {
  it("puts the picture of a tool behind its text", async () => {
    runDraftTool.mockResolvedValue({ answer: { saved: true }, image: PICTURE });

    const result = await readADraft();

    expect(result.content).toEqual([
      { type: "text", text: JSON.stringify({ saved: true }) },
      { type: "image", data: PICTURE_DATA, mimeType: "image/jpeg" },
    ]);
    expect(textOf(result)).not.toContain(PICTURE_DATA);
    expect(result.structuredContent).toEqual({ saved: true });
    expect(JSON.stringify(result.structuredContent)).not.toContain(PICTURE_DATA);
  });

  it("logs and records a call with a picture without the picture", async () => {
    runDraftTool.mockResolvedValueOnce({ answer: { saved: true }, image: PICTURE });
    // A failed check of the answer is what writes an error report for a run that has a picture.
    runDraftTool.mockResolvedValueOnce({ answer: { saved: "no" }, image: PICTURE });

    await readADraft();
    const failed = await readADraft();

    expect(errorCodeOf(failed)).toBe("temporarily_unavailable");
    expect(JSON.stringify(failed)).not.toContain(PICTURE_DATA);
    expect(reportUnexpectedErrorWithoutText).toHaveBeenCalledTimes(1);
    expect(recordConnectedAppCall).toHaveBeenCalledTimes(2);
    const written = JSON.stringify([
      vi.mocked(logger.info).mock.calls,
      vi.mocked(logger.warn).mock.calls,
      reportUnexpectedErrorWithoutText.mock.calls,
      recordConnectedAppCall.mock.calls,
    ]);
    expect(written).not.toContain(PICTURE_DATA);
    expect(redisState.texts.size).toBe(0);
  });

  it("a tool without a picture answers as before", async () => {
    const result = await readADraft();

    expect(result.content).toEqual([{ type: "text", text: JSON.stringify({ saved: true }) }]);
  });
});
