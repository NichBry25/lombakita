// @vitest-environment node

// The worker's in-memory reading through the real service, request builder and checks. The SDK is
// replaced where it is imported, so no request leaves the test, and the reading bounds of a person
// are a spy that must stay unused.

import sharp from "sharp";
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  create: vi.fn(),
  clientOptions: [] as unknown[],
  assertReadingWithinBounds: vi.fn(),
}));

vi.mock("@/config/env.server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/config/env.server")>();
  return { ...actual, serverEnv: { ...actual.serverEnv } };
});

vi.mock("@anthropic-ai/sdk", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@anthropic-ai/sdk")>();
  class FakeAnthropic extends actual.default {
    constructor(options: ConstructorParameters<typeof actual.default>[0]) {
      super(options);
      state.clientOptions.push(options);
      Object.assign(this, { messages: { create: state.create } });
    }
  }
  return { ...actual, default: FakeAnthropic };
});

vi.mock("@/server/reposts/repost-reading-bounds", () => ({
  assertReadingWithinBounds: state.assertReadingWithinBounds,
}));

import Anthropic from "@anthropic-ai/sdk";
import { serverEnv } from "@/config/env.server";
import { logger } from "@/lib/logger";
import { ReadingCapReached, readPromoPostInMemory } from "@/server/reposts/repost-reading-service";

const SENTINEL = "SENTINEL-KETERANGAN-9154";
const SERVICE_MESSAGE = "pesan-layanan-5531";
const FAKE_KEY = `sk-ant-${"y".repeat(30)}`;
const CAPTION = `Info lomba ${SENTINEL}`;
const YEAR_REFERENCE = { year: 2026, month: 12 };
const POST_ID = "17900000000000201";
const PNG_BYTES = new Uint8Array(
  await sharp({ create: { width: 1, height: 1, channels: 3, background: "#ffffff" } })
    .png()
    .toBuffer(),
);

const postInput = (
  imageBytes: Uint8Array[] = [],
  caption = CAPTION,
  reserveCall: () => Promise<boolean> = async () => true,
) => ({ postId: POST_ID, account: "infolomba", caption, imageBytes, reserveCall });

const loggerSpies = {
  info: vi.spyOn(logger, "info"),
  warn: vi.spyOn(logger, "warn"),
  error: vi.spyOn(logger, "error"),
};

const loggedText = (): string =>
  JSON.stringify([
    loggerSpies.info.mock.calls,
    loggerSpies.warn.mock.calls,
    loggerSpies.error.mock.calls,
  ]);

const setKey = (key: string | undefined) => {
  (serverEnv as { anthropicApiKey: string | undefined }).anthropicApiKey = key;
};

const NO_DATE = { day: 0, month: 0, year: 0 };

const modelAnswer = () => ({
  competition_name: "Olimpiade Sains Contoh",
  organizer_name: "Himpunan Uji",
  source_account: "@himpunanuji",
  organizer_website: "",
  cabang: [
    {
      competition_title: "Cabang Olimpiade",
      registration_link: "https://lomba.example/daftar",
      guidebook_link: "",
      contacts: [{ name: "Panitia Uji", phone: "0812-3456-7890", role: "Ketua" }],
      location_type: "online",
      city: "",
      registration_open: { day: 1, month: 12, year: 2026 },
      registration_close: { day: 20, month: 12, year: 2026 },
      registration_close_time: "",
      event_start: NO_DATE,
      event_end: NO_DATE,
      audience: ["sma_smk"],
      mode: "individual",
      team_min: null,
      team_max: null,
      fee_state: "free",
      fee_waves: [],
      fee_basis: "",
      prize_total_idr: null,
      prize_first_idr: null,
      topics: ["olympiad"],
      description: "",
    },
  ],
});

const modelReply = () => ({
  stop_reason: "end_turn",
  content: [{ type: "text", text: JSON.stringify(modelAnswer()) }],
  usage: { input_tokens: 1200, output_tokens: 300 },
});

type SentBlock = { type: string; source?: { media_type: string } };

const sentBlocksOf = (callIndex: number): SentBlock[] =>
  state.create.mock.calls[callIndex]?.[0].messages[0].content;

const workerLines = () =>
  loggerSpies.info.mock.calls.filter(([line]) => line === "instagram.worker.reading");

const refusalOf = async (reading: Promise<unknown>): Promise<unknown> => {
  try {
    await reading;
  } catch (error) {
    return error;
  }
  throw new Error("The reading was not refused");
};

beforeEach(() => {
  vi.clearAllMocks();
  state.create.mockReset();
  state.clientOptions.length = 0;
  for (const spy of Object.values(loggerSpies)) spy.mockImplementation(() => undefined);
  setKey(FAKE_KEY);
});

describe("readPromoPostInMemory", () => {
  it("builds the client of a reading with 120 seconds and no retry", async () => {
    state.create.mockResolvedValue(modelReply());

    await readPromoPostInMemory(postInput(), YEAR_REFERENCE);

    expect(state.clientOptions).toEqual([expect.objectContaining({ timeout: 120_000 })]);
    expect(state.clientOptions[0]).toMatchObject({ maxRetries: 0 });
  });

  it("reads a caption alone with no thinking setting and returns the checked proposal", async () => {
    state.create.mockResolvedValue(modelReply());

    const result = await readPromoPostInMemory(postInput(), YEAR_REFERENCE);

    expect(result.reading.proposal.title).toBe("Olimpiade Sains Contoh");
    expect(result.sentSources).toEqual(["caption"]);
    expect(result.posterSent).toBe(false);
    expect(state.create).toHaveBeenCalledTimes(1);
    expect(state.create.mock.calls[0]?.[0]).not.toHaveProperty("thinking");
    expect(sentBlocksOf(0)[0]?.type).toBe("text");
  });

  it("sends the poster first and the caption after, shrunk as a stored poster is", async () => {
    state.create.mockResolvedValue(modelReply());

    const result = await readPromoPostInMemory(postInput([PNG_BYTES]), YEAR_REFERENCE);

    const blocks = sentBlocksOf(0);
    expect(blocks[1]?.type).toBe("image");
    expect(blocks[1]?.source?.media_type).toBe("image/jpeg");
    expect(blocks[2]?.type).toBe("text");
    expect(result.posterSent).toBe(true);
  });

  it("sends the caption and every image in one request", async () => {
    state.create.mockResolvedValue(modelReply());

    const result = await readPromoPostInMemory(
      postInput([PNG_BYTES, PNG_BYTES, PNG_BYTES]),
      YEAR_REFERENCE,
    );

    expect(state.create).toHaveBeenCalledTimes(1);
    const blocks = sentBlocksOf(0);
    expect(blocks.filter((block) => block.type === "image")).toHaveLength(3);
    expect(blocks.filter((block) => block.type === "text")).toHaveLength(4);
    expect(JSON.stringify(blocks)).toContain(SENTINEL);
    expect(result.sentImageIndexes).toEqual([0, 1, 2]);
  });

  it("names the images the request sent when one cannot be decoded", async () => {
    state.create.mockResolvedValue(modelReply());
    const notAnImage = new Uint8Array([1, 2, 3]);

    const result = await readPromoPostInMemory(
      postInput([PNG_BYTES, notAnImage, PNG_BYTES]),
      YEAR_REFERENCE,
    );

    expect(result.sentImageIndexes).toEqual([0, 2]);
    expect(sentBlocksOf(0).filter((block) => block.type === "image")).toHaveLength(2);
  });

  it("reserves the call after the images and before the send", async () => {
    state.create.mockResolvedValue(modelReply());
    const callsWhenReserved: number[] = [];
    const reserveCall = vi.fn(async () => {
      callsWhenReserved.push(state.create.mock.calls.length);
      return true;
    });

    await readPromoPostInMemory(postInput([PNG_BYTES], CAPTION, reserveCall), YEAR_REFERENCE);

    expect(reserveCall).toHaveBeenCalledTimes(1);
    expect(callsWhenReserved).toEqual([0]);
    expect(state.create).toHaveBeenCalledTimes(1);
  });

  it("throws ReadingCapReached and sends nothing when the call is refused", async () => {
    const reserveCall = vi.fn(async () => false);

    const refusal = await refusalOf(
      readPromoPostInMemory(postInput([PNG_BYTES], CAPTION, reserveCall), YEAR_REFERENCE),
    );

    expect(refusal).toBeInstanceOf(ReadingCapReached);
    expect(state.create).not.toHaveBeenCalled();
  });

  it("reserves no call for a post with nothing to read", async () => {
    const reserveCall = vi.fn(async () => true);
    const notAnImage = new Uint8Array([1, 2, 3]);

    const refusal = await refusalOf(
      readPromoPostInMemory(postInput([notAnImage], "", reserveCall), YEAR_REFERENCE),
    );

    expect(refusal).toMatchObject({ code: "repost_reading_nothing_to_read" });
    expect(reserveCall).not.toHaveBeenCalled();
    expect(state.create).not.toHaveBeenCalled();
  });

  it("leaves one log line keyed by the post id with no caption, on success and on a refusal", async () => {
    state.create.mockResolvedValueOnce(modelReply());
    await readPromoPostInMemory(postInput(), YEAR_REFERENCE);

    const successLines = workerLines();
    expect(successLines).toHaveLength(1);
    expect(Object.keys(successLines[0]?.[1] as object).sort()).toEqual([
      "account",
      "costDollars",
      "durationMs",
      "inputTokens",
      "outcome",
      "outputTokens",
      "postId",
      "posterSent",
    ]);
    expect(successLines[0]?.[1]).toMatchObject({
      postId: POST_ID,
      account: "infolomba",
      outcome: "ok",
      inputTokens: 1200,
      outputTokens: 300,
    });
    expect(loggedText()).not.toContain(SENTINEL);

    loggerSpies.info.mockClear();
    const serviceError = Anthropic.APIError.generate(
      529,
      { type: "error", error: { type: "overloaded_error", message: SERVICE_MESSAGE } },
      SERVICE_MESSAGE,
      new Headers(),
    );
    state.create.mockRejectedValueOnce(serviceError);

    const refusal = await refusalOf(readPromoPostInMemory(postInput(), YEAR_REFERENCE));

    expect(refusal).toMatchObject({ code: "repost_reading_failed" });
    expect(workerLines()).toHaveLength(1);
    expect(workerLines()[0]?.[1]).toMatchObject({
      postId: POST_ID,
      outcome: "repost_reading_failed",
      serviceStatus: 529,
      serviceErrorType: "overloaded_error",
    });
    const visibleText = `${loggedText()} ${String(refusal)} ${JSON.stringify(refusal)}`;
    expect(visibleText).not.toContain(SENTINEL);
    expect(visibleText).not.toContain(SERVICE_MESSAGE);
  });

  it("never touches the reading bounds of a person", async () => {
    state.create.mockResolvedValue(modelReply());

    await readPromoPostInMemory(postInput(), YEAR_REFERENCE);

    expect(state.assertReadingWithinBounds).not.toHaveBeenCalled();
  });

  it("refuses with nothing to read before any request when the caption is empty and no poster is given", async () => {
    const refusal = await refusalOf(readPromoPostInMemory(postInput([], ""), YEAR_REFERENCE));

    expect(refusal).toMatchObject({ code: "repost_reading_nothing_to_read" });
    expect(state.create).not.toHaveBeenCalled();
  });

  it("refuses as unavailable before any request when no key is set", async () => {
    setKey(undefined);

    const refusal = await refusalOf(readPromoPostInMemory(postInput(), YEAR_REFERENCE));

    expect(refusal).toMatchObject({ code: "repost_reading_unavailable" });
    expect(state.create).not.toHaveBeenCalled();
  });
});
