// @vitest-environment node

// A post the first reading would drop, through readAndRecordPromoPost against real rows. The
// outside model, the Instagram download and storage are replaced where they are imported, so no
// request leaves the test. Every case runs in a transaction that is always rolled back.

import { randomUUID } from "node:crypto";
import { TransactionRollbackError, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import sharp from "sharp";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/server/db/schema";
import type { Database } from "@/server/db/client";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";

const state = vi.hoisted(() => ({
  transaction: null as Database | null,
  storedObjects: new Map<string, { sizeBytes: number; contentType: string | null }>(),
  objectBytes: new Map<string, Uint8Array>(),
  create: vi.fn(),
  downloadImage: vi.fn(),
}));

vi.mock("@/config/env.server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/config/env.server")>();
  return { ...actual, serverEnv: { ...actual.serverEnv } };
});

// The SDK's own classes stay real, so an error built in a test is an error the service recognises.
vi.mock("@anthropic-ai/sdk", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@anthropic-ai/sdk")>();
  class FakeAnthropic extends actual.default {
    constructor(options: ConstructorParameters<typeof actual.default>[0]) {
      super(options);
      Object.assign(this, { messages: { create: state.create } });
    }
  }
  return { ...actual, default: FakeAnthropic };
});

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
  headObject: async (fileKey: string) => state.storedObjects.get(fileKey) ?? null,
  readObjectHead: async (fileKey: string) => state.objectBytes.get(fileKey) ?? new Uint8Array(0),
  deleteObject: async (fileKey: string) => {
    state.storedObjects.delete(fileKey);
  },
  putObject: async (fileKey: string, bytes: Uint8Array, contentType: string) => {
    state.storedObjects.set(fileKey, { sizeBytes: bytes.length, contentType });
    state.objectBytes.set(fileKey, bytes);
  },
}));

vi.mock("@/server/instagram-worker/instagram-graph-client", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/server/instagram-worker/instagram-graph-client")>();
  return {
    ...actual,
    downloadInstagramImage: (...args: unknown[]) => state.downloadImage(...args),
  };
});

vi.mock("@/server/db/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/db/client")>();
  return { ...actual, getDb: () => state.transaction ?? actual.getDb() };
});

import Anthropic from "@anthropic-ai/sdk";
import { serverEnv } from "@/config/env.server";
import { logger } from "@/lib/logger";
import type { InstagramMedia } from "@/server/instagram-worker/instagram-graph-client";
import { readAndRecordPromoPost } from "@/server/instagram-worker/instagram-promo-post";
import { parseRepostInput } from "@/server/reposts/repost-fields";
import { createStaffRepostDraft, publishStaffRepost } from "@/server/reposts/repost-staff-service";
import { INSTAGRAM_WORKER_USER_ID } from "@/server/instagram-worker/instagram-worker-account";

const NOW = new Date("2026-12-03T03:00:00Z");
const WIB_DATE = "2026-12-03";
const CREDENTIALS = { token: "token-uji-5521", businessAccountId: "1784" };
const SENTINEL = "SENTINEL-KETERANGAN-9154";

const disagreementNoteOf = (reason: string): string =>
  `Isian AI membaca postingan ini dua kali dan hasilnya berbeda. Bacaan pertama: ${reason}. Periksa postingannya.`;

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
      state.transaction = tx as unknown as Database;
      await test(tx as unknown as Database);
      (tx as Tx).rollback();
    });
  } catch (error) {
    if (!(error instanceof TransactionRollbackError)) throw error;
  } finally {
    state.transaction = null;
  }
};

const loggerSpies = {
  info: vi.spyOn(logger, "info"),
  warn: vi.spyOn(logger, "warn"),
  error: vi.spyOn(logger, "error"),
};

beforeEach(() => {
  vi.clearAllMocks();
  state.storedObjects.clear();
  state.objectBytes.clear();
  state.create.mockReset();
  state.downloadImage.mockReset();
  for (const spy of Object.values(loggerSpies)) spy.mockImplementation(() => undefined);
  (serverEnv as { anthropicApiKey: string | undefined }).anthropicApiKey =
    `sk-ant-${"y".repeat(30)}`;
});

// ── The model's answers ──────────────────────────────────────────────────────────────────────

const freshPart = (): string => randomUUID().slice(0, 8);

const judulOf = (suffix: string): string => `Olimpiade Sains ${suffix}`;

const closeOn = (day: number, month: number, year: number) => ({ day, month, year });

const cabangOf = (suffix: string, overrides: Record<string, unknown> = {}) => ({
  competition_title: "Cabang Olimpiade",
  registration_link: `https://lomba.example/daftar/${suffix}`,
  registration_open: closeOn(1, 12, 2026),
  registration_close: closeOn(20, 12, 2026),
  location_type: "online",
  audience: ["mahasiswa"],
  mode: "individual",
  fee_state: "free",
  fee_waves: [],
  topics: ["olympiad"],
  prizes: [{ title: "Juara 1", text: "Rp500.000" }],
  ...overrides,
});

const PAST_CLOSE = { registration_close: closeOn(1, 12, 2026) };

type AnswerParts = {
  lomba?: Record<string, unknown>;
  cabang?: Array<Record<string, unknown>>;
  readingChecks?: string[];
};

const answerOf = (suffix: string, parts: AnswerParts = {}) => ({
  competition_name: judulOf(suffix),
  organizer_name: "Himpunan Uji",
  organizer_instagram_handle: "himpunanuji",
  cabang: [cabangOf(suffix)],
  reading_checks: parts.readingChecks ?? [],
  ...(parts.cabang ? { cabang: parts.cabang } : {}),
  ...parts.lomba,
});

const replyOf = (suffix: string, parts: AnswerParts = {}) => ({
  stop_reason: "end_turn",
  content: [{ type: "text", text: JSON.stringify(answerOf(suffix, parts)) }],
  usage: { input_tokens: 1200, output_tokens: 300 },
});

// A cabang with a prize and a way to register would outweigh the line.
const noEntryPartsOf = (suffix: string, otherChecks: string[] = []): AnswerParts => ({
  cabang: [cabangOf(suffix, { prizes: [] })],
  readingChecks: ["not_lomba | | | no_entry", ...otherChecks],
});

const MARK_ON_IMAGE_1 = "watermark | | | image 1: @infolomba";
const MARK_ON_IMAGE_2 = "watermark | | | image 2: @infolomba";

const closedPartsOf = (suffix: string): AnswerParts => ({
  cabang: [cabangOf(suffix, PAST_CLOSE)],
});

const collectionPartsOf = (suffix: string): AnswerParts => ({
  cabang: ["cerpen.example.org", "pidato.example.net"].map((host, index) =>
    cabangOf(suffix, {
      competition_title: `Cabang ${index}`,
      registration_link: `https://${host}/daftar/${suffix}`,
    }),
  ),
  readingChecks: ["collection | | | Lomba Cerpen ; Lomba Pidato"],
});

// Each queued answer is given once, in order. A request beyond them gets the last one again, so a
// request too many is counted and not lost in a failure.
const stageAnswers = (...replies: unknown[]): void => {
  for (const reply of replies) state.create.mockResolvedValueOnce(reply);
  state.create.mockResolvedValue(replies.at(-1));
};

// ── Posts and images ─────────────────────────────────────────────────────────────────────────

const slideOf = async (background: string) => ({
  bytes: new Uint8Array(
    await sharp({ create: { width: 2, height: 2, channels: 3, background } })
      .png()
      .toBuffer(),
  ),
  contentType: "image/png",
});

const SLIDES = [await slideOf("#ff0000"), await slideOf("#00ff00")];

const slideLinkOf = (index: number): string =>
  `https://scontent.cdninstagram.com/slide-${index}.jpg`;

const promoPostOf = (suffix: string, slideCount = 1): InstagramMedia => ({
  id: Array.from({ length: 17 }, () => Math.floor(Math.random() * 10)).join(""),
  caption: `Info lomba ${suffix} ${SENTINEL}`,
  mediaType: slideCount === 1 ? "IMAGE" : "CAROUSEL_ALBUM",
  mediaUrl: slideLinkOf(0),
  imageUrls: Array.from({ length: slideCount }, (_, index) => slideLinkOf(index)),
  imageCount: slideCount,
  hasChildrenList: slideCount > 1,
  permalink: `https://www.instagram.com/p/PROMO${suffix}`,
  timestamp: new Date(NOW.getTime() - 24 * 60 * 60 * 1000),
});

const stageImages = (): void => {
  state.downloadImage.mockImplementation(
    async (link: string) => SLIDES.find((_, index) => slideLinkOf(index) === link) ?? null,
  );
};

const runPost = (tx: Database, post: InstagramMedia) =>
  readAndRecordPromoPost(post, "infolomba", { db: tx, now: NOW, credentials: CREDENTIALS });

// ── Reads of the database ────────────────────────────────────────────────────────────────────

const seenRowOf = async (tx: Database, postId: string) => {
  const [row] = await tx
    .select()
    .from(schema.instagramSeenPosts)
    .where(eq(schema.instagramSeenPosts.postId, postId));
  return row;
};

const workerDraftsOf = (tx: Database) =>
  tx
    .select()
    .from(schema.competitions)
    .where(eq(schema.competitions.createdByUserId, INSTAGRAM_WORKER_USER_ID));

const notesOf = (row: { workerReviewNotes: unknown } | undefined): string[] =>
  (row?.workerReviewNotes as { notes: string[] }).notes;

// Planted: the call counter has no other writer than the reservation under test.
const plantCallDay = (tx: Database, calls: number) =>
  tx.insert(schema.instagramWorkerCallDays).values({ wibDate: WIB_DATE, calls });

// ── Another listing, made through the staff services ─────────────────────────────────────────

const seedStaff = async (tx: Database): Promise<string> => {
  const suffix = freshPart();
  const [row] = await tx
    .insert(schema.users)
    .values({
      name: `Staf ${suffix}`,
      email: `staf_${suffix}@example.test`,
      username: `staf_${suffix}`,
      role: "platform_ops",
      emailVerified: NOW,
      candidateVerifiedAt: NOW,
    })
    .returning({ id: schema.users.id });
  if (!row) throw new Error("No staff row");
  return row.id;
};

const publishListing = async (tx: Database, suffix: string): Promise<string> => {
  const staffId = await seedStaff(tx);
  const input = parseRepostInput({
    title: judulOf(suffix),
    organizerDisplayName: "Himpunan Uji",
    sourcePlatform: "instagram",
    sourceAccount: "@penerbitlain",
    originalPostUrl: `https://instagram.com/p/LIST${freshPart()}`,
    categories: [
      {
        title: "Cabang Poster",
        registrationEnd: { date: "2026-12-20", time: null },
        audience: ["umum"],
        mode: "individual",
        feeState: "free",
        topics: ["design"],
        registrationUrl: `https://lomba.example/poster/${suffix}`,
        location: "online",
      },
    ],
  });
  const draft = await createStaffRepostDraft(staffId, input, tx, NOW);
  await publishStaffRepost(staffId, draft.id, tx, NOW);
  return draft.id;
};

describe.skipIf(skipWithoutDatabase)("a post the first reading would drop", () => {
  it("drops a post when both readings say it is no lomba", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageImages();
      const noEntry = replyOf(suffix, noEntryPartsOf(suffix));
      stageAnswers(noEntry, noEntry);
      const post = promoPostOf(suffix);

      const result = await runPost(tx, post);

      expect(result).toEqual({ kind: "recorded", outcome: "not_lomba", draftId: null });
      expect(state.create).toHaveBeenCalledTimes(2);
      expect(await seenRowOf(tx, post.id)).toMatchObject({
        outcome: "not_lomba",
        modelCalls: 2,
        attempts: 0,
      });
      expect(await workerDraftsOf(tx)).toHaveLength(0);
    });
  });

  it("drops a post when the readings give two different reasons to drop it", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageImages();
      const closed = replyOf(suffix, closedPartsOf(suffix));
      stageAnswers(closed, replyOf(suffix, noEntryPartsOf(suffix)));
      const post = promoPostOf(suffix);

      const result = await runPost(tx, post);

      expect(result).toEqual({ kind: "recorded", outcome: "closed", draftId: null });
      expect(state.create).toHaveBeenCalledTimes(2);
      expect(await seenRowOf(tx, post.id)).toMatchObject({
        outcome: "closed",
        modelCalls: 2,
        attempts: 0,
      });
      expect(await workerDraftsOf(tx)).toHaveLength(0);
      expect(loggerSpies.info).toHaveBeenCalledWith("instagram.worker.drop_read_again", {
        postId: post.id,
        first: "closed",
        second: "no_entry",
      });
    });
  });

  it.each([
    [
      "every_image_marked",
      "semua gambar bertanda akun info lomba",
      (): AnswerParts => ({ readingChecks: [MARK_ON_IMAGE_1] }),
    ],
    ["not_lomba", "bukan lomba", noEntryPartsOf],
    ["several_lomba", "beberapa lomba berbeda", collectionPartsOf],
    ["closed", "pendaftaran sudah tutup", closedPartsOf],
    ["no_title", "tidak ada judul", (): AnswerParts => ({ lomba: { competition_name: "" } })],
  ])(
    "makes the draft of the second reading when the first drops the post for %s",
    async (_, reason, firstPartsOf) => {
      const suffix = freshPart();
      const secondSuffix = freshPart();
      await inRollback(async (tx) => {
        stageImages();
        stageAnswers(replyOf(suffix, firstPartsOf(suffix)), replyOf(secondSuffix));
        const post = promoPostOf(suffix);

        const result = await runPost(tx, post);

        expect(result).toMatchObject({ kind: "recorded", outcome: "draft_created" });
        expect(state.create).toHaveBeenCalledTimes(2);
        expect(await seenRowOf(tx, post.id)).toMatchObject({
          outcome: "draft_created",
          modelCalls: 2,
          attempts: 0,
        });
        const drafts = await workerDraftsOf(tx);
        expect(drafts.map((draft) => draft.title)).toEqual([judulOf(secondSuffix)]);
        expect(notesOf(drafts[0])[0]).toBe(disagreementNoteOf(reason));
      });
    },
  );

  it("the draft of a disagreement leaves out the picture only the second reading marks, and keeps the one only the first marked", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageImages();
      const first = noEntryPartsOf(suffix, [MARK_ON_IMAGE_1]);
      stageAnswers(replyOf(suffix, first), replyOf(suffix, { readingChecks: [MARK_ON_IMAGE_2] }));
      const post = promoPostOf(suffix, 2);

      const result = await runPost(tx, post);

      expect(result).toMatchObject({ kind: "recorded", outcome: "draft_created" });
      expect(state.create).toHaveBeenCalledTimes(2);
      expect(await seenRowOf(tx, post.id)).toMatchObject({ modelCalls: 2, attempts: 0 });
      const [draft] = await workerDraftsOf(tx);
      const images = await tx
        .select()
        .from(schema.competitionImages)
        .where(eq(schema.competitionImages.competitionId, draft!.id));
      const storedSlides = images.map((image) => state.objectBytes.get(image.r2Key));
      expect(storedSlides).toEqual([SLIDES[0]!.bytes]);
    });
  });

  it("sends no third request when the second reading states a price without an amount", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageImages();
      const unpriced = { cabang: [cabangOf(suffix, { fee_state: "stated", fee_waves: [] })] };
      stageAnswers(replyOf(suffix, noEntryPartsOf(suffix)), replyOf(suffix, unpriced));
      const post = promoPostOf(suffix);

      const result = await runPost(tx, post);

      expect(result).toMatchObject({
        kind: "recorded",
        outcome: "below_bar_draft",
        draftId: expect.any(String),
      });
      expect(state.create).toHaveBeenCalledTimes(2);
      expect(await seenRowOf(tx, post.id)).toMatchObject({ modelCalls: 2, attempts: 0 });
      expect(await workerDraftsOf(tx)).toHaveLength(1);
    });
  });

  it("ends as a duplicate when the second reading matches a listing", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      const listingId = await publishListing(tx, suffix);
      stageImages();
      stageAnswers(replyOf(suffix, noEntryPartsOf(suffix)), replyOf(suffix));
      const post = promoPostOf(suffix);

      const result = await runPost(tx, post);

      expect(result).toEqual({ kind: "recorded", outcome: "duplicate", draftId: null });
      expect(state.create).toHaveBeenCalledTimes(2);
      expect(await seenRowOf(tx, post.id)).toMatchObject({
        outcome: "duplicate",
        duplicateOfId: listingId,
        modelCalls: 2,
        attempts: 0,
      });
      expect(await workerDraftsOf(tx)).toHaveLength(0);
    });
  });

  it("leaves the post for a later run when the second reading cannot be settled", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageImages();
      const unreadable = {
        cabang: [cabangOf(suffix, { prizes: [] })],
        readingChecks: ["not_lomba | | | entah"],
      };
      stageAnswers(replyOf(suffix, noEntryPartsOf(suffix)), replyOf(suffix, unreadable));
      const post = promoPostOf(suffix);

      const result = await runPost(tx, post);

      expect(result).toEqual({ kind: "recorded", outcome: "reading_failed", draftId: null });
      expect(state.create).toHaveBeenCalledTimes(2);
      expect(await seenRowOf(tx, post.id)).toMatchObject({
        outcome: "reading_failed",
        modelCalls: 2,
        attempts: 1,
      });
      expect(await workerDraftsOf(tx)).toHaveLength(0);
    });
  });

  it("leaves the post for a later run when the second reading sees a mark it cannot place", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageImages();
      const unplaced = { readingChecks: ["watermark | | | image: @infolomba"] };
      stageAnswers(replyOf(suffix, noEntryPartsOf(suffix)), replyOf(suffix, unplaced));
      const post = promoPostOf(suffix);

      const result = await runPost(tx, post);

      expect(result).toEqual({ kind: "recorded", outcome: "reading_failed", draftId: null });
      expect(state.create).toHaveBeenCalledTimes(2);
      expect(await seenRowOf(tx, post.id)).toMatchObject({
        outcome: "reading_failed",
        modelCalls: 2,
        attempts: 1,
      });
      expect(await workerDraftsOf(tx)).toHaveLength(0);
    });
  });

  it("leaves the post for a later run when the second request fails", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageImages();
      state.create
        .mockResolvedValueOnce(replyOf(suffix, noEntryPartsOf(suffix)))
        .mockRejectedValueOnce(new Anthropic.APIConnectionTimeoutError());
      const post = promoPostOf(suffix);

      const result = await runPost(tx, post);

      expect(result).toEqual({ kind: "recorded", outcome: "reading_failed", draftId: null });
      expect(state.create).toHaveBeenCalledTimes(2);
      expect(await seenRowOf(tx, post.id)).toMatchObject({
        outcome: "reading_failed",
        modelCalls: 2,
        attempts: 1,
      });
      expect(await workerDraftsOf(tx)).toHaveLength(0);
    });
  });

  it("gives the claim back when the day's limit is reached between the two readings", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      await plantCallDay(tx, 99);
      stageImages();
      stageAnswers(replyOf(suffix, noEntryPartsOf(suffix)));
      const post = promoPostOf(suffix);

      const result = await runPost(tx, post);

      expect(result).toEqual({ kind: "cap_reached" });
      expect(state.create).toHaveBeenCalledTimes(1);
      expect(await seenRowOf(tx, post.id)).toBeUndefined();
    });
    // A post that failed before keeps its row, which counts the request this run sent.
    await inRollback(async (tx) => {
      await plantCallDay(tx, 99);
      stageImages();
      state.downloadImage.mockResolvedValueOnce(null);
      const post = promoPostOf(suffix);
      await runPost(tx, post);
      state.create.mockClear();

      const result = await runPost(tx, post);

      expect(result).toEqual({ kind: "cap_reached" });
      expect(state.create).toHaveBeenCalledTimes(1);
      expect(await seenRowOf(tx, post.id)).toMatchObject({
        outcome: "reading_failed",
        modelCalls: 1,
        attempts: 1,
      });
    });
  });

  it("stops the run when the key is refused on the second request", async () => {
    const suffix = freshPart();
    const refusal = Anthropic.APIError.generate(
      401,
      { type: "error", error: { type: "authentication_error", message: "x" } },
      "x",
      new Headers(),
    );
    await inRollback(async (tx) => {
      stageImages();
      const noEntry = replyOf(suffix, noEntryPartsOf(suffix));
      state.create.mockResolvedValueOnce(noEntry).mockRejectedValueOnce(refusal);
      const post = promoPostOf(suffix);

      const result = await runPost(tx, post);

      expect(result).toEqual({ kind: "run_stopped", reason: "key_refused" });
      expect(state.create).toHaveBeenCalledTimes(2);
      expect(await seenRowOf(tx, post.id)).toMatchObject({
        outcome: "reading_failed",
        modelCalls: 1,
        attempts: 0,
      });
    });
  });

  it("sends one request for a post that makes a draft, and one for a duplicate", async () => {
    const suffix = freshPart();
    const listedSuffix = freshPart();
    await inRollback(async (tx) => {
      await publishListing(tx, listedSuffix);
      stageImages();
      stageAnswers(replyOf(suffix), replyOf(listedSuffix));
      const drafted = promoPostOf(suffix);
      const duplicated = promoPostOf(listedSuffix);

      const draftResult = await runPost(tx, drafted);

      expect(draftResult).toMatchObject({ outcome: "draft_created" });
      expect(state.create).toHaveBeenCalledTimes(1);
      expect(await seenRowOf(tx, drafted.id)).toMatchObject({ modelCalls: 1, attempts: 0 });

      const duplicateResult = await runPost(tx, duplicated);

      expect(duplicateResult).toMatchObject({ outcome: "duplicate" });
      expect(state.create).toHaveBeenCalledTimes(2);
      expect(await seenRowOf(tx, duplicated.id)).toMatchObject({ modelCalls: 1, attempts: 0 });
    });
  });
});
