// @vitest-environment node

// One promo post through readAndRecordPromoPost against real rows. The outside model, the two
// Instagram functions and storage are replaced where they are imported, so no request leaves the
// test. Listings and drafts of other people are made through the staff services. A row is planted
// directly only where no production path reaches it, and each such place says so. Every case runs
// in a transaction that is always rolled back.

import { randomUUID } from "node:crypto";
import { DrizzleQueryError, TransactionRollbackError, eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import QRCode from "qrcode";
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
  fetchRecentMedia: vi.fn(),
  downloadImage: vi.fn(),
  deleteObject: vi.fn(),
  refusesStoredObjects: false,
  failsPut: false,
  failsQrReader: false,
  // Thrown in place of a reservation made after the first request was sent.
  secondReservationError: null as Error | null,
  // How far one read of a code moves the clock on.
  msPerQrImage: 0,
  clockOffsetMs: 0,
  refusesDraftWrite: false,
}));

// The real service writes every draft unless a case asks the database to refuse the write.
vi.mock("@/server/reposts/repost-staff-service", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/reposts/repost-staff-service")>();
  const { sql } = await import("drizzle-orm");
  const createStaffRepostDraft: typeof actual.createStaffRepostDraft = async (...args) => {
    const [, input, database, , workerColumns] = args;
    if (state.refusesDraftWrite && database) {
      // No draft is a uuid, so the database refuses a statement that holds the post address.
      const draft = JSON.stringify([input, workerColumns]);
      await database.transaction((write) => write.execute(sql`select ${draft}::uuid`));
    }
    return actual.createStaffRepostDraft(...args);
  };
  return { ...actual, createStaffRepostDraft };
});

// The real reader reads every code unless a case asks it to fail.
vi.mock("zxing-wasm/reader", async (importOriginal) => {
  const actual = await importOriginal<typeof import("zxing-wasm/reader")>();
  const readBarcodes: typeof actual.readBarcodes = async (...args) => {
    state.clockOffsetMs += state.msPerQrImage;
    if (state.failsQrReader) throw new Error("qr_down");
    return actual.readBarcodes(...args);
  };
  return { ...actual, readBarcodes };
});

vi.mock("@/config/env.server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/config/env.server")>();
  return { ...actual, serverEnv: { ...actual.serverEnv } };
});

// The real counter reserves every request unless a case asks a later one to fail.
vi.mock("@/server/instagram-worker/instagram-worker-call-cap", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/server/instagram-worker/instagram-worker-call-cap")>();
  const reserveWorkerModelCall: typeof actual.reserveWorkerModelCall = async (...args) => {
    const isSecond = state.create.mock.calls.length > 0;
    if (isSecond && state.secondReservationError) throw state.secondReservationError;
    return actual.reserveWorkerModelCall(...args);
  };
  return { ...actual, reserveWorkerModelCall };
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
  headObject: async (fileKey: string) =>
    state.refusesStoredObjects ? null : (state.storedObjects.get(fileKey) ?? null),
  readObjectHead: async (fileKey: string) => state.objectBytes.get(fileKey) ?? new Uint8Array(0),
  deleteObject: (fileKey: string) => state.deleteObject(fileKey),
  putObject: async (fileKey: string, bytes: Uint8Array, contentType: string) => {
    if (state.failsPut) throw new Error("r2_down");
    state.storedObjects.set(fileKey, { sizeBytes: bytes.length, contentType });
    state.objectBytes.set(fileKey, bytes);
  },
}));

// The real error class stays, so a refusal built in a test is one the worker recognises.
vi.mock("@/server/instagram-worker/instagram-graph-client", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/server/instagram-worker/instagram-graph-client")>();
  return {
    ...actual,
    fetchRecentInstagramMedia: (...args: unknown[]) => state.fetchRecentMedia(...args),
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
import { competitionImageKeyPrefix } from "@/server/competitions/competition-image-service";
import type { InstagramMedia } from "@/server/instagram-worker/instagram-graph-client";
import { toMatchKey } from "@/server/instagram-worker/instagram-match-key";
import {
  readAndRecordPromoPost,
  type PromoPostContext,
} from "@/server/instagram-worker/instagram-promo-post";
import type { PromoInstagramAccount } from "@/server/instagram-worker/instagram-promo-accounts";
import {
  claimInstagramPost,
  instagramPostDatabaseError,
  readSourcePostLinkOfDraft,
} from "@/server/instagram-worker/instagram-seen-post-store";
import { INSTAGRAM_WORKER_USER_ID } from "@/server/instagram-worker/instagram-worker-account";
import { fileRepostClaim } from "@/server/reposts/repost-claim-service";
import { parseRepostInput } from "@/server/reposts/repost-fields";
import { repostLinkKey } from "@/server/reposts/repost-link-key";
import {
  createManualRepostDraft,
  publishManualRepost,
} from "@/server/reposts/repost-manual-service";
import { REPOST_AUDIT_EVENTS } from "@/server/reposts/repost-staff-mutation";
import {
  createStaffRepostDraft,
  deleteStaffRepostDraft,
  publishStaffRepost,
  takedownRepostAsStaff,
  updateRepost,
} from "@/server/reposts/repost-staff-service";
import { loadRepostStages } from "@/server/reposts/repost-stages";
import { loadHouseWorkspaceId } from "@/server/reposts/repost-store";

const WORKER = INSTAGRAM_WORKER_USER_ID;
const FAKE_KEY = `sk-ant-${"y".repeat(30)}`;
const NOW = new Date("2026-12-03T03:00:00Z");
const DAY_MS = 24 * 60 * 60 * 1000;
const SENTINEL = "SENTINEL-KETERANGAN-9154";
const TOKEN = "token-uji-5521";
const CREDENTIALS = { token: TOKEN, businessAccountId: "1784" };
const PNG_BYTES = new Uint8Array(
  await sharp({ create: { width: 1, height: 1, channels: 3, background: "#ffffff" } })
    .png()
    .toBuffer(),
);
const DOWNLOADED_PNG = { bytes: PNG_BYTES, contentType: "image/png" };
const DATE_NOT_PRINTED = { day: 0, month: 0, year: 0 };
const SOURCE_POST_NOTE = "Isi sumber dengan tautan unggahan penyelenggara, bukan tautan profil";
const MARK_ON_IMAGE_1 = "watermark | | | image 1: @infolomba, www.infolomba.id";
const MARK_ON_IMAGE_2 = "watermark | | | image 2: @infolomba";
const NO_PRIZE_NOTE_TEXT = "Hadiah tidak ditemukan. Periksa postingannya.";
const UNREAD_FEE_NOTE_TEXT =
  "Postingan menyebut biaya, tetapi jumlahnya tidak terbaca. Periksa postingannya.";
const IGNORED_NOT_LOMBA_NOTE_TEXT = "Isian AI menilai postingan ini bukan lomba. Periksa dulu.";
const UNPROVEN_COLLECTION_NOTE_TEXT =
  "Isian AI menilai postingan ini berisi beberapa lomba berbeda. Periksa dulu.";
const EVERY_IMAGE_MARKED_NOTE_TEXT =
  "Isian AI melihat tanda akun info lomba di semua gambar. Periksa gambarnya.";
const OPEN_NOW_LINE = "open_now | registration_open | Cabang Olimpiade |";
const ONE_SCHOOL_LINE = "one_school | | | SMA Negeri 1 Contoh";
const INSTAGRAM_LINK = "https://www.instagram.com/p/UJI1/";
const FOREIGN_LINK = "https://example.test/p/UJI1/";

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

const loggedText = (): string =>
  JSON.stringify([
    loggerSpies.info.mock.calls,
    loggerSpies.warn.mock.calls,
    loggerSpies.error.mock.calls,
  ]);

beforeEach(() => {
  vi.clearAllMocks();
  state.transaction = null;
  state.storedObjects.clear();
  state.objectBytes.clear();
  state.create.mockReset();
  state.fetchRecentMedia.mockReset();
  state.downloadImage.mockReset();
  state.deleteObject.mockReset();
  state.deleteObject.mockImplementation(async (fileKey: string) => {
    state.storedObjects.delete(fileKey);
    state.objectBytes.delete(fileKey);
  });
  state.refusesStoredObjects = false;
  state.failsPut = false;
  state.failsQrReader = false;
  state.secondReservationError = null;
  state.msPerQrImage = 0;
  state.clockOffsetMs = 0;
  state.refusesDraftWrite = false;
  for (const spy of Object.values(loggerSpies)) spy.mockImplementation(() => undefined);
  (serverEnv as { anthropicApiKey: string | undefined }).anthropicApiKey = FAKE_KEY;
});

// ── The model's answers ──────────────────────────────────────────────────────────────────────

const freshPart = (): string => randomUUID().slice(0, 8);

const freshPostId = (): string =>
  Array.from({ length: 17 }, () => Math.floor(Math.random() * 10)).join("");

const judulOf = (suffix: string): string => `Olimpiade Sains ${suffix}`;

const linkOf = (suffix: string): string => `https://lomba.example/daftar/${suffix}`;

const closeOn = (day: number, month: number, year: number) => ({ day, month, year });

const cabangOf = (suffix: string, overrides: Record<string, unknown> = {}) => ({
  competition_title: "Cabang Olimpiade",
  registration_link: linkOf(suffix),
  registration_close: closeOn(20, 12, 2026),
  audience: ["mahasiswa"],
  ...overrides,
});

const baseAnswer = {
  competition_name: "",
  organizer_name: "Himpunan Uji",
  source_account: "@infolomba",
  organizer_instagram_handle: "himpunanuji",
  organizer_website: "",
  cabang: [
    {
      competition_title: "Cabang Olimpiade",
      registration_link: "",
      guidebook_link: "",
      contacts: [{ name: "Panitia Uji", phone: "0812-3456-7890", role: "Ketua" }],
      location_type: "online",
      city: "",
      registration_open: closeOn(1, 12, 2026),
      registration_close: DATE_NOT_PRINTED,
      registration_close_time: "",
      event_start: DATE_NOT_PRINTED,
      event_end: DATE_NOT_PRINTED,
      audience: ["mahasiswa"],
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
};

type AnswerParts = {
  lomba?: Record<string, unknown>;
  cabang?: Array<Record<string, unknown>>;
  readingChecks?: string[];
};

const answerOf = (suffix: string, parts: AnswerParts = {}) => {
  const [stockCabang] = baseAnswer.cabang;
  const cabang = parts.cabang ?? [cabangOf(suffix)];
  return {
    ...baseAnswer,
    competition_name: judulOf(suffix),
    ...parts.lomba,
    cabang: cabang.map((overrides) => ({ ...stockCabang, ...overrides })),
    reading_checks: parts.readingChecks ?? [],
  };
};

const replyWithAnswer = (answer: unknown) => ({
  stop_reason: "end_turn",
  content: [{ type: "text", text: JSON.stringify(answer) }],
  usage: { input_tokens: 1200, output_tokens: 300 },
});

const replyWithCheckLine = (suffix: string, line: string) =>
  replyWithAnswer(answerOf(suffix, { readingChecks: [line] }));

const noClose = { registration_close: DATE_NOT_PRINTED };

// ── Posts and feeds ──────────────────────────────────────────────────────────────────────────

const promoPostOf = (suffix: string, overrides: Partial<InstagramMedia> = {}): InstagramMedia => ({
  id: freshPostId(),
  caption: `Info lomba ${suffix} ${SENTINEL}`,
  mediaType: "IMAGE",
  mediaUrl: "https://scontent.cdninstagram.com/promo.jpg",
  imageUrls: ["https://scontent.cdninstagram.com/promo.jpg"],
  imageCount: 1,
  hasChildrenList: false,
  permalink: `https://www.instagram.com/p/PROMO${suffix}`,
  timestamp: new Date(NOW.getTime() - DAY_MS),
  ...overrides,
});

const slideLinkOf = (index: number): string =>
  `https://scontent.cdninstagram.com/slide-${index}.jpg`;

const carouselOf = (suffix: string, slideCount: number): InstagramMedia =>
  promoPostOf(suffix, {
    mediaType: "CAROUSEL_ALBUM",
    mediaUrl: slideLinkOf(0),
    imageUrls: Array.from({ length: slideCount }, (_, index) => slideLinkOf(index)),
    imageCount: slideCount,
    hasChildrenList: true,
  });

// An image post the answer gave no link for.
const unlinkedPostOf = (suffix: string): InstagramMedia =>
  promoPostOf(suffix, { mediaUrl: null, imageUrls: [] });

// Two slides whose stored bytes can be told apart.
const twoDifferentSlides = () =>
  Promise.all(
    ["#ff0000", "#00ff00"].map(async (background) => ({
      bytes: new Uint8Array(
        await sharp({ create: { width: 2, height: 2, channels: 3, background } })
          .png()
          .toBuffer(),
      ),
      contentType: "image/png",
    })),
  );

const stageSlides = (slides: Array<{ bytes: Uint8Array; contentType: string }>): void => {
  state.downloadImage.mockImplementation(
    async (link: string) => slides.find((_, index) => slideLinkOf(index) === link) ?? null,
  );
};

// The stock case: the model reads the whole post, and the promo post's one image downloads.
const stageStockCase = (suffix: string): void => {
  state.downloadImage.mockResolvedValue(DOWNLOADED_PNG);
  state.create.mockResolvedValue(replyWithAnswer(answerOf(suffix)));
};

const contextOf = (tx: Database): PromoPostContext => ({
  db: tx,
  now: NOW,
  credentials: CREDENTIALS,
});

const runPost = (
  tx: Database,
  post: InstagramMedia,
  account: PromoInstagramAccount = "infolomba",
) => readAndRecordPromoPost(post, account, contextOf(tx));

// ── Reads of the database ────────────────────────────────────────────────────────────────────

const seenRowOf = async (tx: Database, postId: string) => {
  const [row] = await tx
    .select()
    .from(schema.instagramSeenPosts)
    .where(eq(schema.instagramSeenPosts.postId, postId));
  return row;
};

const callDayOf = async (tx: Database, wibDate: string) => {
  const [row] = await tx
    .select()
    .from(schema.instagramWorkerCallDays)
    .where(eq(schema.instagramWorkerCallDays.wibDate, wibDate));
  return row;
};

const competitionOf = async (tx: Database, competitionId: string) => {
  const [row] = await tx
    .select()
    .from(schema.competitions)
    .where(eq(schema.competitions.id, competitionId));
  if (!row) throw new Error("No competition row");
  return row;
};

const workerDraftsOf = (tx: Database) =>
  tx.select().from(schema.competitions).where(eq(schema.competitions.createdByUserId, WORKER));

const imageRowsOf = (tx: Database, competitionId: string) =>
  tx
    .select()
    .from(schema.competitionImages)
    .where(eq(schema.competitionImages.competitionId, competitionId))
    .orderBy(schema.competitionImages.position);

const contactNamesOf = async (tx: Database, competitionId: string): Promise<string[]> => {
  const rows = await tx
    .select({ name: schema.competitionContacts.name })
    .from(schema.competitionContacts)
    .where(eq(schema.competitionContacts.competitionId, competitionId));
  return rows.map((row) => row.name);
};

const guidebookEntriesOf = (tx: Database, competitionId: string) =>
  tx
    .select({ name: schema.repostGuidebooks.name, url: schema.repostGuidebooks.url })
    .from(schema.repostGuidebooks)
    .where(eq(schema.repostGuidebooks.competitionId, competitionId))
    .orderBy(schema.repostGuidebooks.position);

const operatorAuditRowsOf = (tx: Database, competitionId: string) =>
  tx
    .select()
    .from(schema.platformOpsAuditLogs)
    .where(sql`${schema.platformOpsAuditLogs.metadata}->>'competitionId' = ${competitionId}`);

const categoryRowsOf = (tx: Database, competitionId: string) =>
  tx
    .select()
    .from(schema.competitionCategories)
    .where(eq(schema.competitionCategories.competitionId, competitionId));

const cabangRowsInOrder = (tx: Database, competitionId: string) =>
  categoryRowsOf(tx, competitionId).orderBy(schema.competitionCategories.position);

const feeAmountsOf = async (tx: Database, categoryId: string | undefined): Promise<number[]> => {
  if (!categoryId) throw new Error("No cabang row");
  const waves = await tx
    .select({ amount: schema.competitionCategoryFeeWaves.amount })
    .from(schema.competitionCategoryFeeWaves)
    .where(eq(schema.competitionCategoryFeeWaves.categoryId, categoryId))
    .orderBy(schema.competitionCategoryFeeWaves.position);
  return waves.map((wave) => wave.amount);
};

const notesOf = (row: { workerReviewNotes: unknown }) =>
  row.workerReviewNotes as { checks: Array<Record<string, unknown>>; notes: string[] };

const recordedDraftIdOf = (result: Awaited<ReturnType<typeof runPost>>): string => {
  if (result.kind !== "recorded" || result.draftId === null) {
    throw new Error(`Expected a recorded draft, got ${JSON.stringify(result)}`);
  }
  return result.draftId;
};

const expectSkippedAsWatermark = async (tx: Database, post: InstagramMedia): Promise<void> => {
  const result = await runPost(tx, post);

  expect(result).toEqual({ kind: "recorded", outcome: "watermark", draftId: null });
  expect((await seenRowOf(tx, post.id))?.outcome).toBe("watermark");
  expect(await workerDraftsOf(tx)).toHaveLength(0);
  expect(state.storedObjects.size).toBe(0);
};

const expectEndedAsReadingFailed = async (
  tx: Database,
  post: InstagramMedia,
  result: Awaited<ReturnType<typeof runPost>>,
): Promise<void> => {
  expect(result).toEqual({ kind: "recorded", outcome: "reading_failed", draftId: null });
  const seen = await seenRowOf(tx, post.id);
  expect(seen?.outcome).toBe("reading_failed");
  expect(seen?.attempts).toBe(1);
  expect(seen?.modelCalls).toBe(1);
  expect(await workerDraftsOf(tx)).toHaveLength(0);
  expect(state.storedObjects.size).toBe(0);
};

// The first run of a post whose image does not download, so its claim can be taken back.
const failFirstRun = async (tx: Database, post: InstagramMedia): Promise<void> => {
  state.downloadImage.mockResolvedValueOnce(null);
  const first = await runPost(tx, post);
  expect(first).toEqual({ kind: "recorded", outcome: "reading_failed", draftId: null });
};

// ── Other people's listings, made through the staff services ─────────────────────────────────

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

type ListingFields = {
  title: string;
  organiser: string;
  closeDate: string;
  registrationUrl: string;
};

const completeInputOf = (fields: ListingFields) =>
  parseRepostInput({
    title: fields.title,
    organizerDisplayName: fields.organiser,
    sourcePlatform: "instagram",
    sourceAccount: "@penerbitlain",
    originalPostUrl: `https://instagram.com/p/LIST${freshPart()}`,
    categories: [
      {
        title: "Cabang Poster",
        registrationEnd: { date: fields.closeDate, time: null },
        audience: ["umum"],
        mode: "individual",
        feeState: "free",
        topics: ["design", "digital_art"],
        registrationUrl: fields.registrationUrl,
        location: "online",
      },
    ],
  });

const makeStaffDraft = async (tx: Database, staffId: string, fields: ListingFields) => {
  const input = completeInputOf(fields);
  return createStaffRepostDraft(staffId, input, tx, NOW);
};

// The listing is published on a day before its close, so a listing that has closed by NOW is made
// the way staff would have made it while it was open.
const makePublishedListing = async (
  tx: Database,
  staffId: string,
  fields: ListingFields,
  publishedOn = NOW,
) => {
  const draft = await makeStaffDraft(tx, staffId, fields);
  return publishStaffRepost(staffId, draft.id, tx, publishedOn);
};

const listingFieldsOf = (
  suffix: string,
  overrides: Partial<ListingFields> = {},
): ListingFields => ({
  title: judulOf(suffix),
  organiser: "Himpunan Uji",
  closeDate: "2026-12-25",
  registrationUrl: `https://lomba.example/lain/${suffix}`,
  ...overrides,
});

const REMOVED_CABANG_A_NOTE =
  'Cabang "A" tidak dimasukkan: tautan pendaftarannya milik info lomba yang sudah diturunkan';

// A listing staff took down while a removal request for it was open, so its link stays held.
const makeRemovedListing = async (
  tx: Database,
  title: string,
  registrationUrl: string,
): Promise<string> => {
  const staffId = await seedStaff(tx);
  const fields = listingFieldsOf(freshPart(), { title, registrationUrl });
  const listing = await makePublishedListing(tx, staffId, fields);
  // Planted: the organiser's request is filed through a public route this test does not stage.
  await tx.insert(schema.repostTakedownRequests).values({
    competitionId: listing.id,
    requesterEmail: "penyelenggara@example.test",
    reason: "Mohon diturunkan",
    scope: "whole_listing",
    status: "open",
  });
  await takedownRepostAsStaff(staffId, listing.id, "Diturunkan staf", tx, NOW);
  return listing.id;
};

// ── How to register ──────────────────────────────────────────────────────────────────────────

// The stock answer whose one cabang prints no link and says how to register.
const stageWays = (
  suffix: string,
  ways: string,
  instructions = "",
  readingChecks: string[] = [],
): void => {
  state.downloadImage.mockResolvedValue(DOWNLOADED_PNG);
  const cabang = cabangOf(suffix, {
    registration_link: "",
    registration_ways: ways,
    registration_instructions: instructions,
  });
  const answer = answerOf(suffix, { cabang: [cabang], readingChecks });
  state.create.mockResolvedValue(replyWithAnswer(answer));
};

const ONE_WEBSITE_CAPTION = "Daftar & unduh panduan: lombaesaieropa.com";

// The stock answer whose sign-up link is a form, so that only the caption and the answer's website
// can name the organiser's site.
const stageWebsite = (suffix: string, organizerWebsite = ""): void => {
  state.downloadImage.mockResolvedValue(DOWNLOADED_PNG);
  const cabang = cabangOf(suffix, { registration_link: "https://forms.gle/abc" });
  const answer = answerOf(suffix, {
    lomba: { organizer_website: organizerWebsite },
    cabang: [cabang],
  });
  state.create.mockResolvedValue(replyWithAnswer(answer));
};

// Planted directly: an account with a confirmed organisation email on the domain and a workspace it
// owns, which no route of the reader writes.
const seedClaimant = async (
  tx: Database,
  domain: string,
): Promise<{ userId: string; workspaceId: string }> => {
  const suffix = freshPart();
  const [user] = await tx
    .insert(schema.users)
    .values({
      name: `Pemohon ${suffix}`,
      email: `pemohon_${suffix}@example.test`,
      username: `pemohon_${suffix}`,
      role: "candidate",
      emailVerified: NOW,
      candidateVerifiedAt: NOW,
    })
    .returning({ id: schema.users.id });
  if (!user) throw new Error("No claimant row");
  await tx.insert(schema.hostOrganizationEmails).values({
    userId: user.id,
    email: `pengurus_${suffix}@${domain}`,
    domain,
    confirmedAt: NOW,
  });
  const [workspace] = await tx
    .insert(schema.institutions)
    .values({ displayName: `Ruang ${suffix}`, slug: `ruang-${suffix}`, institutionType: "company" })
    .returning({ id: schema.institutions.id });
  if (!workspace) throw new Error("No workspace row");
  await tx.insert(schema.institutionMemberships).values({
    institutionId: workspace.id,
    userId: user.id,
    membershipRole: "institution_owner",
  });
  return { userId: user.id, workspaceId: workspace.id };
};

// An image that is one QR code of the given text.
const qrImageOf = async (text: string) => ({
  bytes: new Uint8Array(await QRCode.toBuffer(text, { width: 400, margin: 4 })),
  contentType: "image/png",
});

const runToDraft = async (tx: Database, post: InstagramMedia) => {
  const result = await runPost(tx, post);
  const draftId = recordedDraftIdOf(result);
  const row = await competitionOf(tx, draftId);
  const [cabang] = await categoryRowsOf(tx, draftId);
  return { result, row, cabang };
};

const MISSING_LINK = ["categories.0.registrationUrl"];
const QR_LINK_NOTE_TEXT = "Tautan dari kode QR, periksa dulu.";
const QR_UNREAD_NOTE_TEXT = "Kode QR di postingan tidak terbaca. Periksa postingannya.";
const NUMBER_LINK_NOTE_TEXT = "Tautan WhatsApp dibuat dari nomor di postingan, periksa dulu.";
const NO_WAY_NOTE_TEXT = "Tidak ada cara mendaftar yang ditemukan. Periksa postingannya.";
const SEVERAL_WAYS_NOTE_TEXT =
  "Postingan menyebut lebih dari satu cara mendaftar. Periksa postingannya.";
const PROMO_NAME_NOTE_TEXT = "Tautan memuat nama akun promosi. Periksa dulu.";
const promoWebsiteNoteOf = (address: string): string =>
  `Situs penyelenggara tidak diisi dari alamat ini karena memuat nama akun promosi: ${address}`;
const REMOVED_PROMO_NOTE_TEXT = "Tautan akun promosi tidak dipakai. Periksa postingannya.";
const PROFILE_LINK = "https://www.instagram.com/himpunanuji";

// ── The tests ────────────────────────────────────────────────────────────────────────────────

describe.skipIf(skipWithoutDatabase)("one promo post of the Instagram worker", () => {
  it("makes one worker draft from a new image post, with its own poster, the organiser as source, its audit rows and a finished seen row", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageStockCase(suffix);
      const post = promoPostOf(suffix);

      const result = await runPost(tx, post);

      const draftId = recordedDraftIdOf(result);
      expect(result).toEqual({ kind: "recorded", outcome: "draft_created", draftId });
      const row = await competitionOf(tx, draftId);
      expect(row.channel).toBe("staff_repost");
      expect(row.status).toBe("draft");
      expect(row.createdByUserId).toBe(WORKER);
      expect(row.title).toBe(judulOf(suffix));
      expect(row.repostOrigin).toBe("instagram_worker");
      expect(row.possibleDuplicateOfId).toBeNull();
      expect(row.organizerInstagramHandle).toBe("himpunanuji");
      expect(row.sourcePlatform).toBe("instagram");
      expect(row.sourceAccount).toBe("@himpunanuji");
      expect(row.originalPostUrl).toBe(post.permalink);
      expect(row.workerMissingFields).toBeNull();
      expect(row.registrationEndAt?.toISOString()).toBe("2026-12-20T16:59:00.000Z");
      expect(row.workerReviewNotes).toEqual({ checks: [], notes: [NO_PRIZE_NOTE_TEXT] });

      const images = await imageRowsOf(tx, draftId);
      expect(images).toHaveLength(1);
      expect(images[0]?.r2Key.startsWith(competitionImageKeyPrefix(draftId))).toBe(true);
      expect(images[0]?.r2Key.endsWith(".png")).toBe(true);
      expect([...state.storedObjects.keys()]).toEqual([images[0]?.r2Key]);

      const audit = await operatorAuditRowsOf(tx, draftId);
      const eventsOf = (eventType: string) =>
        audit.filter((entry) => entry.eventType === eventType);
      expect(eventsOf(REPOST_AUDIT_EVENTS.created)).toHaveLength(1);
      expect(eventsOf(REPOST_AUDIT_EVENTS.imageAttached)).toHaveLength(1);
      expect(audit.every((entry) => entry.actorUserId === WORKER)).toBe(true);

      const seen = await seenRowOf(tx, post.id);
      expect(seen?.account).toBe("infolomba");
      expect(seen?.outcome).toBe("draft_created");
      expect(seen?.draftId).toBe(draftId);
      expect(seen?.duplicateOfId).toBeNull();
      expect(seen?.attempts).toBe(0);
      expect(seen?.modelCalls).toBe(1);
      expect(seen?.judulKey).toBe(toMatchKey(judulOf(suffix)));
      expect(seen?.organizerKey).toBe("himpunan uji");
      expect(seen?.latestCloseAt?.toISOString()).toBe("2026-12-20T16:59:00.000Z");
      expect((await callDayOf(tx, "2026-12-03"))?.calls).toBe(1);

      expect(state.create).toHaveBeenCalledTimes(1);
      expect(state.create.mock.calls[0]?.[0]).not.toHaveProperty("thinking");
      expect(state.fetchRecentMedia).not.toHaveBeenCalled();
      expect(state.downloadImage).toHaveBeenCalledTimes(1);
      expect(state.downloadImage).toHaveBeenCalledWith(post.mediaUrl);
    });
  });

  it("keeps the caption out of every row, log line and audit row", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageStockCase(suffix);
      const post = promoPostOf(suffix);

      const draftId = recordedDraftIdOf(await runPost(tx, post));

      const everything = JSON.stringify([
        await competitionOf(tx, draftId),
        await categoryRowsOf(tx, draftId),
        await operatorAuditRowsOf(tx, draftId),
        await seenRowOf(tx, post.id),
      ]);
      expect(everything).not.toContain(SENTINEL);
      expect(everything).not.toContain(TOKEN);
      expect(loggedText()).not.toContain(SENTINEL);
      expect(loggedText()).not.toContain(TOKEN);
      const readingLines = loggerSpies.info.mock.calls.filter(
        ([message]) => message === "instagram.worker.reading",
      );
      expect(readingLines).toHaveLength(1);
      expect(readingLines[0]?.[1]).toMatchObject({ postId: post.id });
    });
  });

  it("reads the caption and the poster in one request, counts one call and stores the poster's image", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageStockCase(suffix);
      state.create.mockResolvedValue(
        replyWithAnswer(answerOf(suffix, { cabang: [cabangOf(suffix, noClose)] })),
      );
      const post = promoPostOf(suffix);

      const draftId = recordedDraftIdOf(await runPost(tx, post));

      expect(state.create).toHaveBeenCalledTimes(1);
      const sent = state.create.mock.calls[0]?.[0].messages[0].content;
      expect(sent[1].type).toBe("image");
      expect(sent[sent.length - 1].type).toBe("text");
      expect(state.downloadImage.mock.calls.map(([link]) => link)).toEqual([post.mediaUrl]);
      const seen = await seenRowOf(tx, post.id);
      expect(seen?.outcome).toBe("below_bar_draft");
      expect(seen?.modelCalls).toBe(1);
      expect((await callDayOf(tx, "2026-12-03"))?.calls).toBe(1);
      const images = await imageRowsOf(tx, draftId);
      expect(images).toHaveLength(1);
      expect([...state.storedObjects.keys()]).toHaveLength(1);
      expect(
        [...state.storedObjects.keys()][0]?.startsWith(competitionImageKeyPrefix(draftId)),
      ).toBe(true);
    });
  });

  it("takes the poster's close as the default when the poster and the caption differ, with both values in the notes", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageStockCase(suffix);
      const differing = answerOf(suffix, {
        readingChecks: ["differ | registration_close | | poster: 2026-12-22 ; caption: 2026-12-20"],
      });
      state.create.mockReset().mockResolvedValueOnce(replyWithAnswer(differing));

      const draftId = recordedDraftIdOf(await runPost(tx, promoPostOf(suffix)));

      const row = await competitionOf(tx, draftId);
      const [cabang] = await categoryRowsOf(tx, draftId);
      expect(cabang?.registrationEndAt?.toISOString()).toBe("2026-12-22T16:59:00.000Z");
      expect(row.registrationEndAt?.toISOString()).toBe("2026-12-22T16:59:00.000Z");
      const { checks } = notesOf(row);
      expect(checks).toHaveLength(1);
      expect(checks[0]).toMatchObject({
        field: "registration_close",
        reason: "sources_differ",
        candidates: [
          { source: "poster", value: "2026-12-22" },
          { source: "caption", value: "2026-12-20" },
        ],
      });
    });
  });

  it("notes a price that holds until after a close taken from the poster", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageStockCase(suffix);
      const price = { name: "Umum", amount_idr: 75_000, until: closeOn(15, 12, 2026) };
      const differing = answerOf(suffix, {
        cabang: [cabangOf(suffix, { fee_state: "stated", fee_waves: [price] })],
        readingChecks: ["differ | registration_close | | poster: 2026-12-10 ; caption: 2026-12-20"],
      });
      state.create.mockReset().mockResolvedValueOnce(replyWithAnswer(differing));

      const draftId = recordedDraftIdOf(await runPost(tx, promoPostOf(suffix)));

      const row = await competitionOf(tx, draftId);
      expect(row.registrationEndAt?.toISOString()).toBe("2026-12-10T16:59:00.000Z");
      expect(notesOf(row).notes).toContain(
        "Ada harga yang berlaku sampai sesudah pendaftaran ditutup. Periksa tanggalnya.",
      );
    });
  });

  it("makes the draft with no event date when the sources differ on one", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageStockCase(suffix);
      const breaking = answerOf(suffix, {
        cabang: [
          cabangOf(suffix, { event_start: closeOn(5, 1, 2027), event_end: closeOn(10, 1, 2027) }),
        ],
        readingChecks: ["differ | event_end | | poster: 2026-12-01 ; caption: 2027-01-10"],
      });
      state.create.mockReset().mockResolvedValueOnce(replyWithAnswer(breaking));

      const result = await runPost(tx, promoPostOf(suffix));

      const draftId = recordedDraftIdOf(result);
      expect(result).toMatchObject({ kind: "recorded", outcome: "draft_created" });
      const row = await competitionOf(tx, draftId);
      expect(row.eventStartAt).toBeNull();
      expect(row.eventEndAt).toBeNull();
      expect(notesOf(row).checks.map((check) => check.field)).not.toContain("event_end");
      const audit = await operatorAuditRowsOf(tx, draftId);
      expect(audit.filter((entry) => entry.eventType === REPOST_AUDIT_EVENTS.created)).toHaveLength(
        1,
      );
    });
  });

  it("records a video and a carousel of video slides only with no reading and no draft", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageStockCase(suffix);
      const videoOnlyCarousel = promoPostOf(suffix, {
        mediaType: "CAROUSEL_ALBUM",
        imageUrls: [],
        imageCount: 0,
        hasChildrenList: true,
      });
      const video = promoPostOf(suffix, { mediaType: "VIDEO", imageUrls: [], imageCount: 0 });

      const carouselResult = await runPost(tx, videoOnlyCarousel);
      const videoResult = await runPost(tx, video);

      expect(carouselResult).toEqual({ kind: "recorded", outcome: "video", draftId: null });
      expect(videoResult).toEqual({ kind: "recorded", outcome: "video", draftId: null });
      expect((await seenRowOf(tx, videoOnlyCarousel.id))?.modelCalls).toBe(0);
      expect((await seenRowOf(tx, video.id))?.modelCalls).toBe(0);
      expect(state.create).not.toHaveBeenCalled();
      expect(state.downloadImage).not.toHaveBeenCalled();
      expect(await workerDraftsOf(tx)).toHaveLength(0);
      expect(await callDayOf(tx, "2026-12-03")).toBeUndefined();
    });
  });

  it("retries a carousel the answer gave no slide list for, with an attempt spent and no call", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageStockCase(suffix);
      const carousel = promoPostOf(suffix, {
        mediaType: "CAROUSEL_ALBUM",
        imageUrls: [],
        imageCount: 0,
        hasChildrenList: false,
      });

      const result = await runPost(tx, carousel);

      expect(result).toEqual({ kind: "recorded", outcome: "reading_failed", draftId: null });
      const seen = await seenRowOf(tx, carousel.id);
      expect(seen?.attempts).toBe(1);
      expect(seen?.modelCalls).toBe(0);
      expect(state.create).not.toHaveBeenCalled();
      expect(await callDayOf(tx, "2026-12-03")).toBeUndefined();
    });
  });

  it("skips a post older than 30 days with no seen row and no call", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageStockCase(suffix);
      const post = promoPostOf(suffix, { timestamp: new Date(NOW.getTime() - 31 * DAY_MS) });

      const result = await runPost(tx, post);

      expect(result).toEqual({ kind: "too_old" });
      expect(await seenRowOf(tx, post.id)).toBeUndefined();
      expect(state.create).not.toHaveBeenCalled();
    });
  });

  it("records no Judul and closed on every cabang, with no draft, each counting its call", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageStockCase(suffix);
      const noJudul = answerOf(suffix, { lomba: { competition_name: "" } });
      const closed = answerOf(suffix, {
        cabang: [
          cabangOf(suffix, {
            competition_title: "A",
            registration_open: DATE_NOT_PRINTED,
            registration_close: closeOn(30, 11, 2026),
          }),
          cabangOf(suffix, {
            competition_title: "B",
            registration_open: DATE_NOT_PRINTED,
            registration_close: closeOn(1, 12, 2026),
          }),
        ],
      });
      state.create
        .mockReset()
        .mockResolvedValueOnce(replyWithAnswer(noJudul))
        .mockResolvedValueOnce(replyWithAnswer(noJudul))
        .mockResolvedValueOnce(replyWithAnswer(closed))
        .mockResolvedValueOnce(replyWithAnswer(closed));

      const noJudulResult = await runPost(tx, promoPostOf(suffix));
      const closedResult = await runPost(tx, promoPostOf(suffix));

      expect(noJudulResult).toEqual({ kind: "recorded", outcome: "no_title", draftId: null });
      expect(closedResult).toEqual({ kind: "recorded", outcome: "closed", draftId: null });
      expect(await workerDraftsOf(tx)).toHaveLength(0);
      expect((await callDayOf(tx, "2026-12-03"))?.calls).toBe(4);
    });
  });

  it("drafts a lomba named with a NUL under its name, with a space in its place", async () => {
    await inRollback(async (tx) => {
      const suffix = freshPart();
      stageStockCase(suffix);
      const lomba = { competition_name: `Olimpiade\u0000Sains ${suffix}` };
      state.create.mockResolvedValue(replyWithAnswer(answerOf(suffix, { lomba })));

      const result = await runPost(tx, promoPostOf(suffix));

      const row = await competitionOf(tx, recordedDraftIdOf(result));
      expect(row.title).toBe(judulOf(suffix));
    });
  });

  it("drafts a post with one cabang still open, and a cabang that states no audience, with their notes", async () => {
    await inRollback(async (tx) => {
      const suffix = freshPart();
      stageStockCase(suffix);
      state.create.mockResolvedValue(
        replyWithAnswer(
          answerOf(suffix, {
            cabang: [
              cabangOf(suffix, {
                competition_title: "A",
                registration_close: closeOn(1, 12, 2026),
              }),
              cabangOf(suffix, { competition_title: "B", audience: [] }),
            ],
          }),
        ),
      );

      const result = await runPost(tx, promoPostOf(suffix));

      const row = await competitionOf(tx, recordedDraftIdOf(result));
      expect(result).toMatchObject({ outcome: "below_bar_draft" });
      expect(notesOf(row).notes).toContain("Perlu dicek: audiens tidak disebut");
      const cabangRows = await categoryRowsOf(tx, row.id);
      expect(cabangRows.map((entry) => entry.title)).toEqual(["B"]);
      expect(row.workerMissingFields).toEqual(["categories.0.audience"]);
    });
    await inRollback(async (tx) => {
      const suffix = freshPart();
      stageStockCase(suffix);
      state.create.mockResolvedValue(
        replyWithAnswer(
          answerOf(suffix, {
            cabang: [
              cabangOf(suffix, { competition_title: "A", ...noClose }),
              cabangOf(suffix, { competition_title: "B", ...noClose }),
            ],
          }),
        ),
      );

      const result = await runPost(tx, promoPostOf(suffix));

      const row = await competitionOf(tx, recordedDraftIdOf(result));
      expect(result).toMatchObject({ outcome: "below_bar_draft" });
      expect(notesOf(row).notes).toContain("Perlu dicek: tidak ada satu tanggal tutup");
    });
  });

  it("leaves a closed cabang out of the draft and points the checks at the ones that stay", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageStockCase(suffix);
      const answer = answerOf(suffix, {
        cabang: [
          cabangOf(suffix, { competition_title: "A", registration_close: closeOn(1, 12, 2026) }),
          cabangOf(suffix, { competition_title: "B" }),
        ],
        readingChecks: [
          "differ | fee | A | poster: 50000 ; caption: 75000",
          "differ | fee | B | poster: 60000 ; caption: 80000",
        ],
      });
      state.create.mockReset().mockResolvedValueOnce(replyWithAnswer(answer));

      const draftId = recordedDraftIdOf(await runPost(tx, promoPostOf(suffix)));

      const row = await competitionOf(tx, draftId);
      const cabangRows = await categoryRowsOf(tx, draftId);
      expect(cabangRows.map((entry) => entry.title)).toEqual(["B"]);
      const { checks } = notesOf(row);
      expect(checks).toHaveLength(1);
      expect(checks[0]).toMatchObject({ field: "fee", cabangIndex: 0, cabangLabel: "B" });
    });
  });

  it("a draft takes its link, contact, city and dates from the open cabang, never from the closed one", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageStockCase(suffix);
      const closedFirst = cabangOf(suffix, {
        competition_title: "A",
        registration_close: closeOn(1, 12, 2026),
        registration_link: linkOf(`a-${suffix}`),
        contacts: [{ name: "Panitia A", phone: "0811-1111-1111", role: "Ketua" }],
        location_type: "offline",
        city: "Bandung",
        registration_open: closeOn(1, 11, 2026),
        event_start: closeOn(10, 1, 2027),
        event_end: closeOn(31, 1, 2027),
        result_date: closeOn(20, 2, 2027),
      });
      const open = cabangOf(suffix, {
        competition_title: "B",
        registration_link: linkOf(`b-${suffix}`),
        contacts: [{ name: "Panitia B", phone: "0822-2222-2222", role: "Ketua" }],
        location_type: "offline",
        city: "Surabaya",
        registration_open: closeOn(2, 11, 2026),
        event_start: closeOn(15, 1, 2027),
        event_end: closeOn(16, 1, 2027),
        result_date: closeOn(25, 1, 2027),
      });
      const answer = answerOf(suffix, { cabang: [closedFirst, open] });
      state.create.mockReset().mockResolvedValueOnce(replyWithAnswer(answer));

      const draftId = recordedDraftIdOf(await runPost(tx, promoPostOf(suffix)));

      const row = await competitionOf(tx, draftId);
      expect(row.registrationUrl).toBe(linkOf(`b-${suffix}`));
      expect(row.location).toBe("offline");
      expect(row.locationCity).toBe("Surabaya");
      expect(row.registrationStartAt).toEqual(new Date("2026-11-02T00:00:00+07:00"));
      expect(row.eventStartAt).toBeNull();
      expect(row.eventEndAt).toBeNull();
      expect(row.resultAnnouncementAt).toEqual(new Date("2027-01-25T00:00:00+07:00"));
      expect(await contactNamesOf(tx, draftId)).toEqual(["Panitia B"]);
      const cabangRows = await categoryRowsOf(tx, draftId);
      expect(cabangRows.map((entry) => entry.title)).toEqual(["B"]);
    });
  });

  it("a listing that holds the link of the closed cabang does not make the post a duplicate", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageStockCase(suffix);
      const staffId = await seedStaff(tx);
      // A listing of another Judul, so only the registration link could tie the post to it.
      await makePublishedListing(
        tx,
        staffId,
        listingFieldsOf(suffix, {
          title: `Lomba Lain ${suffix}`,
          registrationUrl: linkOf(`a-${suffix}`),
        }),
      );
      const answer = answerOf(suffix, {
        cabang: [
          cabangOf(suffix, {
            competition_title: "A",
            registration_close: closeOn(1, 12, 2026),
            registration_link: linkOf(`a-${suffix}`),
          }),
          cabangOf(suffix, { competition_title: "B", registration_link: linkOf(`b-${suffix}`) }),
        ],
      });
      state.create.mockReset().mockResolvedValueOnce(replyWithAnswer(answer));
      const post = promoPostOf(suffix);

      const result = await runPost(tx, post);

      const draftId = recordedDraftIdOf(result);
      expect((await competitionOf(tx, draftId)).registrationUrl).toBe(linkOf(`b-${suffix}`));
      expect((await seenRowOf(tx, post.id))?.duplicateOfId).toBeNull();
      expect(await workerDraftsOf(tx)).toHaveLength(1);
    });
  });

  it("leaves out a cabang whose poster states a past close", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageStockCase(suffix);
      const answer = answerOf(suffix, {
        cabang: [
          cabangOf(suffix, { competition_title: "A" }),
          cabangOf(suffix, { competition_title: "B" }),
        ],
        readingChecks: [
          "differ | registration_close | A | poster: 2026-12-02 ; caption: 2026-12-20",
        ],
      });
      state.create.mockReset().mockResolvedValueOnce(replyWithAnswer(answer));

      const draftId = recordedDraftIdOf(await runPost(tx, promoPostOf(suffix)));

      const row = await competitionOf(tx, draftId);
      const cabangRows = await categoryRowsOf(tx, draftId);
      expect(cabangRows.map((entry) => entry.title)).toEqual(["B"]);
      expect(row.registrationEndAt?.toISOString()).toBe("2026-12-20T16:59:00.000Z");
      expect(notesOf(row).checks).toEqual([]);
    });
  });

  it("records a duplicate of the listing that holds the registration link, makes no draft and still counts the call", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageStockCase(suffix);
      const staffId = await seedStaff(tx);
      // A listing of another Judul, so only the registration link ties the post to it.
      const listing = await makePublishedListing(
        tx,
        staffId,
        listingFieldsOf(suffix, { title: `Lomba Lain ${suffix}`, registrationUrl: linkOf(suffix) }),
      );
      const post = promoPostOf(suffix);

      const result = await runPost(tx, post);

      expect(result).toEqual({ kind: "recorded", outcome: "duplicate", draftId: null });
      expect((await seenRowOf(tx, post.id))?.duplicateOfId).toBe(listing.id);
      expect(await workerDraftsOf(tx)).toHaveLength(0);
      expect((await callDayOf(tx, "2026-12-03"))?.calls).toBe(1);
    });
  });

  it("records a clear match with an open published listing as a duplicate", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageStockCase(suffix);
      const staffId = await seedStaff(tx);
      const listing = await makePublishedListing(tx, staffId, listingFieldsOf(suffix));
      const post = promoPostOf(suffix);

      const result = await runPost(tx, post);

      expect(result).toEqual({ kind: "recorded", outcome: "duplicate", draftId: null });
      expect((await seenRowOf(tx, post.id))?.duplicateOfId).toBe(listing.id);
      expect(await workerDraftsOf(tx)).toHaveLength(0);
    });
  });

  it("the second promo post of the same event is a duplicate of the first post's draft", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageStockCase(suffix);
      const first = promoPostOf(suffix);
      const second = promoPostOf(suffix);

      const firstResult = await runPost(tx, first, "infolomba");
      const secondResult = await runPost(tx, second, "lomba_mahasiswa");

      const draftId = recordedDraftIdOf(firstResult);
      expect(firstResult).toMatchObject({ outcome: "draft_created" });
      expect(secondResult).toEqual({ kind: "recorded", outcome: "duplicate", draftId: null });
      expect((await seenRowOf(tx, second.id))?.duplicateOfId).toBe(draftId);
      const drafts = await workerDraftsOf(tx);
      expect(drafts.filter((row) => row.title === judulOf(suffix))).toHaveLength(1);
    });
  });

  it("makes a borderline draft linked to a listing of the same Judul by another organiser", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageStockCase(suffix);
      const staffId = await seedStaff(tx);
      const listing = await makePublishedListing(
        tx,
        staffId,
        listingFieldsOf(suffix, { organiser: "Penerbit Lain" }),
      );

      const result = await runPost(tx, promoPostOf(suffix));

      const row = await competitionOf(tx, recordedDraftIdOf(result));
      expect(result).toMatchObject({ outcome: "borderline_draft" });
      expect(row.possibleDuplicateOfId).toBe(listing.id);
    });
  });

  it("makes a borderline draft for an extension post against an earlier-closing draft", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageStockCase(suffix);
      const staffId = await seedStaff(tx);
      const earlier = await makeStaffDraft(
        tx,
        staffId,
        listingFieldsOf(suffix, { closeDate: "2026-12-10" }),
      );
      state.create.mockResolvedValue(
        replyWithAnswer(
          answerOf(suffix, {
            cabang: [cabangOf(suffix, { registration_close: closeOn(5, 1, 2027) })],
          }),
        ),
      );

      const result = await runPost(tx, promoPostOf(suffix));

      const row = await competitionOf(tx, recordedDraftIdOf(result));
      expect(result).toMatchObject({ outcome: "borderline_draft" });
      expect(row.possibleDuplicateOfId).toBe(earlier.id);
    });
  });

  it("makes a borderline draft for a match on a draft that has closed", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageStockCase(suffix);
      const staffId = await seedStaff(tx);
      const closed = await makeStaffDraft(
        tx,
        staffId,
        listingFieldsOf(suffix, { closeDate: "2026-11-30" }),
      );
      state.create.mockResolvedValue(
        replyWithAnswer(answerOf(suffix, { cabang: [cabangOf(suffix, noClose)] })),
      );

      const result = await runPost(tx, promoPostOf(suffix));

      const row = await competitionOf(tx, recordedDraftIdOf(result));
      expect(result).toMatchObject({ outcome: "borderline_draft" });
      expect(row.possibleDuplicateOfId).toBe(closed.id);
    });
  });

  it("records a duplicate of a listing taken down on the organiser's request, open or closed, and of one with an open whole-listing request", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageStockCase(suffix);
      const staffId = await seedStaff(tx);
      const listing = await makePublishedListing(
        tx,
        staffId,
        listingFieldsOf(suffix, { closeDate: "2026-11-30" }),
        new Date("2026-11-20T03:00:00Z"),
      );
      // Planted: no service takes a listing down on an organiser's request in one call.
      await tx
        .update(schema.competitions)
        .set({
          takenDownAt: NOW,
          takenDownKind: "organizer_request",
          takenDownReason: "Permintaan penyelenggara",
          takenDownByUserId: staffId,
        })
        .where(eq(schema.competitions.id, listing.id));
      const post = promoPostOf(suffix);

      const result = await runPost(tx, post);

      expect(result).toEqual({ kind: "recorded", outcome: "duplicate", draftId: null });
      expect((await seenRowOf(tx, post.id))?.duplicateOfId).toBe(listing.id);
      expect(await workerDraftsOf(tx)).toHaveLength(0);
    });
    await inRollback(async (tx) => {
      stageStockCase(suffix);
      const staffId = await seedStaff(tx);
      const listing = await makePublishedListing(tx, staffId, listingFieldsOf(suffix));
      // Planted: the organiser's request is filed through a public route this test does not stage.
      await tx.insert(schema.repostTakedownRequests).values({
        competitionId: listing.id,
        requesterEmail: "penyelenggara@example.test",
        reason: "Mohon diturunkan",
        scope: "whole_listing",
        status: "open",
      });
      await takedownRepostAsStaff(staffId, listing.id, "Diturunkan staf", tx, NOW);
      const post = promoPostOf(suffix);

      const result = await runPost(tx, post);

      expect(result).toEqual({ kind: "recorded", outcome: "duplicate", draftId: null });
      expect((await seenRowOf(tx, post.id))?.duplicateOfId).toBe(listing.id);
      expect(await workerDraftsOf(tx)).toHaveLength(0);
    });
  });

  it("drafts past a listing taken down by staff with no open request", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageStockCase(suffix);
      const staffId = await seedStaff(tx);
      const listing = await makePublishedListing(tx, staffId, listingFieldsOf(suffix));
      await takedownRepostAsStaff(staffId, listing.id, "Diturunkan staf", tx, NOW);

      const result = await runPost(tx, promoPostOf(suffix));

      const row = await competitionOf(tx, recordedDraftIdOf(result));
      expect(result).toMatchObject({ outcome: "draft_created" });
      expect(row.possibleDuplicateOfId).toBeNull();
    });
  });

  it("records a duplicate of a worker draft staff deleted, through its seen row", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageStockCase(suffix);
      const staffId = await seedStaff(tx);
      const first = promoPostOf(suffix);
      const second = promoPostOf(suffix);
      const draftId = recordedDraftIdOf(await runPost(tx, first));
      await deleteStaffRepostDraft(staffId, draftId, tx, NOW);

      const result = await runPost(tx, second, "lomba_mahasiswa");

      expect(result).toEqual({ kind: "recorded", outcome: "duplicate", draftId: null });
      expect((await seenRowOf(tx, second.id))?.duplicateOfId).toBe(draftId);
      const drafts = await workerDraftsOf(tx);
      expect(drafts.filter((row) => row.deletedAt === null)).toHaveLength(0);
      expect(drafts).toHaveLength(1);
    });
  });

  it("ignores a manual or hosted draft of the same Judul and organiser", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageStockCase(suffix);
      const staffId = await seedStaff(tx);
      // Planted: a manual repost draft has no service that makes one without a poster session.
      await tx.insert(schema.competitions).values({
        institutionId: await loadHouseWorkspaceId(tx),
        createdByUserId: staffId,
        slug: `manual-${suffix}`,
        title: judulOf(suffix),
        channel: "manual_repost",
        status: "draft",
        organizerDisplayName: "Himpunan Uji",
      });

      const result = await runPost(tx, promoPostOf(suffix));

      const row = await competitionOf(tx, recordedDraftIdOf(result));
      expect(result).toMatchObject({ outcome: "draft_created" });
      expect(row.possibleDuplicateOfId).toBeNull();
    });
  });

  it("leaves the source account empty when the handle is missing or names a promo or house account", async () => {
    for (const handle of ["", "@InfoLomba", "lombakita.app"]) {
      const suffix = freshPart();
      await inRollback(async (tx) => {
        stageStockCase(suffix);
        state.create.mockResolvedValue(
          replyWithAnswer(answerOf(suffix, { lomba: { organizer_instagram_handle: handle } })),
        );
        const post = promoPostOf(suffix);

        const result = await runPost(tx, post);

        const draftId = recordedDraftIdOf(result);
        expect(result).toMatchObject({ outcome: "draft_created" });
        const row = await competitionOf(tx, draftId);
        expect(row.sourcePlatform).toBe("instagram");
        expect(row.sourceAccount).toBeNull();
        expect(row.originalPostUrl).toBe(post.permalink);
        expect(row.organizerInstagramHandle).toBeNull();
        expect(notesOf(row).notes).toEqual([NO_PRIZE_NOTE_TEXT]);
        expect(state.fetchRecentMedia).not.toHaveBeenCalled();
      });
    }
  });

  it("names only the organiser as source", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageStockCase(suffix);
      state.create.mockResolvedValue(
        replyWithAnswer(answerOf(suffix, { lomba: { organizer_instagram_handle: "himatif_ui" } })),
      );
      const post = promoPostOf(suffix);

      const row = await competitionOf(tx, recordedDraftIdOf(await runPost(tx, post)));

      expect(row.sourceAccount).toBe("@himatif_ui");
      expect(row.originalPostUrl).toBe(post.permalink);
      expect(row.organizerInstagramHandle).toBe("himatif_ui");
      const everything = JSON.stringify(row).toLowerCase();
      expect(everything).not.toContain("infolomba");
      const auditRows = await operatorAuditRowsOf(tx, row.id);
      const auditText = JSON.stringify(auditRows).toLowerCase();
      expect(auditRows.length).toBeGreaterThanOrEqual(1);
      expect(auditText).not.toContain(String(post.permalink).toLowerCase());
      expect(loggedText().toLowerCase()).not.toContain(String(post.permalink).toLowerCase());
    });
  });

  it("drops a promo link and a promo organiser name", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageStockCase(suffix);
      state.create.mockResolvedValue(
        replyWithAnswer(
          answerOf(suffix, {
            lomba: {
              organizer_name: "Info Lomba",
              organizer_website: "https://linktr.ee/infolomba",
              guidebooks: [
                "Panduan | https://www.infolomba.id/panduan",
                `Info Lomba | https://lomba.example/panduan/${suffix}`,
              ],
            },
            cabang: [
              cabangOf(suffix, {
                registration_link: "https://www.instagram.com/infolomba/",
                contacts: [
                  { name: "Info Lomba", phone: "0812-3456-7890", role: "Admin" },
                  { name: "Panitia Uji", phone: "0812-3456-7891", role: "Ketua" },
                ],
              }),
            ],
          }),
        ),
      );

      const draftId = recordedDraftIdOf(await runPost(tx, promoPostOf(suffix)));

      const row = await competitionOf(tx, draftId);
      expect(row.registrationUrl).toBeNull();
      // The promo website is dropped, and the guidebook link names the one site of the post.
      expect(row.organizerWebsiteUrl).toBe("https://lomba.example");
      expect(row.organizerDisplayName).toBeNull();
      expect(await contactNamesOf(tx, draftId)).toEqual(["Panitia Uji"]);
      expect(await guidebookEntriesOf(tx, draftId)).toEqual([
        { name: "Dokumen lomba", url: `https://lomba.example/panduan/${suffix}` },
      ]);
      expect(row.workerMissingFields).toEqual(["categories.0.registrationUrl"]);
    });
  });

  it("reads a carousel once and attaches its slides in order", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      const slides = await Promise.all(
        ["#ff0000", "#00ff00", "#0000ff"].map(async (background) => ({
          bytes: new Uint8Array(
            await sharp({ create: { width: 2, height: 2, channels: 3, background } })
              .png()
              .toBuffer(),
          ),
          contentType: "image/png",
        })),
      );
      state.create.mockResolvedValue(replyWithAnswer(answerOf(suffix)));
      state.downloadImage.mockImplementation(async (link: string) => {
        const index = [0, 1, 2].find((slide) => slideLinkOf(slide) === link);
        return index === undefined ? null : slides[index];
      });
      const post = carouselOf(suffix, 3);

      const result = await runPost(tx, post);

      const draftId = recordedDraftIdOf(result);
      expect(result).toEqual({ kind: "recorded", outcome: "draft_created", draftId });
      expect(state.create).toHaveBeenCalledTimes(1);
      const sentBlocks = state.create.mock.calls[0]?.[0].messages[0].content;
      expect(sentBlocks.filter((block: { type: string }) => block.type === "image")).toHaveLength(
        3,
      );
      const images = await imageRowsOf(tx, draftId);
      expect(images.map((image) => image.position)).toEqual([0, 1, 2]);
      const storedSlides = images.map((image) => state.objectBytes.get(image.r2Key));
      expect(storedSlides).toEqual(slides.map((slide) => slide.bytes));
      expect((await seenRowOf(tx, post.id))?.modelCalls).toBe(1);
    });
  });

  it("makes no draft for a post whose images show a promo account", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageStockCase(suffix);
      state.create.mockResolvedValue(
        replyWithAnswer(answerOf(suffix, { readingChecks: [MARK_ON_IMAGE_1] })),
      );
      const post = promoPostOf(suffix);

      const result = await runPost(tx, post);

      expect(result).toEqual({ kind: "recorded", outcome: "watermark", draftId: null });
      expect((await seenRowOf(tx, post.id))?.outcome).toBe("watermark");
      expect(await workerDraftsOf(tx)).toHaveLength(0);
      expect(state.storedObjects.size).toBe(0);
      expect(state.fetchRecentMedia).not.toHaveBeenCalled();
    });
  });

  it("leaves a marked image out of the draft and says so in its notes", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      const slides = await twoDifferentSlides();
      stageSlides(slides);
      state.create.mockResolvedValue(
        replyWithAnswer(answerOf(suffix, { readingChecks: [MARK_ON_IMAGE_1] })),
      );
      const post = carouselOf(suffix, 2);

      const result = await runPost(tx, post);

      const draftId = recordedDraftIdOf(result);
      expect(result).toEqual({ kind: "recorded", outcome: "draft_created", draftId });
      const images = await imageRowsOf(tx, draftId);
      expect(images).toHaveLength(1);
      const storedSlides = images.map((image) => state.objectBytes.get(image.r2Key));
      expect(storedSlides).toEqual([slides[1]?.bytes]);
      expect(notesOf(await competitionOf(tx, draftId)).notes).toContain(
        "Perlu dicek: 1 gambar bertanda akun promosi tidak dipakai",
      );
      expect((await seenRowOf(tx, post.id))?.outcome).toBe("draft_created");
      expect(loggerSpies.info).toHaveBeenCalledWith("instagram.worker.promo_images_left_out", {
        postId: post.id,
        leftOut: 1,
        kept: 1,
      });
    });
  });

  it("makes no draft when every image of the post is marked", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageSlides(await twoDifferentSlides());
      const readingChecks = [MARK_ON_IMAGE_1, MARK_ON_IMAGE_2];
      state.create.mockResolvedValue(replyWithAnswer(answerOf(suffix, { readingChecks })));

      await expectSkippedAsWatermark(tx, carouselOf(suffix, 2));
    });
  });

  it("says why a post was dropped when every image is marked", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageSlides(await twoDifferentSlides());
      const readingChecks = [MARK_ON_IMAGE_1, MARK_ON_IMAGE_2];
      state.create.mockResolvedValue(replyWithAnswer(answerOf(suffix, { readingChecks })));
      const post = carouselOf(suffix, 2);

      await runPost(tx, post);

      expect(loggerSpies.info).toHaveBeenCalledWith("instagram.worker.post_dropped_for_marks", {
        postId: post.id,
        reason: "every_image_marked",
        sentImages: 2,
      });
    });
  });

  it("counts a watermark line it ignores, without its words", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageStockCase(suffix);
      state.create.mockResolvedValue(
        replyWithAnswer(answerOf(suffix, { readingChecks: ["watermark | | | image"] })),
      );
      const post = promoPostOf(suffix);

      const result = await runPost(tx, post);

      expect(result).toMatchObject({ outcome: "draft_created" });
      expect(loggerSpies.info).toHaveBeenCalledWith("instagram.worker.watermark_lines_ignored", {
        postId: post.id,
        count: 1,
      });
    });
  });

  it("makes no draft when one watermark line numbers two images without repeating the word", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageSlides(await twoDifferentSlides());
      const readingChecks = ["watermark | | | image 1 and 2: @infolomba"];
      state.create.mockResolvedValue(replyWithAnswer(answerOf(suffix, { readingChecks })));

      await expectSkippedAsWatermark(tx, carouselOf(suffix, 2));
    });
  });

  it("numbers the images the reader was sent, not the ones the post has", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      const unreadable = { bytes: new Uint8Array([1, 2, 3]), contentType: "image/png" };
      const [second, third] = await twoDifferentSlides();
      if (!second || !third) throw new Error("No slides");
      stageSlides([unreadable, second, third]);
      state.create.mockResolvedValue(
        replyWithAnswer(answerOf(suffix, { readingChecks: [MARK_ON_IMAGE_1] })),
      );

      const draftId = recordedDraftIdOf(await runPost(tx, carouselOf(suffix, 3)));

      const images = await imageRowsOf(tx, draftId);
      expect(images).toHaveLength(1);
      const storedSlides = images.map((image) => state.objectBytes.get(image.r2Key));
      expect(storedSlides).toEqual([third.bytes]);
    });
  });

  it("reads a post again later when a proven mark gives no image number", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageStockCase(suffix);
      state.create.mockResolvedValue(
        replyWithAnswer(answerOf(suffix, { readingChecks: ["watermark | | | image: @infolomba"] })),
      );
      const post = promoPostOf(suffix);

      const result = await runPost(tx, post);

      await expectEndedAsReadingFailed(tx, post, result);
    });
  });

  it("reads a post again later when a proven mark numbers an image the post did not send", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageSlides(await twoDifferentSlides());
      state.create.mockResolvedValue(
        replyWithAnswer(
          answerOf(suffix, { readingChecks: ["watermark | | | image 5: @infolomba"] }),
        ),
      );
      const post = carouselOf(suffix, 2);

      const result = await runPost(tx, post);

      await expectEndedAsReadingFailed(tx, post, result);
      expect(loggerSpies.warn).toHaveBeenCalledWith("instagram.worker.mark_unsettled", {
        postId: post.id,
      });
    });
  });

  it("takes the day of the post as the registration start when the post says open now", async () => {
    const cases = [
      { postedAt: "2026-11-28T03:00:00Z", start: "2026-11-28T00:00:00+07:00" },
      { postedAt: "2026-12-01T18:30:00Z", start: "2026-12-02T00:00:00+07:00" },
    ];
    for (const { postedAt, start } of cases) {
      const suffix = freshPart();
      await inRollback(async (tx) => {
        stageStockCase(suffix);
        const answer = answerOf(suffix, {
          cabang: [cabangOf(suffix, { registration_open: DATE_NOT_PRINTED })],
          readingChecks: [OPEN_NOW_LINE],
        });
        state.create.mockResolvedValue(replyWithAnswer(answer));
        const post = promoPostOf(suffix, { timestamp: new Date(postedAt) });

        const draftId = recordedDraftIdOf(await runPost(tx, post));

        const row = await competitionOf(tx, draftId);
        expect(row.registrationStartAt).toEqual(new Date(start));
        expect(notesOf(row).checks).toEqual([]);
        expect(notesOf(row).notes).toEqual([NO_PRIZE_NOTE_TEXT]);
      });
    }
  });

  it("keeps the printed registration start over open now", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageStockCase(suffix);
      const answer = answerOf(suffix, {
        cabang: [cabangOf(suffix, { registration_open: closeOn(1, 12, 2026) })],
        readingChecks: [OPEN_NOW_LINE],
      });
      state.create.mockResolvedValue(replyWithAnswer(answer));

      const draftId = recordedDraftIdOf(await runPost(tx, promoPostOf(suffix)));

      const row = await competitionOf(tx, draftId);
      expect(row.registrationStartAt).toEqual(new Date("2026-12-01T00:00:00+07:00"));
    });
  });

  it("ends a post whose closes are all before its day as closed, also when it says open now", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageStockCase(suffix);
      const answer = answerOf(suffix, {
        cabang: [
          cabangOf(suffix, {
            competition_title: "A",
            registration_open: DATE_NOT_PRINTED,
            registration_close: closeOn(30, 11, 2026),
          }),
          cabangOf(suffix, {
            competition_title: "B",
            registration_open: DATE_NOT_PRINTED,
            registration_close: closeOn(1, 12, 2026),
          }),
        ],
        readingChecks: [OPEN_NOW_LINE],
      });
      state.create.mockResolvedValue(replyWithAnswer(answer));

      const result = await runPost(tx, promoPostOf(suffix));

      expect(result).toEqual({ kind: "recorded", outcome: "closed", draftId: null });
      expect(await workerDraftsOf(tx)).toHaveLength(0);
    });
  });

  it("cuts a long description of the answer at a sentence end before the draft is made", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageStockCase(suffix);
      const sentences = Array(21).fill(`${"a".repeat(99)}.`);
      const description = sentences.join(" ");
      const answer = answerOf(suffix, { cabang: [cabangOf(suffix, { description })] });
      state.create.mockResolvedValue(replyWithAnswer(answer));

      const draftId = recordedDraftIdOf(await runPost(tx, promoPostOf(suffix)));

      const cabangRows = await categoryRowsOf(tx, draftId);
      expect(cabangRows.map((entry) => entry.description)).toEqual([
        sentences.slice(0, 19).join(" "),
      ]);
    });
  });

  it("keeps the values of each cabang of a post on that cabang", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageStockCase(suffix);
      const first = cabangOf(suffix, {
        competition_title: "A",
        registration_link: linkOf(`a-${suffix}`),
        registration_open: closeOn(1, 11, 2026),
        event_start: closeOn(10, 1, 2027),
        event_end: closeOn(11, 1, 2027),
        result_date: closeOn(20, 1, 2027),
        prizes: [{ title: "Juara 1", text: "Trofi" }],
      });
      const second = cabangOf(suffix, {
        competition_title: "B",
        registration_link: linkOf(`b-${suffix}`),
        registration_open: closeOn(2, 11, 2026),
        event_start: closeOn(15, 1, 2027),
        event_end: closeOn(16, 1, 2027),
        result_date: closeOn(25, 1, 2027),
        location_type: "offline",
        city: "Bandung",
        prizes: [{ title: "Juara 2", text: "Piagam" }],
      });
      const lomba = {
        guidebooks: [
          `Panduan A | https://lomba.example/panduan/a-${suffix}`,
          `Panduan B | https://lomba.example/panduan/b-${suffix}`,
        ],
      };
      const answer = answerOf(suffix, { lomba, cabang: [first, second] });
      state.create.mockResolvedValue(replyWithAnswer(answer));

      const draftId = recordedDraftIdOf(await runPost(tx, promoPostOf(suffix)));

      expect(await guidebookEntriesOf(tx, draftId)).toEqual([
        { name: "Panduan A", url: `https://lomba.example/panduan/a-${suffix}` },
        { name: "Panduan B", url: `https://lomba.example/panduan/b-${suffix}` },
      ]);
      const firstValues = {
        registrationUrl: linkOf(`a-${suffix}`),
        registrationStartAt: new Date("2026-11-01T00:00:00+07:00"),
        eventStartAt: null,
        eventEndAt: null,
        resultAnnouncementAt: new Date("2027-01-20T00:00:00+07:00"),
        location: "online",
        locationCity: null,
      };
      const [firstRow, secondRow] = await cabangRowsInOrder(tx, draftId);
      expect(firstRow).toMatchObject({ ...firstValues, guidebookFileId: null });
      expect(secondRow).toMatchObject({
        registrationUrl: linkOf(`b-${suffix}`),
        guidebookUrl: null,
        guidebookFileId: null,
        registrationStartAt: new Date("2026-11-02T00:00:00+07:00"),
        eventStartAt: null,
        eventEndAt: null,
        resultAnnouncementAt: new Date("2027-01-25T00:00:00+07:00"),
        location: "offline",
        locationCity: "Bandung",
      });
      const prizes = await tx
        .select()
        .from(schema.competitionPrizes)
        .where(eq(schema.competitionPrizes.competitionId, draftId));
      expect(prizes).toHaveLength(2);
      expect(prizes).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            categoryId: firstRow?.id,
            title: "Juara 1",
            description: "Trofi",
          }),
          expect.objectContaining({
            categoryId: secondRow?.id,
            title: "Juara 2",
            description: "Piagam",
          }),
        ]),
      );
      const row = await competitionOf(tx, draftId);
      expect(row.cabangFieldsMovedAt).not.toBeNull();
      expect(row).toMatchObject(firstValues);
    });
  });

  it("takes the awards date as the result of a cabang that prints none", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageStockCase(suffix);
      const answer = answerOf(suffix, {
        lomba: { awarding_date: closeOn(27, 2, 2027) },
        cabang: [
          cabangOf(suffix, { competition_title: "A", result_date: closeOn(1, 2, 2027) }),
          cabangOf(suffix, { competition_title: "B" }),
        ],
      });
      state.create.mockResolvedValue(replyWithAnswer(answer));

      const draftId = recordedDraftIdOf(await runPost(tx, promoPostOf(suffix)));

      const rows = await cabangRowsInOrder(tx, draftId);
      expect(rows.map((entry) => entry.resultAnnouncementAt)).toEqual([
        new Date("2027-02-01T00:00:00+07:00"),
        new Date("2027-02-27T00:00:00+07:00"),
      ]);
      expect((await competitionOf(tx, draftId)).awardingAt).toBeNull();
    });
  });

  it("takes a promo link off the one cabang that carries it", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageStockCase(suffix);
      const answer = answerOf(suffix, {
        cabang: [
          cabangOf(suffix, {
            competition_title: "A",
            registration_link: "https://linktr.ee/infolomba",
          }),
          cabangOf(suffix, { competition_title: "B" }),
        ],
      });
      state.create.mockResolvedValue(replyWithAnswer(answer));

      const draftId = recordedDraftIdOf(await runPost(tx, promoPostOf(suffix)));

      const rows = await cabangRowsInOrder(tx, draftId);
      expect(rows.map((entry) => entry.registrationUrl)).toEqual([null, linkOf(suffix)]);
      const row = await competitionOf(tx, draftId);
      expect(row.workerMissingFields).toEqual(["categories.0.registrationUrl"]);
    });
  });

  it("keeps a sign-up link of another site whose path names a promo account", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageStockCase(suffix);
      const answer = answerOf(suffix, {
        cabang: [
          cabangOf(suffix, {
            competition_title: "A",
            registration_link: "https://himadkv.ac.id/infolomba",
          }),
          cabangOf(suffix, {
            competition_title: "B",
            registration_link: "https://www.instagram.com/infolomba/",
          }),
        ],
      });
      state.create.mockResolvedValue(replyWithAnswer(answer));

      const draftId = recordedDraftIdOf(await runPost(tx, promoPostOf(suffix)));

      const rows = await cabangRowsInOrder(tx, draftId);
      expect(rows.map((entry) => entry.registrationUrl)).toEqual([
        "https://himadkv.ac.id/infolomba",
        null,
      ]);
    });
  });

  it("keeps a sign-up link with a promo name on a host that is not shared, with a note and the site alone", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageStockCase(suffix);
      const link = "https://halamanlink.id/infolomba";
      const answer = answerOf(suffix, {
        cabang: [cabangOf(suffix, { registration_link: link })],
      });
      state.create.mockResolvedValue(replyWithAnswer(answer));

      const { row, cabang } = await runToDraft(tx, promoPostOf(suffix));

      expect(cabang?.registrationUrl).toBe(link);
      expect(row.organizerWebsiteUrl).toBe("https://halamanlink.id");
      expect(notesOf(row).notes).toContain("Tautan memuat nama akun promosi. Periksa dulu.");
    });
  });

  it.each([
    "https://himadkv.vercel.app/infolomba",
    "https://himadkv.wordpress.com/infolomba",
    "https://himadkv.blogspot.com/infolomba/daftar",
    "https://himadkv.vercel.app/user/infolomba",
  ])("keeps an organiser's page on a site builder, with a note: %s", async (link) => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageStockCase(suffix);
      const answer = answerOf(suffix, {
        cabang: [cabangOf(suffix, { registration_link: link })],
      });
      state.create.mockResolvedValue(replyWithAnswer(answer));

      const { row, cabang } = await runToDraft(tx, promoPostOf(suffix));

      expect(cabang?.registrationUrl).toBe(link);
      expect(notesOf(row).notes).toContain(PROMO_NAME_NOTE_TEXT);
      expect(notesOf(row).notes).not.toContain(REMOVED_PROMO_NOTE_TEXT);
    });
  });

  it("fills the organiser's own site beside a promo account's link page", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageWebsite(suffix);
      const caption = "Daftar: https://lombaesai.com/daftar\nInfo lain: bento.me/infolomba";

      const { row } = await runToDraft(tx, promoPostOf(suffix, { caption }));

      expect(row.organizerWebsiteUrl).toBe("https://lombaesai.com");
    });
  });

  it("fills no website from a disguised address that is also the sign-up link", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageStockCase(suffix);
      const address = "https://instagram.com\u2044p\u2044x.evil.com/";
      const answer = answerOf(suffix, {
        cabang: [cabangOf(suffix, { registration_link: address })],
      });
      state.create.mockResolvedValue(replyWithAnswer(answer));

      const post = promoPostOf(suffix, { caption: `Daftar: ${address}` });
      const { row } = await runToDraft(tx, post);

      expect(row.organizerWebsiteUrl).toBeNull();
    });
  });

  it("opens a draft in the year before its close when the sources differ on a date without a year", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageStockCase(suffix);
      const answer = answerOf(suffix, {
        cabang: [
          cabangOf(suffix, {
            registration_open: DATE_NOT_PRINTED,
            registration_close: closeOn(2, 1, 0),
          }),
        ],
        readingChecks: ["differ | registration_open | | poster: 0000-11-02 ; caption: 0000-11-03"],
      });
      state.create.mockResolvedValue(replyWithAnswer(answer));

      const draftId = recordedDraftIdOf(await runPost(tx, promoPostOf(suffix)));

      const [cabang] = await categoryRowsOf(tx, draftId);
      expect(cabang?.registrationStartAt).toEqual(new Date("2026-11-02T00:00:00+07:00"));
      expect(cabang?.registrationEndAt?.toISOString()).toBe("2027-01-02T16:59:00.000Z");
    });
  });

  it("leaves a shared website out of the draft and names it in the notes", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageWebsite(suffix, "linktr.ee/himadkv");

      const { row } = await runToDraft(tx, promoPostOf(suffix));

      expect(row.organizerWebsiteUrl).toBeNull();
      expect(notesOf(row).notes).toContain(
        "Tidak masuk ke draf: Situs penyelenggara: linktr.ee/himadkv",
      );
    });
  });

  it("puts a poster date on the cabang its line names", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageStockCase(suffix);
      const answer = answerOf(suffix, {
        cabang: [
          cabangOf(suffix, { competition_title: "A" }),
          cabangOf(suffix, { competition_title: "B" }),
        ],
        readingChecks: [
          "differ | registration_open | B | poster: 2026-12-02 ; caption: 2026-12-01",
        ],
      });
      state.create.mockResolvedValue(replyWithAnswer(answer));

      const draftId = recordedDraftIdOf(await runPost(tx, promoPostOf(suffix)));

      const rows = await cabangRowsInOrder(tx, draftId);
      expect(rows.map((entry) => entry.registrationStartAt)).toEqual([
        new Date("2026-12-01T00:00:00+07:00"),
        new Date("2026-12-02T00:00:00+07:00"),
      ]);
    });
  });

  it("a disputed event date of one cabang reaches no draft and no check", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageStockCase(suffix);
      const answer = answerOf(suffix, {
        cabang: [
          cabangOf(suffix, { competition_title: "A" }),
          cabangOf(suffix, {
            competition_title: "B",
            event_start: closeOn(5, 1, 2027),
            event_end: closeOn(10, 1, 2027),
          }),
        ],
        readingChecks: ["differ | event_end | B | poster: 2026-12-01 ; caption: 2027-01-10"],
      });
      state.create.mockResolvedValue(replyWithAnswer(answer));

      const draftId = recordedDraftIdOf(await runPost(tx, promoPostOf(suffix)));

      expect(await workerDraftsOf(tx)).toHaveLength(1);
      const [, second] = await cabangRowsInOrder(tx, draftId);
      expect(second?.eventStartAt).toBeNull();
      expect(second?.eventEndAt).toBeNull();
      const { checks } = notesOf(await competitionOf(tx, draftId));
      expect(checks).toEqual([]);
    });
  });

  it("an open now line of a closed cabang opens no other cabang", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageStockCase(suffix);
      const answer = answerOf(suffix, {
        cabang: [
          cabangOf(suffix, {
            competition_title: "A",
            registration_open: DATE_NOT_PRINTED,
            registration_close: closeOn(1, 12, 2026),
          }),
          cabangOf(suffix, { competition_title: "B", registration_open: DATE_NOT_PRINTED }),
        ],
        readingChecks: ["open_now | registration_open | A |"],
      });
      state.create.mockResolvedValue(replyWithAnswer(answer));

      const draftId = recordedDraftIdOf(await runPost(tx, promoPostOf(suffix)));

      const rows = await cabangRowsInOrder(tx, draftId);
      expect(rows.map((entry) => entry.title)).toEqual(["B"]);
      expect(rows[0]?.registrationStartAt).toBeNull();
      expect((await competitionOf(tx, draftId)).registrationStartAt).toBeNull();
    });
  });

  it("leaves out a cabang whose link belongs to a removed listing and says so", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageStockCase(suffix);
      await makeRemovedListing(tx, `Lomba Lain ${suffix}`, linkOf(`a-${suffix}`));
      const answer = answerOf(suffix, {
        cabang: [
          cabangOf(suffix, { competition_title: "A", registration_link: linkOf(`a-${suffix}`) }),
          cabangOf(suffix, { competition_title: "B", registration_link: linkOf(`b-${suffix}`) }),
        ],
        readingChecks: [
          "differ | fee | A | poster: 50000 ; caption: 75000",
          "differ | fee | B | poster: 60000 ; caption: 80000",
        ],
      });
      state.create.mockResolvedValue(replyWithAnswer(answer));

      const result = await runPost(tx, promoPostOf(suffix));

      expect(result).toMatchObject({ kind: "recorded", outcome: "below_bar_draft" });
      expect(await workerDraftsOf(tx)).toHaveLength(1);
      const draftId = recordedDraftIdOf(result);
      const row = await competitionOf(tx, draftId);
      expect(row.workerMissingFields).toEqual(["categories.0.feeState"]);
      const rows = await cabangRowsInOrder(tx, draftId);
      expect(rows.map((entry) => entry.title)).toEqual(["B"]);
      const { checks, notes } = notesOf(row);
      expect(checks).toEqual([
        expect.objectContaining({ field: "fee", cabangIndex: 0, cabangLabel: "B" }),
      ]);
      expect(notes).toEqual([NO_PRIZE_NOTE_TEXT, REMOVED_CABANG_A_NOTE]);
    });
  });

  it.each([
    ["beside one whose title begins with its title and a colon", "Esai", "Esai: Mahasiswa", "Esai"],
    ["whose title holds a character nobody sees", "Es\u200bai", "Poster", "Esai"],
  ])(
    "takes out the stages of a removed cabang %s, and no others",
    async (_, removed, staying, written) => {
      const suffix = freshPart();
      await inRollback(async (tx) => {
        stageStockCase(suffix);
        await makeRemovedListing(tx, `Lomba Lain ${suffix}`, linkOf(`a-${suffix}`));
        const answer = {
          ...answerOf(suffix, {
            cabang: [
              cabangOf(suffix, {
                competition_title: removed,
                registration_link: linkOf(`a-${suffix}`),
              }),
              cabangOf(suffix, {
                competition_title: staying,
                registration_link: linkOf(`b-${suffix}`),
              }),
            ],
          }),
          stages: [`Final | 2027-02-10 |  | ${written}`, `Penyisihan | 2027-02-11 |  | ${staying}`],
        };
        state.create.mockResolvedValue(replyWithAnswer(answer));

        const draftId = recordedDraftIdOf(await runPost(tx, promoPostOf(suffix)));

        const rows = await cabangRowsInOrder(tx, draftId);
        expect(rows.map((entry) => entry.title)).toEqual([staying]);
        const stages = await loadRepostStages(tx, draftId);
        expect(stages.map((stage) => stage.title)).toEqual([`${staying}: Penyisihan`]);
      });
    },
  );

  it("ends as a duplicate when every cabang has a removed link", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageStockCase(suffix);
      await makeRemovedListing(tx, `Lomba Lain A ${suffix}`, linkOf(`a-${suffix}`));
      const listingOfB = await makeRemovedListing(
        tx,
        `Lomba Lain B ${suffix}`,
        linkOf(`b-${suffix}`),
      );
      const answer = answerOf(suffix, {
        cabang: [
          cabangOf(suffix, { competition_title: "A", registration_link: linkOf(`a-${suffix}`) }),
          cabangOf(suffix, { competition_title: "B", registration_link: linkOf(`b-${suffix}`) }),
        ],
      });
      state.create.mockResolvedValue(replyWithAnswer(answer));
      const post = promoPostOf(suffix);

      const result = await runPost(tx, post);

      expect(result).toEqual({ kind: "recorded", outcome: "duplicate", draftId: null });
      expect((await seenRowOf(tx, post.id))?.duplicateOfId).toBe(listingOfB);
      expect(await workerDraftsOf(tx)).toHaveLength(0);
    });
  });

  it("finds the live listing through the link of any cabang", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageStockCase(suffix);
      const staffId = await seedStaff(tx);
      const archived = await makePublishedListing(
        tx,
        staffId,
        listingFieldsOf(suffix, {
          title: `Lomba Lain A ${suffix}`,
          registrationUrl: linkOf(`a-${suffix}`),
        }),
      );
      // Planted: no application path archives a competition.
      await tx
        .update(schema.competitions)
        .set({ status: "archived" })
        .where(eq(schema.competitions.id, archived.id));
      const live = await makePublishedListing(
        tx,
        staffId,
        listingFieldsOf(suffix, {
          title: `Lomba Lain B ${suffix}`,
          registrationUrl: linkOf(`b-${suffix}`),
        }),
      );
      const answer = answerOf(suffix, {
        cabang: [
          cabangOf(suffix, { competition_title: "A", registration_link: linkOf(`a-${suffix}`) }),
          cabangOf(suffix, { competition_title: "B", registration_link: linkOf(`b-${suffix}`) }),
        ],
      });
      state.create.mockResolvedValue(replyWithAnswer(answer));
      const post = promoPostOf(suffix);

      const result = await runPost(tx, post);

      expect(result).toEqual({ kind: "recorded", outcome: "duplicate", draftId: null });
      expect((await seenRowOf(tx, post.id))?.duplicateOfId).toBe(live.id);
    });
  });

  it("drafts every cabang when one of them is already listed", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageStockCase(suffix);
      const staffId = await seedStaff(tx);
      await makePublishedListing(
        tx,
        staffId,
        listingFieldsOf(suffix, {
          title: `Lomba Lain ${suffix}`,
          registrationUrl: linkOf(`a-${suffix}`),
        }),
      );
      const answer = answerOf(suffix, {
        cabang: [
          cabangOf(suffix, { competition_title: "A", registration_link: linkOf(`a-${suffix}`) }),
          cabangOf(suffix, { competition_title: "B", registration_link: linkOf(`b-${suffix}`) }),
        ],
      });
      state.create.mockResolvedValue(replyWithAnswer(answer));

      const draftId = recordedDraftIdOf(await runPost(tx, promoPostOf(suffix)));

      const rows = await cabangRowsInOrder(tx, draftId);
      expect(rows.map((entry) => entry.title)).toEqual(["A", "B"]);
      expect(notesOf(await competitionOf(tx, draftId)).notes).toEqual([NO_PRIZE_NOTE_TEXT]);
    });
  });

  it("attaches only the images the reading saw", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      const unreadable = { bytes: new Uint8Array([1, 2, 3]), contentType: "image/png" };
      const slides = [DOWNLOADED_PNG, unreadable, DOWNLOADED_PNG];
      state.create.mockResolvedValue(replyWithAnswer(answerOf(suffix)));
      state.downloadImage.mockImplementation(async (link: string) => {
        const index = [0, 1, 2].find((slide) => slideLinkOf(slide) === link);
        return index === undefined ? null : slides[index];
      });

      const draftId = recordedDraftIdOf(await runPost(tx, carouselOf(suffix, 3)));

      const sentBlocks = state.create.mock.calls[0]?.[0].messages[0].content;
      expect(sentBlocks.filter((block: { type: string }) => block.type === "image")).toHaveLength(
        2,
      );
      const images = await imageRowsOf(tx, draftId);
      expect(images).toHaveLength(2);
      expect([...state.storedObjects.values()].every((stored) => stored.sizeBytes > 3)).toBe(true);
    });
  });

  it("retries a post whose slides all failed to download", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      state.downloadImage.mockResolvedValue(null);
      state.create.mockResolvedValue(replyWithAnswer(answerOf(suffix)));
      const post = carouselOf(suffix, 2);

      const result = await runPost(tx, post);

      expect(result).toEqual({ kind: "recorded", outcome: "reading_failed", draftId: null });
      const seen = await seenRowOf(tx, post.id);
      expect(seen?.attempts).toBe(1);
      expect(seen?.modelCalls).toBe(0);
      expect(state.create).not.toHaveBeenCalled();
      expect(await callDayOf(tx, "2026-12-03")).toBeUndefined();
    });
  });

  it("a complete post lands with no missing fields", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageStockCase(suffix);
      const post = promoPostOf(suffix);

      const result = await runPost(tx, post);

      const draftId = recordedDraftIdOf(result);
      expect(result).toMatchObject({ outcome: "draft_created" });
      expect((await competitionOf(tx, draftId)).workerMissingFields).toBeNull();
      expect(await imageRowsOf(tx, draftId)).toHaveLength(1);
    });
  });

  it("a post without an audience lands below the bar", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageStockCase(suffix);
      state.create.mockResolvedValue(
        replyWithAnswer(answerOf(suffix, { cabang: [cabangOf(suffix, { audience: [] })] })),
      );
      const post = promoPostOf(suffix);

      const result = await runPost(tx, post);

      const draftId = recordedDraftIdOf(result);
      expect(result).toEqual({ kind: "recorded", outcome: "below_bar_draft", draftId });
      expect((await competitionOf(tx, draftId)).workerMissingFields).toEqual([
        "categories.0.audience",
      ]);
      expect((await seenRowOf(tx, post.id))?.outcome).toBe("below_bar_draft");
    });
  });

  it("stops the run on a refused key or a refused request without spending an attempt, and spends one on a timeout", async () => {
    const suffix = freshPart();
    const refusal = (status: number, type: string) =>
      Anthropic.APIError.generate(
        status,
        { type: "error", error: { type, message: "x" } },
        "x",
        new Headers(),
      );
    const cases = [
      { status: 401, type: "authentication_error", reason: "key_refused" },
      { status: 402, type: "billing_error", reason: "model_refused" },
    ];
    for (const refused of cases) {
      await inRollback(async (tx) => {
        stageStockCase(suffix);
        state.create.mockReset().mockRejectedValue(refusal(refused.status, refused.type));
        const post = promoPostOf(suffix);

        const result = await runPost(tx, post);

        expect(result).toEqual({ kind: "run_stopped", reason: refused.reason });
        const seen = await seenRowOf(tx, post.id);
        expect(seen?.outcome).toBe("reading_failed");
        expect(seen?.attempts).toBe(0);
        expect(seen?.modelCalls).toBe(0);
      });
    }
    await inRollback(async (tx) => {
      stageStockCase(suffix);
      state.create.mockReset().mockRejectedValue(new Anthropic.APIConnectionTimeoutError());
      const post = promoPostOf(suffix);

      const first = await runPost(tx, post);

      expect(first).toEqual({ kind: "recorded", outcome: "reading_failed", draftId: null });
      expect((await seenRowOf(tx, post.id))?.attempts).toBe(1);
      await runPost(tx, post);
      await runPost(tx, post);
      expect((await seenRowOf(tx, post.id))?.attempts).toBe(3);
      expect(state.create).toHaveBeenCalledTimes(3);
      const fourth = await runPost(tx, post);
      expect(fourth).toEqual({ kind: "already_claimed" });
      expect(state.create).toHaveBeenCalledTimes(3);
    });
  });

  it("stops at the cap with no request sent and the claim released", async () => {
    const suffix = freshPart();
    // Planted: the call counter has no other writer than the reservation under test.
    const plantCallDay = (tx: Database, calls: number) =>
      tx.insert(schema.instagramWorkerCallDays).values({ wibDate: "2026-12-03", calls });
    await inRollback(async (tx) => {
      stageStockCase(suffix);
      await plantCallDay(tx, 100);
      const post = promoPostOf(suffix);

      const result = await runPost(tx, post);

      expect(result).toEqual({ kind: "cap_reached" });
      expect(state.create).not.toHaveBeenCalled();
      expect(await seenRowOf(tx, post.id)).toBeUndefined();
      expect((await callDayOf(tx, "2026-12-03"))?.calls).toBe(100);
    });
    await inRollback(async (tx) => {
      stageStockCase(suffix);
      await plantCallDay(tx, 99);

      const result = await runPost(tx, promoPostOf(suffix));

      expect(result).toMatchObject({ outcome: "draft_created" });
      expect((await callDayOf(tx, "2026-12-03"))?.calls).toBe(100);
    });
  });

  it("a second run of the same post reads nothing and makes no second draft", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageStockCase(suffix);
      const post = promoPostOf(suffix);

      const first = await runPost(tx, post);
      const second = await runPost(tx, post);

      expect(first).toMatchObject({ outcome: "draft_created" });
      expect(second).toEqual({ kind: "already_claimed" });
      expect(state.create).toHaveBeenCalledTimes(1);
      const drafts = await workerDraftsOf(tx);
      expect(drafts.filter((row) => row.title === judulOf(suffix))).toHaveLength(1);
    });
  });

  it("reads once more a claim older than 4 hours, and not one of 3 hours", async () => {
    const suffix = freshPart();
    const claimedHoursBefore = (tx: Database, post: InstagramMedia, hours: number) =>
      claimInstagramPost(
        tx,
        { postId: post.id, account: "infolomba", permalink: post.permalink },
        new Date(NOW.getTime() - hours * 60 * 60 * 1000),
      );
    await inRollback(async (tx) => {
      stageStockCase(suffix);
      const post = promoPostOf(suffix);
      await claimedHoursBefore(tx, post, 5);

      const first = await runPost(tx, post);
      const second = await runPost(tx, post);

      expect(first).toMatchObject({ outcome: "draft_created" });
      expect(second).toEqual({ kind: "already_claimed" });
    });
    state.create.mockClear();
    await inRollback(async (tx) => {
      stageStockCase(suffix);
      const post = promoPostOf(suffix);
      await claimedHoursBefore(tx, post, 3);

      const result = await runPost(tx, post);

      expect(result).toEqual({ kind: "already_claimed" });
      expect(state.create).not.toHaveBeenCalled();
    });
  });

  it("stops the run when the worker account is suspended, without spending an attempt", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageStockCase(suffix);
      await tx.update(schema.users).set({ suspendedAt: NOW }).where(eq(schema.users.id, WORKER));
      const post = promoPostOf(suffix);

      const result = await runPost(tx, post);

      expect(result).toEqual({ kind: "run_stopped", reason: "actor_refused" });
      const seen = await seenRowOf(tx, post.id);
      expect(seen?.outcome).toBe("reading_failed");
      expect(seen?.attempts).toBe(0);
      expect(await workerDraftsOf(tx)).toHaveLength(0);
    });
  });

  it("a staff draft keeps the worker columns empty, and a worker draft writes them in its own insert with its audit row", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      const staffId = await seedStaff(tx);

      const staffDraft = await createStaffRepostDraft(staffId, { title: judulOf(suffix) }, tx, NOW);
      const workerDraft = await createStaffRepostDraft(
        WORKER,
        { title: judulOf(suffix) },
        tx,
        NOW,
        {
          repostOrigin: "instagram_worker",
          possibleDuplicateOfId: null,
          workerReviewNotes: { checks: [], notes: [SOURCE_POST_NOTE] },
          organizerInstagramHandle: "himpunanuji",
        },
      );

      const staffRow = await competitionOf(tx, staffDraft.id);
      expect(staffRow.repostOrigin).toBeNull();
      expect(staffRow.possibleDuplicateOfId).toBeNull();
      expect(staffRow.workerReviewNotes).toBeNull();
      expect(staffRow.organizerInstagramHandle).toBeNull();
      const workerRow = await competitionOf(tx, workerDraft.id);
      expect(workerRow.repostOrigin).toBe("instagram_worker");
      expect(workerRow.possibleDuplicateOfId).toBeNull();
      expect(workerRow.workerReviewNotes).toEqual({
        checks: [],
        notes: [SOURCE_POST_NOTE],
      });
      expect(workerRow.organizerInstagramHandle).toBe("himpunanuji");
      const audit = await operatorAuditRowsOf(tx, workerDraft.id);
      const created = audit.filter((entry) => entry.eventType === REPOST_AUDIT_EVENTS.created);
      expect(created).toHaveLength(1);
      expect(created[0]?.actorUserId).toBe(WORKER);
    });
  });

  it("marks an image-only post whose image cannot be downloaded as failed with an attempt, and retires it after 3 tries with no call", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageStockCase(suffix);
      state.downloadImage.mockResolvedValue(null);
      const post = promoPostOf(suffix, { caption: "" });

      const first = await runPost(tx, post);

      expect(first).toEqual({ kind: "recorded", outcome: "reading_failed", draftId: null });
      const seen = await seenRowOf(tx, post.id);
      expect(seen?.outcome).toBe("reading_failed");
      expect(seen?.attempts).toBe(1);
      expect(seen?.modelCalls).toBe(0);
      expect(await callDayOf(tx, "2026-12-03")).toBeUndefined();
      await runPost(tx, post);
      await runPost(tx, post);
      expect((await seenRowOf(tx, post.id))?.attempts).toBe(3);
      const fourth = await runPost(tx, post);
      expect(fourth).toEqual({ kind: "already_claimed" });
      expect(state.create).not.toHaveBeenCalled();
      expect(await workerDraftsOf(tx)).toHaveLength(0);
    });
  });

  it("reads an image-only post on the next run once its image downloads", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageStockCase(suffix);
      state.downloadImage.mockResolvedValueOnce(null);
      const post = promoPostOf(suffix, { caption: "" });

      const first = await runPost(tx, post);

      expect(first).toMatchObject({ outcome: "reading_failed" });
      expect((await seenRowOf(tx, post.id))?.attempts).toBe(1);
      state.downloadImage.mockResolvedValue(DOWNLOADED_PNG);
      const second = await runPost(tx, post);

      recordedDraftIdOf(second);
      expect((await seenRowOf(tx, post.id))?.outcome).toBe("draft_created");
      expect(state.create).toHaveBeenCalledTimes(1);
    });
  });

  it("stops the run on a request refused with 400 and spends an attempt, so the post retires after 3 tries", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageStockCase(suffix);
      const refusal = Anthropic.APIError.generate(
        400,
        { type: "error", error: { type: "invalid_request_error", message: "x" } },
        "x",
        new Headers(),
      );
      state.create.mockReset().mockRejectedValue(refusal);
      const post = promoPostOf(suffix);

      const first = await runPost(tx, post);

      expect(first).toEqual({ kind: "run_stopped", reason: "model_refused" });
      const seen = await seenRowOf(tx, post.id);
      expect(seen?.outcome).toBe("reading_failed");
      expect(seen?.attempts).toBe(1);
      expect(seen?.modelCalls).toBe(0);
      const second = await runPost(tx, post);
      const third = await runPost(tx, post);
      expect(second).toEqual({ kind: "run_stopped", reason: "model_refused" });
      expect(third).toEqual({ kind: "run_stopped", reason: "model_refused" });
      expect((await seenRowOf(tx, post.id))?.attempts).toBe(3);
      const fourth = await runPost(tx, post);
      expect(fourth).toEqual({ kind: "already_claimed" });
      expect(state.create).toHaveBeenCalledTimes(3);
      expect((await callDayOf(tx, "2026-12-03"))?.calls).toBe(3);
    });
  });

  it("keeps the images key and removes the stored object when no image attaches", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageStockCase(suffix);
      state.refusesStoredObjects = true;
      const post = promoPostOf(suffix);

      const result = await runPost(tx, post);

      const draftId = recordedDraftIdOf(result);
      expect(result).toEqual({ kind: "recorded", outcome: "below_bar_draft", draftId });
      expect((await seenRowOf(tx, post.id))?.outcome).toBe("below_bar_draft");
      expect(await imageRowsOf(tx, draftId)).toHaveLength(0);
      expect(state.deleteObject).toHaveBeenCalledTimes(1);
      const deletedKey = state.deleteObject.mock.calls[0]?.[0] as string;
      expect(deletedKey.startsWith(competitionImageKeyPrefix(draftId))).toBe(true);
      expect(state.storedObjects.size).toBe(0);
      const row = await competitionOf(tx, draftId);
      expect(row.workerMissingFields).toEqual(["images"]);
      expect(notesOf(row).notes).toEqual([NO_PRIZE_NOTE_TEXT]);
      expect(row.sourceAccount).toBe("@himpunanuji");
      expect(row.originalPostUrl).toBe(post.permalink);
      const audit = await operatorAuditRowsOf(tx, draftId);
      expect(audit.some((entry) => entry.eventType === REPOST_AUDIT_EVENTS.imageAttached)).toBe(
        false,
      );
      expect(audit.some((entry) => entry.eventType === REPOST_AUDIT_EVENTS.updated)).toBe(false);
      expect(loggerSpies.warn).toHaveBeenCalledWith(
        "instagram.worker.poster-attach-failed",
        expect.objectContaining({ draftId }),
      );
    });
    state.deleteObject.mockClear();
    await inRollback(async (tx) => {
      stageStockCase(suffix);
      state.failsPut = true;

      const result = await runPost(tx, promoPostOf(suffix));

      const draftId = recordedDraftIdOf(result);
      expect(result).toMatchObject({ outcome: "below_bar_draft" });
      expect(state.deleteObject).not.toHaveBeenCalled();
      expect((await competitionOf(tx, draftId)).workerMissingFields).toEqual(["images"]);
    });
  });

  it("leaves the registration link out and keeps the poster's other values when the poster's link is not a web link", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageStockCase(suffix);
      const differing = answerOf(suffix, {
        readingChecks: [
          `differ | registration_link | | poster: ms-msdt://lomba.example/x ; caption: ${linkOf(suffix)}`,
          "differ | registration_close | | poster: 2026-12-22 ; caption: 2026-12-20",
        ],
      });
      state.create.mockReset().mockResolvedValueOnce(replyWithAnswer(differing));

      const draftId = recordedDraftIdOf(await runPost(tx, promoPostOf(suffix)));

      const row = await competitionOf(tx, draftId);
      expect(row.registrationUrl).toBeNull();
      expect(row.registrationEndAt?.toISOString()).toBe("2026-12-22T16:59:00.000Z");
      const { checks } = notesOf(row);
      const linkCheck = checks.find((check) => check.field === "registration_link");
      expect(linkCheck).toMatchObject({
        field: "registration_link",
        reason: "sources_differ",
        candidates: [
          { source: "poster", value: "ms-msdt://lomba.example/x" },
          { source: "caption", value: linkOf(suffix) },
        ],
      });
    });
  });

  it("records a link duplicate with no target when the link's holder is not a live listing", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageStockCase(suffix);
      const staffId = await seedStaff(tx);
      const listing = await makePublishedListing(
        tx,
        staffId,
        listingFieldsOf(suffix, { title: `Lomba Lain ${suffix}`, registrationUrl: linkOf(suffix) }),
      );
      // Planted: no application path archives a competition.
      await tx
        .update(schema.competitions)
        .set({ status: "archived" })
        .where(eq(schema.competitions.id, listing.id));
      const post = promoPostOf(suffix);

      const result = await runPost(tx, post);

      expect(result).toEqual({ kind: "recorded", outcome: "duplicate", draftId: null });
      expect((await seenRowOf(tx, post.id))?.duplicateOfId).toBeNull();
      expect(await workerDraftsOf(tx)).toHaveLength(0);
    });
  });

  // ── A post that is no lomba ──────────────────────────────────────────────────────────────────

  it("makes no draft for a post the reader says is no lomba", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageStockCase(suffix);
      state.create.mockResolvedValue(replyWithCheckLine(suffix, "not_lomba | | | no_entry"));
      const post = promoPostOf(suffix);

      const result = await runPost(tx, post);

      expect(result).toEqual({ kind: "recorded", outcome: "not_lomba", draftId: null });
      const seen = await seenRowOf(tx, post.id);
      expect(seen?.outcome).toBe("not_lomba");
      expect(seen?.draftId).toBeNull();
      expect(seen?.attempts).toBe(0);
      expect(seen?.modelCalls).toBe(2);
      expect(await workerDraftsOf(tx)).toHaveLength(0);
      expect(state.storedObjects.size).toBe(0);
      expect(loggerSpies.info).toHaveBeenCalledWith("instagram.worker.not_lomba", {
        postId: post.id,
        reason: "no_entry",
      });
    });
  });

  it("counts a post that is both closed and no lomba as no lomba", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageStockCase(suffix);
      const closedAndNoLomba = answerOf(suffix, {
        cabang: [
          cabangOf(suffix, {
            competition_title: "A",
            registration_open: DATE_NOT_PRINTED,
            registration_close: closeOn(30, 11, 2026),
          }),
          cabangOf(suffix, {
            competition_title: "B",
            registration_open: DATE_NOT_PRINTED,
            registration_close: closeOn(1, 12, 2026),
          }),
        ],
        readingChecks: ["not_lomba | | | no_entry"],
      });
      state.create.mockResolvedValue(replyWithAnswer(closedAndNoLomba));
      const post = promoPostOf(suffix);

      const result = await runPost(tx, post);

      expect(result).toEqual({ kind: "recorded", outcome: "not_lomba", draftId: null });
      expect((await seenRowOf(tx, post.id))?.outcome).toBe("not_lomba");
      expect(await workerDraftsOf(tx)).toHaveLength(0);
    });
  });

  it("makes a draft when the not_lomba line names a cabang", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageStockCase(suffix);
      state.create.mockResolvedValue(
        replyWithCheckLine(suffix, "not_lomba | | Cabang Olimpiade | no_prize"),
      );

      const result = await runPost(tx, promoPostOf(suffix));

      expect(result).toMatchObject({ outcome: "draft_created" });
      const drafts = await workerDraftsOf(tx);
      expect(drafts.filter((row) => row.title === judulOf(suffix))).toHaveLength(1);
    });
  });

  it("marks a post failed when the reason of its not_lomba line is none of the four", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageStockCase(suffix);
      state.create.mockResolvedValue(replyWithCheckLine(suffix, "not_lomba | | | none"));
      const post = promoPostOf(suffix);

      const result = await runPost(tx, post);

      await expectEndedAsReadingFailed(tx, post, result);
      expect(loggerSpies.warn).toHaveBeenCalledWith("instagram.worker.not_lomba_unsettled", {
        postId: post.id,
        cause: "unreadable_reason",
      });
    });
  });

  it("takes no not_lomba verdict from a post the reader did not see in full", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageSlides([DOWNLOADED_PNG]);
      state.create.mockResolvedValue(replyWithCheckLine(suffix, "not_lomba | | | no_entry"));
      const post = carouselOf(suffix, 2);

      const result = await runPost(tx, post);

      await expectEndedAsReadingFailed(tx, post, result);
      const infoMessages = loggerSpies.info.mock.calls.map(([message]) => message);
      expect(infoMessages).not.toContain("instagram.worker.not_lomba");
    });
  });

  const expectNoVerdictForUnseenImages = async (
    tx: Database,
    post: InstagramMedia,
  ): Promise<void> => {
    state.create.mockResolvedValue(replyWithCheckLine(freshPart(), "not_lomba | | | no_entry"));

    const result = await runPost(tx, post);

    await expectEndedAsReadingFailed(tx, post, result);
    const infoMessages = loggerSpies.info.mock.calls.map(([message]) => message);
    expect(infoMessages).not.toContain("instagram.worker.not_lomba");
    expect(loggerSpies.warn).toHaveBeenCalledWith("instagram.worker.not_lomba_unsettled", {
      postId: post.id,
      cause: "images_not_seen",
    });
  };

  it("takes no not_lomba verdict from a post whose picture came without a link", async () => {
    await inRollback(async (tx) => {
      await expectNoVerdictForUnseenImages(tx, unlinkedPostOf(freshPart()));
    });
    await inRollback(async (tx) => {
      stageSlides([DOWNLOADED_PNG]);
      const carousel = { ...carouselOf(freshPart(), 1), imageCount: 2 };

      await expectNoVerdictForUnseenImages(tx, carousel);
    });
  });

  it("takes no not_lomba verdict when a downloaded picture was not sent to the reader", async () => {
    await inRollback(async (tx) => {
      const unreadable = { bytes: new Uint8Array([1, 2, 3]), contentType: "image/png" };
      stageSlides([DOWNLOADED_PNG, unreadable]);

      await expectNoVerdictForUnseenImages(tx, carouselOf(freshPart(), 2));
    });
  });

  it("still makes a draft of a lomba whose picture came without a link", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageStockCase(suffix);

      const result = await runPost(tx, unlinkedPostOf(suffix));

      // A draft with no attached image misses its poster.
      expect(result).toMatchObject({ outcome: "below_bar_draft" });
      const drafts = await workerDraftsOf(tx);
      expect(drafts.filter((row) => row.title === judulOf(suffix))).toHaveLength(1);
    });
  });

  it("ends a carousel the reader saw in full as not_lomba", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageSlides(await twoDifferentSlides());
      state.create.mockResolvedValue(replyWithCheckLine(suffix, "not_lomba | | | no_entry"));
      const post = carouselOf(suffix, 2);

      const result = await runPost(tx, post);

      expect(result).toEqual({ kind: "recorded", outcome: "not_lomba", draftId: null });
      expect((await seenRowOf(tx, post.id))?.outcome).toBe("not_lomba");
      expect(await workerDraftsOf(tx)).toHaveLength(0);
    });
  });

  // ── The link of the post ─────────────────────────────────────────────────────────────────────

  it("stores the address of the read post as the source post link", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageStockCase(suffix);
      const post = promoPostOf(suffix);

      const draftId = recordedDraftIdOf(await runPost(tx, post));

      expect((await competitionOf(tx, draftId)).originalPostUrl).toBe(post.permalink);
    });
  });

  it("leaves the source post link empty when the post has no address", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageStockCase(suffix);
      const post = promoPostOf(suffix, { permalink: null });

      const draftId = recordedDraftIdOf(await runPost(tx, post));

      expect((await competitionOf(tx, draftId)).originalPostUrl).toBeNull();
    });
  });

  it("stores the post's link on its seen row only when it is an https link of instagram.com", async () => {
    const cases = [
      { permalink: INSTAGRAM_LINK, stored: INSTAGRAM_LINK },
      { permalink: "https://instagram.com/p/UJI1/", stored: "https://instagram.com/p/UJI1/" },
      { permalink: "https:www.instagram.com/p/UJI1/", stored: "https://www.instagram.com/p/UJI1/" },
      { permalink: "http://www.instagram.com/p/UJI1/", stored: null },
      { permalink: "https://m.instagram.com/p/UJI1/", stored: null },
      { permalink: "https://evilinstagram.com/p/UJI1/", stored: null },
      { permalink: "https://www.instagram.com.example.test/p/UJI1/", stored: null },
      { permalink: "bukan tautan", stored: null },
      { permalink: null, stored: null },
    ];
    for (const { permalink, stored } of cases) {
      const suffix = freshPart();
      await inRollback(async (tx) => {
        stageStockCase(suffix);
        const post = promoPostOf(suffix, { permalink });

        await runPost(tx, post);

        expect((await seenRowOf(tx, post.id))?.permalink).toBe(stored);
      });
    }
  });

  it("does not store a link of another host when it takes a claim back", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageStockCase(suffix);
      const post = promoPostOf(suffix, { permalink: null });
      await failFirstRun(tx, post);

      const second = await runPost(tx, { ...post, permalink: FOREIGN_LINK });

      expect(second).toMatchObject({ outcome: "draft_created" });
      expect((await seenRowOf(tx, post.id))?.permalink).toBeNull();
    });
  });

  it("keeps the stored link when it takes a claim back with none, and writes a new one", async () => {
    const newerLink = "https://www.instagram.com/p/UJI2/";
    const cases = [
      { secondPermalink: null, stored: INSTAGRAM_LINK },
      { secondPermalink: newerLink, stored: newerLink },
    ];
    for (const { secondPermalink, stored } of cases) {
      const suffix = freshPart();
      await inRollback(async (tx) => {
        stageStockCase(suffix);
        const post = promoPostOf(suffix, { permalink: INSTAGRAM_LINK });
        await failFirstRun(tx, post);
        expect((await seenRowOf(tx, post.id))?.permalink).toBe(INSTAGRAM_LINK);

        const second = await runPost(tx, { ...post, permalink: secondPermalink });

        expect(second).toMatchObject({ outcome: "draft_created" });
        expect((await seenRowOf(tx, post.id))?.permalink).toBe(stored);
      });
    }
  });

  it("rethrows a claim the database refuses without the statement's parameters", async () => {
    const suffix = freshPart();
    const secretPath = `/p/NUL${suffix}`;
    await inRollback(async (tx) => {
      stageStockCase(suffix);
      // Postgres refuses a NUL character in a text value, so the claim statement itself fails.
      const post = promoPostOf(suffix, {
        id: `${freshPostId()}\u0000`,
        permalink: `https://www.instagram.com${secretPath}/`,
      });

      const thrown = await runPost(tx, post).then(
        () => null,
        (error: unknown) => error,
      );

      expect(thrown).toBeInstanceOf(Error);
      const error = thrown as Error;
      expect(error.message).toBe(`The claim of Instagram post ${post.id} failed (22021)`);
      expect(error.message).not.toContain(secretPath);
      expect(error.cause).toBeUndefined();
      expect(state.create).not.toHaveBeenCalled();
      expect(loggedText()).not.toContain(secretPath);
    });
  });

  it("claims a post whose link holds a NUL character", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageStockCase(suffix);
      const post = promoPostOf(suffix, {
        permalink: `https://www.instagram.com/p/NUL${suffix}\u0000/`,
      });

      const result = await runPost(tx, post);

      expect(result).toMatchObject({ outcome: "draft_created" });
      const stored = (await seenRowOf(tx, post.id))?.permalink;
      expect(stored).toContain("%00");
      expect(stored).not.toContain("\u0000");
    });
  });

  // A listing of another title, so only its post address ties the read post to it.
  const inputAtPostLink = (suffix: string, originalPostUrl: string) => {
    const fields = listingFieldsOf(suffix, { title: `Lomba Lain ${suffix}` });
    return { ...completeInputOf(fields), originalPostUrl };
  };

  const publishManualRepostAtPostLink = async (
    tx: Database,
    suffix: string,
    originalPostUrl: string,
  ): Promise<string> => {
    // Any account with a confirmed address may post a manual repost.
    const poster = { userId: await seedStaff(tx), role: "platform_ops" };
    const input = inputAtPostLink(suffix, originalPostUrl);
    const draft = await createManualRepostDraft(poster, input, null, tx, NOW);
    const listing = await publishManualRepost(poster, draft.id, tx, NOW);
    return listing.id;
  };

  it("a post whose address a live listing holds ends as a duplicate of it", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageStockCase(suffix);
      const post = promoPostOf(suffix);
      const listingId = await publishManualRepostAtPostLink(tx, suffix, post.permalink!);

      const result = await runPost(tx, post);

      expect(result).toEqual({ kind: "recorded", outcome: "duplicate", draftId: null });
      expect((await seenRowOf(tx, post.id))?.duplicateOfId).toBe(listingId);
      expect(await workerDraftsOf(tx)).toHaveLength(0);
    });
  });

  it("a removed listing that holds the post address keeps the post out", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageStockCase(suffix);
      const post = promoPostOf(suffix);
      const staffId = await seedStaff(tx);
      const input = inputAtPostLink(suffix, post.permalink!);
      const draft = await createStaffRepostDraft(staffId, input, tx, NOW);
      const listing = await publishStaffRepost(staffId, draft.id, tx, NOW);
      // Planted: the organiser's request is filed through a public route this test does not stage.
      // While it is open, a staff takedown keeps the listing's links held.
      await tx.insert(schema.repostTakedownRequests).values({
        competitionId: listing.id,
        requesterEmail: "penyelenggara@example.test",
        reason: "Mohon diturunkan",
        scope: "whole_listing",
        status: "open",
      });
      await takedownRepostAsStaff(staffId, listing.id, "Diturunkan staf", tx, NOW);

      const result = await runPost(tx, post);

      expect(result).toEqual({ kind: "recorded", outcome: "duplicate", draftId: null });
      expect((await seenRowOf(tx, post.id))?.duplicateOfId).toBe(listing.id);
      expect(await workerDraftsOf(tx)).toHaveLength(0);
    });
  });

  it("a database error names no post address", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageStockCase(suffix);
      state.refusesDraftWrite = true;
      const post = promoPostOf(suffix);

      const thrown = await runPost(tx, post).then(
        () => null,
        (error: unknown) => error,
      );

      expect(thrown).toBeInstanceOf(Error);
      const error = thrown as Error;
      const everything = `${error.message} ${JSON.stringify(error)}`;
      expect(everything).not.toContain(post.permalink);
      expect(everything).not.toContain(repostLinkKey(post.permalink!));
      expect(error.message).toBe(`The reading of Instagram post ${post.id} failed (22P02)`);
      expect(error.cause).toBeUndefined();
      expect((await seenRowOf(tx, post.id))?.outcome).toBe("reading_failed");
    });
  });

  it("a failed failure mark names the code of the first error too", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageStockCase(suffix);
      state.refusesDraftWrite = true;
      const post = promoPostOf(suffix);
      // Planted: the count of model calls is full, so the mark that adds this run's call is refused.
      await tx.insert(schema.instagramSeenPosts).values({
        postId: post.id,
        account: "akun_uji",
        outcome: "reading_failed",
        attempts: 1,
        modelCalls: 32767,
      });

      const thrown = await runPost(tx, post).then(
        () => null,
        (error: unknown) => error,
      );

      expect(thrown).toBeInstanceOf(Error);
      const error = thrown as Error;
      expect(error.message).toBe(
        `The failure mark of Instagram post ${post.id} failed (22003), after the reading failed (22P02)`,
      );
      expect(`${error.message} ${JSON.stringify(error)}`).not.toContain(post.permalink);
      expect(error.cause).toBeUndefined();
    });
  });

  it("a NUL and half of a character in the organizer's name, website, account and a document line end in a draft", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageStockCase(suffix);
      const half = "\ud800";
      const answer = answerOf(suffix, {
        lomba: {
          organizer_name: `Himpunan\u0000Uji${half}`,
          organizer_website: `himpunan\u0000uji${half}.example`,
          source_account: `@akun\u0000uji${half}`,
          guidebooks: [`Buku\u0000pan${half}duan | https://lomba.example/panduan-${suffix}`],
        },
      });
      state.create.mockResolvedValue(replyWithAnswer(answer));

      const result = await runPost(tx, promoPostOf(suffix));

      const draft = await competitionOf(tx, recordedDraftIdOf(result));
      expect(draft.organizerDisplayName).toBe("Himpunan Uji");
    });
  });

  it("a database error names the constraint that refused the statement", async () => {
    await inRollback(async (tx) => {
      const refused = await tx
        .insert(schema.instagramWorkerCallDays)
        .values({ wibDate: "2000-01-01", calls: 101 })
        .then(
          () => null,
          (error: unknown) => error,
        );

      const restated = instagramPostDatabaseError("reading", "123", refused);

      expect(restated.message).toBe(
        "The reading of Instagram post 123 failed (23514, instagram_worker_call_days_calls_chk)",
      );
    });
  });

  it("gives the staff page the link of the post a draft was read from", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageStockCase(suffix);
      const post = promoPostOf(suffix);
      const draftId = recordedDraftIdOf(await runPost(tx, post));

      expect(await readSourcePostLinkOfDraft(draftId)).toBe(post.permalink);
      expect(await readSourcePostLinkOfDraft(randomUUID())).toBeNull();
    });
  });

  it("gives no link for a stored address that is not an https link of instagram.com", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageStockCase(suffix);
      const post = promoPostOf(suffix);
      const draftId = recordedDraftIdOf(await runPost(tx, post));
      // Planted: no production path stores a link of another host or clears a stored one.
      const plantPermalink = (permalink: string | null) =>
        tx
          .update(schema.instagramSeenPosts)
          .set({ permalink })
          .where(eq(schema.instagramSeenPosts.postId, post.id));

      await plantPermalink(FOREIGN_LINK);
      expect(await readSourcePostLinkOfDraft(draftId)).toBeNull();
      await plantPermalink(null);
      expect(await readSourcePostLinkOfDraft(draftId)).toBeNull();
    });
  });

  it("a comment on the post gives the address of the post as the link, and the draft is ready", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageWays(suffix, "this_post", "Komentar di postingan ini.");
      const post = promoPostOf(suffix);

      const { result, row, cabang } = await runToDraft(tx, post);

      expect(result).toMatchObject({ outcome: "draft_created" });
      expect(cabang?.registrationUrl).toBe(post.permalink);
      expect(cabang?.registrationInstructions).toBe("Komentar di postingan ini.");
      expect(row.workerMissingFields).toBeNull();
      expect(notesOf(row).notes).toEqual([NO_PRIZE_NOTE_TEXT]);
    });
  });

  it("conditions alone store no text and leave the draft incomplete, and staff see them in the notes", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageWays(suffix, "not_stated", "Follow @himpunanuji dan tag 3 teman.");

      const { result, row, cabang } = await runToDraft(tx, promoPostOf(suffix));

      expect(result).toMatchObject({ outcome: "below_bar_draft" });
      expect(cabang?.registrationInstructions).toBeNull();
      expect(cabang?.registrationUrl).toBeNull();
      expect(row.workerMissingFields).toEqual(MISSING_LINK);
      expect(notesOf(row).notes).toEqual([
        NO_PRIZE_NOTE_TEXT,
        "Cara mendaftar belum jelas. Kata AI: Follow @himpunanuji dan tag 3 teman.",
      ]);
    });
  });

  it("an email way stores the text and the draft is ready", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageWays(suffix, "email", "Kirim berkas ke panitia@himpunan.test.");

      const { result, row, cabang } = await runToDraft(tx, promoPostOf(suffix));

      expect(result).toMatchObject({ outcome: "draft_created" });
      expect(cabang?.registrationInstructions).toBe("Kirim berkas ke panitia@himpunan.test.");
      expect(cabang?.registrationUrl).toBeNull();
      expect(row.workerMissingFields).toBeNull();
      expect(notesOf(row).notes).toEqual([NO_PRIZE_NOTE_TEXT]);
    });
  });

  it("one QR code on the poster fills the link and leaves the note", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageWays(suffix, "qr_code", "", ["qr_only | registration_link | |"]);
      state.downloadImage.mockResolvedValue(await qrImageOf(linkOf(`qr-${suffix}`)));

      const { result, row, cabang } = await runToDraft(tx, promoPostOf(suffix));

      expect(result).toMatchObject({ outcome: "draft_created" });
      expect(cabang?.registrationUrl).toBe(linkOf(`qr-${suffix}`));
      expect(row.workerMissingFields).toBeNull();
      expect(notesOf(row)).toEqual({ checks: [], notes: [NO_PRIZE_NOTE_TEXT, QR_LINK_NOTE_TEXT] });
    });
  });

  it("a QR code wins over a chat, and the next way gives the link when no code is found", async () => {
    const [first, second] = [freshPart(), freshPart()];
    await inRollback(async (tx) => {
      stageWays(first, "qr_code;whatsapp 0812-3456-7890");
      state.downloadImage.mockResolvedValue(await qrImageOf(linkOf(`qr-${first}`)));
      const withCode = await runToDraft(tx, promoPostOf(first));
      stageWays(second, "qr_code;whatsapp 0812-9999-0000");
      const withoutCode = await runToDraft(tx, promoPostOf(second));

      expect(withCode.cabang?.registrationUrl).toBe(linkOf(`qr-${first}`));
      expect(notesOf(withCode.row).notes).toEqual([NO_PRIZE_NOTE_TEXT, QR_LINK_NOTE_TEXT]);
      expect(withoutCode.cabang?.registrationUrl).toBe("https://wa.me/6281299990000");
      expect(notesOf(withoutCode.row).notes).toEqual([
        NO_PRIZE_NOTE_TEXT,
        QR_UNREAD_NOTE_TEXT,
        NUMBER_LINK_NOTE_TEXT,
      ]);
    });
  });

  it("a QR code nobody could read leaves a note", async () => {
    const [filled, empty, promo, pair, disputed] = [
      freshPart(),
      freshPart(),
      freshPart(),
      freshPart(),
      freshPart(),
    ];
    await inRollback(async (tx) => {
      const runAnswer = (suffix: string, answer: ReturnType<typeof answerOf>) => {
        state.downloadImage.mockResolvedValue(DOWNLOADED_PNG);
        state.create.mockResolvedValue(replyWithAnswer(answer));
        return runToDraft(tx, promoPostOf(suffix));
      };
      const codeOnly = { registration_link: "", registration_ways: "qr_code" };

      stageWays(filled, "qr_code;whatsapp 0812-3456-7890");
      const withLowerWay = await runToDraft(tx, promoPostOf(filled));
      stageWays(empty, "qr_code");
      const withoutLink = await runToDraft(tx, promoPostOf(empty));
      const besidePromoLink = await runAnswer(
        promo,
        answerOf(promo, {
          cabang: [
            cabangOf(promo, {
              ...codeOnly,
              registration_link: "https://linktr.ee/infolomba",
            }),
          ],
          readingChecks: ["qr_only | registration_link | |"],
        }),
      );
      const besidePrintedLink = await runAnswer(
        pair,
        answerOf(pair, {
          cabang: [cabangOf(pair, codeOnly), cabangOf(pair, { competition_title: "Cabang Debat" })],
        }),
      );
      const withDifferingSources = await runAnswer(
        disputed,
        answerOf(disputed, {
          cabang: [cabangOf(disputed, codeOnly)],
          readingChecks: [
            "differ | registration_link | | poster: https://satu.example/a ; caption: https://dua.example/b",
          ],
        }),
      );

      expect(withLowerWay.cabang?.registrationUrl).toBe("https://wa.me/6281234567890");
      expect(notesOf(withLowerWay.row).notes).toEqual([
        NO_PRIZE_NOTE_TEXT,
        QR_UNREAD_NOTE_TEXT,
        NUMBER_LINK_NOTE_TEXT,
      ]);
      expect(withoutLink.cabang?.registrationUrl).toBeNull();
      expect(notesOf(withoutLink.row).notes).toEqual([NO_PRIZE_NOTE_TEXT, QR_UNREAD_NOTE_TEXT]);
      expect(besidePromoLink.cabang?.registrationUrl).toBeNull();
      expect(notesOf(besidePromoLink.row)).toEqual({
        checks: [expect.objectContaining({ field: "registration_link", reason: "qr_only" })],
        notes: [NO_PRIZE_NOTE_TEXT, QR_UNREAD_NOTE_TEXT, REMOVED_PROMO_NOTE_TEXT],
      });
      expect(notesOf(besidePrintedLink.row).notes).toEqual([
        NO_PRIZE_NOTE_TEXT,
        `Cabang "Cabang Olimpiade": ${QR_UNREAD_NOTE_TEXT}`,
      ]);
      expect(notesOf(withDifferingSources.row).notes).toEqual([NO_PRIZE_NOTE_TEXT]);
    });
  });

  it("a promo link beside a QR code leaves a note when the sources differ", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      const cabang = cabangOf(suffix, {
        registration_link: "https://linktr.ee/infolomba",
        registration_ways: "qr_code",
      });
      // The poster's link is the one a draft takes, and here it is the promo link.
      const readingChecks = [
        "differ | registration_link | | poster: https://linktr.ee/infolomba ; caption: https://dua.example/b",
      ];
      state.downloadImage.mockResolvedValue(await qrImageOf(linkOf(`qr-${suffix}`)));
      state.create.mockResolvedValue(
        replyWithAnswer(answerOf(suffix, { cabang: [cabang], readingChecks })),
      );

      const made = await runToDraft(tx, promoPostOf(suffix));

      expect(made.cabang?.registrationUrl).toBeNull();
      expect(notesOf(made.row).notes).toEqual([
        NO_PRIZE_NOTE_TEXT,
        QR_UNREAD_NOTE_TEXT,
        REMOVED_PROMO_NOTE_TEXT,
      ]);
    });
  });

  it("another first way than the one of the answer leaves a note", async () => {
    const [single, pair] = [freshPart(), freshPart()];
    await inRollback(async (tx) => {
      stageWays(single, "email;this_post", "Komentar di postingan ini.");
      const post = promoPostOf(single);
      const alone = await runToDraft(tx, post);
      const reordered = cabangOf(pair, {
        registration_link: "",
        registration_ways: "whatsapp 0812-3456-7890;this_post",
      });
      const ordered = cabangOf(pair, {
        competition_title: "Cabang Debat",
        registration_link: "",
        registration_ways: "this_post;whatsapp 0812-3456-7890",
      });
      state.create.mockResolvedValue(
        replyWithAnswer(answerOf(pair, { cabang: [reordered, ordered] })),
      );
      const paired = await runToDraft(tx, promoPostOf(pair));

      expect(alone.cabang?.registrationUrl).toBe(post.permalink);
      expect(notesOf(alone.row).notes).toEqual([NO_PRIZE_NOTE_TEXT, SEVERAL_WAYS_NOTE_TEXT]);
      expect(notesOf(paired.row).notes).toEqual([
        NO_PRIZE_NOTE_TEXT,
        `Cabang "Cabang Olimpiade": ${SEVERAL_WAYS_NOTE_TEXT}`,
      ]);
    });
  });

  it("a lower way leaves the QR line for a person", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageWays(suffix, "qr_code;whatsapp 0812-3456-7890", "", ["qr_only | registration_link | |"]);

      const { row, cabang } = await runToDraft(tx, promoPostOf(suffix));

      expect(cabang?.registrationUrl).toBe("https://wa.me/6281234567890");
      expect(notesOf(row).checks).toEqual([
        expect.objectContaining({ field: "registration_link", reason: "qr_only" }),
      ]);
    });
  });

  it("stops reading codes when the time of the post is over, and notes what it found", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageWays(suffix, "qr_code");
      const [first, second] = [linkOf(`satu-${suffix}`), linkOf(`dua-${suffix}`)];
      stageSlides([await qrImageOf(first), await qrImageOf(second)]);
      state.msPerQrImage = 20_000;
      const realNow = performance.now.bind(performance);
      const now = vi.spyOn(performance, "now");
      now.mockImplementation(() => realNow() + state.clockOffsetMs);
      const post = carouselOf(suffix, 2);

      const { row, cabang } = await runToDraft(tx, post);
      now.mockRestore();

      expect(cabang?.registrationUrl).toBeNull();
      expect(notesOf(row).notes).toEqual([
        NO_PRIZE_NOTE_TEXT,
        `Kode QR di gambar: ${first}`,
        QR_UNREAD_NOTE_TEXT,
      ]);
      expect(loggerSpies.warn).toHaveBeenCalledWith("instagram.worker.qr-read-timed-out", {
        postId: post.id,
      });
    });
  });

  it("reads the images of one post for codes once, also when the draft is tried a second time", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageStockCase(suffix);
      const cabang = cabangOf(suffix, {
        registration_link: "",
        registration_ways: "qr_code;this_post",
        event_start: closeOn(5, 1, 2027),
        event_end: closeOn(10, 1, 2027),
      });
      const readingChecks = ["differ | event_end | | poster: 2026-12-01 ; caption: 2027-01-10"];
      const answer = answerOf(suffix, { cabang: [cabang], readingChecks });
      state.create.mockResolvedValue(replyWithAnswer(answer));
      state.failsQrReader = true;

      const made = await runToDraft(tx, promoPostOf(suffix));

      const failedReads = loggerSpies.warn.mock.calls.filter(
        ([event]) => event === "instagram.worker.qr-read-failed",
      );
      expect(made.row.eventEndAt).toBeNull();
      expect(failedReads).toHaveLength(1);
    });
  });

  it("stores a text that says to write to an account", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      const instructions = "DM @himpunanuji untuk mendaftar.";
      stageWays(suffix, "organiser_post", instructions);
      // No organiser handle, so the way has nothing to open and only the text can tell it.
      const cabang = cabangOf(suffix, {
        registration_link: "",
        registration_ways: "organiser_post",
        registration_instructions: instructions,
      });
      const lomba = { organizer_instagram_handle: "" };
      state.create.mockResolvedValue(
        replyWithAnswer(answerOf(suffix, { lomba, cabang: [cabang] })),
      );

      const made = await runToDraft(tx, promoPostOf(suffix));

      expect(made.cabang?.registrationInstructions).toBe(instructions);
      expect(notesOf(made.row).notes).toEqual([NO_PRIZE_NOTE_TEXT]);
    });
  });

  it("takes a text that only says to send a work as no way to write to an account", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      const instructions = "Follow @himpunanuji lalu kirim karyamu.";
      const cabang = cabangOf(suffix, {
        registration_link: "",
        registration_ways: "organiser_post",
        registration_instructions: instructions,
      });
      const lomba = { organizer_instagram_handle: "" };
      state.downloadImage.mockResolvedValue(DOWNLOADED_PNG);
      state.create.mockResolvedValue(
        replyWithAnswer(answerOf(suffix, { lomba, cabang: [cabang] })),
      );

      const made = await runToDraft(tx, promoPostOf(suffix));

      expect(made.cabang?.registrationInstructions).toBeNull();
      expect(notesOf(made.row).notes).toEqual([
        NO_PRIZE_NOTE_TEXT,
        `Cara mendaftar belum jelas. Kata AI: ${instructions}`,
      ]);
    });
  });

  it("says that no way to register was found when no way is named", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageWays(suffix, "not_stated");

      const { row } = await runToDraft(tx, promoPostOf(suffix));

      expect(notesOf(row).notes).toEqual([NO_PRIZE_NOTE_TEXT, NO_WAY_NOTE_TEXT]);
    });
  });

  it("two different QR codes fill nothing and stand in the notes", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageWays(suffix, "qr_code");
      const [first, second] = [linkOf(`satu-${suffix}`), linkOf(`dua-${suffix}`)];
      stageSlides([await qrImageOf(first), await qrImageOf(second)]);

      const { result, row, cabang } = await runToDraft(tx, carouselOf(suffix, 2));

      expect(result).toMatchObject({ outcome: "below_bar_draft" });
      expect(cabang?.registrationUrl).toBeNull();
      expect(notesOf(row).notes).toEqual([
        NO_PRIZE_NOTE_TEXT,
        `Kode QR di gambar: ${first}`,
        `Kode QR di gambar: ${second}`,
      ]);
    });
  });

  it("tells that a listed address of a QR code names a promo account", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageWays(suffix, "qr_code");
      const [named, other] = ["https://halamanlink.id/infolomba", "https://forms.gle/abc"];
      stageSlides([await qrImageOf(named), await qrImageOf(other)]);

      const { row, cabang } = await runToDraft(tx, carouselOf(suffix, 2));

      expect(cabang?.registrationUrl).toBeNull();
      expect(notesOf(row).notes).toEqual([
        NO_PRIZE_NOTE_TEXT,
        `Kode QR di gambar: ${named}`,
        `Kode QR di gambar: ${other}`,
        PROMO_NAME_NOTE_TEXT,
      ]);
    });
  });

  it.each([
    "https://www.instagram.com/infolomba/",
    "https://linktr.ee/infolomba",
    "https://linktr.ee/infolomba\u200B",
  ])(
    "a QR code that leads to a promo account is not filled and its address is not noted: %j",
    async (address) => {
      const suffix = freshPart();
      await inRollback(async (tx) => {
        stageWays(suffix, "qr_code");
        state.downloadImage.mockResolvedValue(await qrImageOf(address));

        const { row, cabang } = await runToDraft(tx, promoPostOf(suffix));

        expect(cabang?.registrationUrl).toBeNull();
        expect(notesOf(row).notes).toEqual([NO_PRIZE_NOTE_TEXT, REMOVED_PROMO_NOTE_TEXT]);
      });
    },
  );

  it("fills the link of the organiser's QR code beside a promo account's code", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageWays(suffix, "qr_code");
      const other = linkOf(`qr-${suffix}`);
      stageSlides([await qrImageOf("https://linktr.ee/infolomba"), await qrImageOf(other)]);

      const { row, cabang } = await runToDraft(tx, carouselOf(suffix, 2));

      expect(cabang?.registrationUrl).toBe(other);
      expect(notesOf(row).notes).toEqual([
        NO_PRIZE_NOTE_TEXT,
        QR_LINK_NOTE_TEXT,
        REMOVED_PROMO_NOTE_TEXT,
      ]);
    });
  });

  it.each([
    "https://l.instagram.com/?u=https%3A%2F%2Finstagram.com%2Finfolomba",
    "https://instagram.com/_u/infolomba",
    "https://www.google.com/url?q=https://infolomba.id",
    "https://example.id/?u=https://infolomba.id",
    "https://facebook.com/groups/infolomba",
  ])("fills the organiser's link beside a wrapped promo code: %s", async (wrapped) => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageWays(suffix, "qr_code");
      const other = linkOf(`qr-${suffix}`);
      stageSlides([await qrImageOf(wrapped), await qrImageOf(other)]);

      const { row, cabang } = await runToDraft(tx, carouselOf(suffix, 2));

      expect(cabang?.registrationUrl).toBe(other);
      expect(notesOf(row).notes).toEqual([
        NO_PRIZE_NOTE_TEXT,
        QR_LINK_NOTE_TEXT,
        REMOVED_PROMO_NOTE_TEXT,
      ]);
    });
  });

  it("the time running out beside a promo account's QR code keeps the unread note", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageWays(suffix, "qr_code");
      stageSlides([
        await qrImageOf("https://linktr.ee/infolomba"),
        await qrImageOf("https://forms.gle/abc"),
      ]);
      state.msPerQrImage = 20_000;
      const realNow = performance.now.bind(performance);
      const now = vi.spyOn(performance, "now");
      now.mockImplementation(() => realNow() + state.clockOffsetMs);

      const { row } = await runToDraft(tx, carouselOf(suffix, 2));
      now.mockRestore();

      expect(notesOf(row).notes).toEqual([
        NO_PRIZE_NOTE_TEXT,
        REMOVED_PROMO_NOTE_TEXT,
        QR_UNREAD_NOTE_TEXT,
      ]);
    });
  });

  it("a promo link printed and in a QR code is told once", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      const link = "https://linktr.ee/infolomba";
      const cabang = cabangOf(suffix, { registration_link: link, registration_ways: "qr_code" });
      state.downloadImage.mockResolvedValue(await qrImageOf(link));
      state.create.mockResolvedValue(replyWithAnswer(answerOf(suffix, { cabang: [cabang] })));

      const { row } = await runToDraft(tx, promoPostOf(suffix));

      expect(notesOf(row).notes).toEqual([NO_PRIZE_NOTE_TEXT, REMOVED_PROMO_NOTE_TEXT]);
    });
  });

  it("a printed link of a promo account is taken out and the next way gives the link", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageStockCase(suffix);
      const cabang = cabangOf(suffix, {
        registration_link: "https://linktr.ee/infolomba",
        registration_ways: "printed_link;this_post",
      });
      state.create.mockResolvedValue(replyWithAnswer(answerOf(suffix, { cabang: [cabang] })));
      const post = promoPostOf(suffix);

      const made = await runToDraft(tx, post);

      expect(made.result).toMatchObject({ outcome: "draft_created" });
      expect(made.cabang?.registrationUrl).toBe(post.permalink);
    });
  });

  it("a QR library that fails does not end the reading", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageWays(suffix, "qr_code");
      state.downloadImage.mockResolvedValue(await qrImageOf(linkOf(`qr-${suffix}`)));
      state.failsQrReader = true;
      const post = promoPostOf(suffix);

      const { result, cabang } = await runToDraft(tx, post);

      expect(result).toMatchObject({ outcome: "below_bar_draft" });
      expect(cabang?.registrationUrl).toBeNull();
      expect(loggerSpies.warn).toHaveBeenCalledWith("instagram.worker.qr-read-failed", {
        postId: post.id,
        error: "Error",
      });
    });
  });

  it("the same promo post held by a live listing ends as a duplicate", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageWays(suffix, "this_post", "Komentar di postingan ini.");
      const post = promoPostOf(suffix);
      const listingId = await publishManualRepostAtPostLink(tx, suffix, post.permalink!);

      const result = await runPost(tx, post);

      expect(result).toEqual({ kind: "recorded", outcome: "duplicate", draftId: null });
      expect((await seenRowOf(tx, post.id))?.duplicateOfId).toBe(listingId);
      expect(await workerDraftsOf(tx)).toHaveLength(0);
    });
  });

  it("two drafts with the same organiser profile are both made", async () => {
    const [first, second] = [freshPart(), freshPart()];
    await inRollback(async (tx) => {
      stageWays(first, "organiser_profile");
      const earlier = await runToDraft(tx, promoPostOf(first));
      // Published, so that the first listing holds its links.
      await publishStaffRepost(await seedStaff(tx), earlier.row.id, tx, NOW);
      stageWays(second, "organiser_profile");

      const later = await runToDraft(tx, promoPostOf(second));

      expect(earlier.result).toMatchObject({ outcome: "draft_created" });
      expect(later.result).toMatchObject({ outcome: "draft_created" });
      expect(earlier.cabang?.registrationUrl).toBe(PROFILE_LINK);
      expect(later.cabang?.registrationUrl).toBe(PROFILE_LINK);
    });
  });

  // A post of November read in December, with a close that prints no year.
  const NOVEMBER_POST = { timestamp: new Date("2026-11-20T03:00:00Z") };
  const closeWithoutYear = (day: number, month: number) => ({
    registration_open: DATE_NOT_PRINTED,
    registration_close: closeOn(day, month, 0),
  });

  it("a post from last month that closed last month makes no draft", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageStockCase(suffix);
      const cabang = [cabangOf(suffix, closeWithoutYear(30, 11))];
      state.create.mockResolvedValue(replyWithAnswer(answerOf(suffix, { cabang })));
      const post = promoPostOf(suffix, NOVEMBER_POST);

      const result = await runPost(tx, post);

      expect(result).toEqual({ kind: "recorded", outcome: "closed", draftId: null });
      expect(await workerDraftsOf(tx)).toHaveLength(0);
      expect((await seenRowOf(tx, post.id))?.outcome).toBe("closed");
      expect(loggerSpies.info).toHaveBeenCalledWith("instagram.worker.closed_by_completed_year", {
        postId: post.id,
        closeDates: ["2026-11-30"],
      });
    });
  });

  it("a post read in the next month keeps each cabang with its own link", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageStockCase(suffix);
      const closed = cabangOf(suffix, {
        competition_title: "Cabang Esai",
        registration_link: linkOf(`satu-${suffix}`),
        ...closeWithoutYear(30, 11),
      });
      const open = cabangOf(suffix, {
        competition_title: "Cabang Debat",
        registration_link: linkOf(`dua-${suffix}`),
        ...closeWithoutYear(20, 12),
      });
      const answer = answerOf(suffix, { cabang: [closed, open] });
      state.create.mockResolvedValue(replyWithAnswer(answer));

      const draftId = recordedDraftIdOf(await runPost(tx, promoPostOf(suffix, NOVEMBER_POST)));

      const rows = await cabangRowsInOrder(tx, draftId);
      expect(rows.map((row) => [row.title, row.registrationUrl])).toEqual([
        ["Cabang Debat", linkOf(`dua-${suffix}`)],
      ]);
    });
  });

  it("a fee of 0 is free and staff are told", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageStockCase(suffix);
      const cabang = cabangOf(suffix, {
        fee_state: "stated",
        fee_basis: "per_person",
        fee_waves: [{ amount_idr: 0, until: DATE_NOT_PRINTED }],
      });
      state.create.mockResolvedValue(replyWithAnswer(answerOf(suffix, { cabang: [cabang] })));

      const made = await runToDraft(tx, promoPostOf(suffix));

      expect(made.cabang?.feeState).toBe("free");
      expect(notesOf(made.row).notes).toEqual([
        NO_PRIZE_NOTE_TEXT,
        "AI membaca biaya Rp 0, jadi draf menulis Gratis. Bandingkan dengan postingannya.",
      ]);
    });
  });

  it("a printed team of three to five becomes one to five and staff are told", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageStockCase(suffix);
      const cabang = cabangOf(suffix, { mode: "both", team_min: 3, team_max: 5 });
      state.create.mockResolvedValue(replyWithAnswer(answerOf(suffix, { cabang: [cabang] })));

      const made = await runToDraft(tx, promoPostOf(suffix));

      expect([made.cabang?.minTeamSize, made.cabang?.maxTeamSize]).toEqual([1, 5]);
      expect(notesOf(made.row).notes).toEqual([
        NO_PRIZE_NOTE_TEXT,
        "Postingan menyebut tim minimal 3 orang. Draf menulis 1, karena boleh individu.",
      ]);
    });
  });

  const takenWebsiteNoteOf = (address: string): string =>
    `Situs penyelenggara diambil dari alamat yang memuat nama akun promosi: ${address}. Periksa dulu.`;

  it("fills the site alone of the only link, which holds a promo name behind its host", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageWebsite(suffix);
      const post = promoPostOf(suffix, { caption: "Info: himadkv.ac.id/infolomba" });

      const { row } = await runToDraft(tx, post);

      expect(row.organizerWebsiteUrl).toBe("https://himadkv.ac.id");
      expect(notesOf(row).notes).toContain(takenWebsiteNoteOf("himadkv.ac.id/infolomba"));
    });
  });

  it("fills the site alone of a website of the answer with a promo name behind its host", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageWebsite(suffix, "himadkv.ac.id/infolomba");

      const { row } = await runToDraft(tx, promoPostOf(suffix));

      expect(row.organizerWebsiteUrl).toBe("https://himadkv.ac.id");
      expect(notesOf(row).notes).toContain(takenWebsiteNoteOf("https://himadkv.ac.id/infolomba"));
      expect(notesOf(row).notes).not.toContain(
        promoWebsiteNoteOf("https://himadkv.ac.id/infolomba"),
      );
    });
  });

  it("never fills a website with a promo name in its host", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageWebsite(suffix);
      const post = promoPostOf(suffix, { caption: "Info: infolomba.himadkv.ac.id" });

      const { row } = await runToDraft(tx, post);

      expect(row.organizerWebsiteUrl).toBeNull();
    });
  });

  const GUIDEBOOK_CODE_LINE = "qr_only | guidebook_link | |";
  const GUIDEBOOK_CHECK = expect.objectContaining({ field: "guidebook_link", reason: "qr_only" });

  // The answer of a post whose guidebook is a QR code.
  const stageGuidebookCode = (suffix: string, overrides: Record<string, unknown> = {}): void => {
    const cabang = [cabangOf(suffix, overrides)];
    const answer = answerOf(suffix, { cabang, readingChecks: [GUIDEBOOK_CODE_LINE] });
    state.create.mockResolvedValue(replyWithAnswer(answer));
  };

  it("one code fills the guidebook link", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageGuidebookCode(suffix);
      state.downloadImage.mockResolvedValue(await qrImageOf("https://s.id/gbpc2"));

      const { row } = await runToDraft(tx, promoPostOf(suffix));

      expect(await guidebookEntriesOf(tx, row.id)).toEqual([
        { name: "Dokumen lomba", url: "https://s.id/gbpc2" },
      ]);
      expect(notesOf(row)).toEqual({ checks: [], notes: [NO_PRIZE_NOTE_TEXT, QR_LINK_NOTE_TEXT] });
    });
  });

  it("one code fills the registration link and the guidebook link", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      const link = linkOf(`qr-${suffix}`);
      stageGuidebookCode(suffix, { registration_link: "", registration_ways: "qr_code" });
      state.downloadImage.mockResolvedValue(await qrImageOf(link));

      const { row, cabang } = await runToDraft(tx, promoPostOf(suffix));

      expect(cabang?.registrationUrl).toBe(link);
      expect(await guidebookEntriesOf(tx, row.id)).toEqual([{ name: "Dokumen lomba", url: link }]);
      expect(notesOf(row)).toEqual({ checks: [], notes: [NO_PRIZE_NOTE_TEXT, QR_LINK_NOTE_TEXT] });
    });
  });

  it("two codes fill no guidebook link", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      const [first, second] = [linkOf(`satu-${suffix}`), linkOf(`dua-${suffix}`)];
      stageGuidebookCode(suffix);
      stageSlides([await qrImageOf(first), await qrImageOf(second)]);

      const { row } = await runToDraft(tx, carouselOf(suffix, 2));

      expect(await guidebookEntriesOf(tx, row.id)).toEqual([]);
      expect(notesOf(row)).toEqual({
        checks: [GUIDEBOOK_CHECK],
        notes: [NO_PRIZE_NOTE_TEXT, `Kode QR di gambar: ${first}`, `Kode QR di gambar: ${second}`],
      });
    });
  });

  it("fills the guidebook link of the organiser's QR code beside a promo account's code", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageGuidebookCode(suffix);
      stageSlides([
        await qrImageOf("https://linktr.ee/infolomba"),
        await qrImageOf("https://s.id/gbpc2"),
      ]);

      const { row } = await runToDraft(tx, carouselOf(suffix, 2));

      expect(await guidebookEntriesOf(tx, row.id)).toEqual([
        { name: "Dokumen lomba", url: "https://s.id/gbpc2" },
      ]);
      expect(notesOf(row)).toEqual({
        checks: [],
        notes: [NO_PRIZE_NOTE_TEXT, QR_LINK_NOTE_TEXT, REMOVED_PROMO_NOTE_TEXT],
      });
    });
  });

  it("fills the organiser's guidebook link beside a wrapped promo code", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageGuidebookCode(suffix);
      stageSlides([
        await qrImageOf("https://www.google.com/url?q=https://infolomba.id"),
        await qrImageOf("https://s.id/gbpc2"),
      ]);

      const { row } = await runToDraft(tx, carouselOf(suffix, 2));

      expect(await guidebookEntriesOf(tx, row.id)).toEqual([
        { name: "Dokumen lomba", url: "https://s.id/gbpc2" },
      ]);
      expect(notesOf(row)).toEqual({
        checks: [],
        notes: [NO_PRIZE_NOTE_TEXT, QR_LINK_NOTE_TEXT, REMOVED_PROMO_NOTE_TEXT],
      });
    });
  });

  it("fills no guidebook link from a person's code beside a promo account's code", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageGuidebookCode(suffix);
      stageSlides([
        await qrImageOf("https://linktr.ee/infolomba"),
        await qrImageOf("https://wa.me/6281234567890"),
      ]);

      const { row } = await runToDraft(tx, carouselOf(suffix, 2));

      expect(await guidebookEntriesOf(tx, row.id)).toEqual([]);
      expect(notesOf(row).checks).toEqual([GUIDEBOOK_CHECK]);
      expect(notesOf(row).notes).toContain(REMOVED_PROMO_NOTE_TEXT);
    });
  });

  it("a guidebook only in a promo account's code is told and keeps its check", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageGuidebookCode(suffix);
      state.downloadImage.mockResolvedValue(await qrImageOf("https://linktr.ee/infolomba"));

      const { row } = await runToDraft(tx, promoPostOf(suffix));

      expect(await guidebookEntriesOf(tx, row.id)).toEqual([]);
      expect(notesOf(row)).toEqual({
        checks: [GUIDEBOOK_CHECK],
        notes: [NO_PRIZE_NOTE_TEXT, REMOVED_PROMO_NOTE_TEXT],
      });
    });
  });

  it("a promo guidebook link listed and in a code is told once", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      const link = "https://linktr.ee/infolomba";
      const lomba = { guidebooks: [`Panduan | ${link}`] };
      const answer = answerOf(suffix, { lomba, readingChecks: [GUIDEBOOK_CODE_LINE] });
      state.create.mockResolvedValue(replyWithAnswer(answer));
      state.downloadImage.mockResolvedValue(await qrImageOf(link));

      const { row } = await runToDraft(tx, promoPostOf(suffix));

      expect(notesOf(row).notes).toEqual([NO_PRIZE_NOTE_TEXT, REMOVED_PROMO_NOTE_TEXT]);
    });
  });

  it("a chat link in a code is no guidebook", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageGuidebookCode(suffix);
      state.downloadImage.mockResolvedValue(await qrImageOf("https://wa.me/6281234567890"));

      const { row } = await runToDraft(tx, promoPostOf(suffix));

      expect(await guidebookEntriesOf(tx, row.id)).toEqual([]);
      expect(notesOf(row).checks).toEqual([GUIDEBOOK_CHECK]);
    });
  });

  it("a value the draft does not hold stands in a note", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageStockCase(suffix);
      const answer = answerOf(suffix, { lomba: { stages: ["Final | 2027-02-30 |  | "] } });
      state.create.mockResolvedValue(replyWithAnswer(answer));

      const made = await runToDraft(tx, promoPostOf(suffix));

      expect(await loadRepostStages(tx, made.row.id)).toEqual([]);
      const note = notesOf(made.row).notes.find((text) => text.startsWith("Tidak masuk ke draf: "));
      expect(note).toContain("Final · 2027-02-30");
    });
  });

  it("a value the poster filled after the reading stands in no note", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageStockCase(suffix);
      const cabang = cabangOf(suffix, {
        event_end: closeOn(20, 1, 2027),
        result_date: closeOn(10, 1, 2027),
      });
      const readingChecks = ["differ | result_date | | poster: 2027-01-25 ; caption: 2027-01-10"];
      const answer = answerOf(suffix, { cabang: [cabang], readingChecks });
      state.create.mockResolvedValue(replyWithAnswer(answer));

      const made = await runToDraft(tx, promoPostOf(suffix));

      expect(made.cabang?.resultAnnouncementAt).not.toBeNull();
      expect(notesOf(made.row).notes).toEqual([NO_PRIZE_NOTE_TEXT]);
    });
  });

  it("Individu with a price per team gets a note and keeps both", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageStockCase(suffix);
      const cabang = cabangOf(suffix, {
        fee_state: "stated",
        fee_basis: "per_team",
        fee_waves: [{ amount_idr: 50_000, until: DATE_NOT_PRINTED }],
      });
      state.create.mockResolvedValue(replyWithAnswer(answerOf(suffix, { cabang: [cabang] })));

      const made = await runToDraft(tx, promoPostOf(suffix));

      expect(notesOf(made.row).notes).toEqual([
        NO_PRIZE_NOTE_TEXT,
        "Jenis Individu dengan biaya per tim. Periksa postingannya.",
      ]);
      expect(made.cabang?.mode).toBe("individual");
      expect(made.cabang?.feeBasis).toBe("per_team");
    });
  });

  it("a draft with nothing left out has no such note", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageStockCase(suffix);

      const { row } = await runToDraft(tx, promoPostOf(suffix));

      expect(notesOf(row).notes).toEqual([NO_PRIZE_NOTE_TEXT]);
    });
  });

  it("a link of the caption that the draft lacks stands in the last note", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageStockCase(suffix);
      const cabang = cabangOf(suffix, { audience: [] });
      state.create.mockResolvedValue(replyWithAnswer(answerOf(suffix, { cabang: [cabang] })));
      const caption = `Info lomba ${suffix} Twibbon: bit.ly/TWIBBONYAPRESINDO`;

      const { row } = await runToDraft(tx, promoPostOf(suffix, { caption }));

      expect(notesOf(row).notes).toEqual([
        "Perlu dicek: audiens tidak disebut",
        NO_PRIZE_NOTE_TEXT,
        "Ada di caption, tidak ada di draf: bit.ly/TWIBBONYAPRESINDO",
      ]);
    });
  });

  it("posting a reader draft empties its notes", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageWays(suffix, "not_stated");
      const { row: draft } = await runToDraft(tx, promoPostOf(suffix));
      const staffId = await seedStaff(tx);
      await updateRepost(staffId, draft.id, completeInputOf(listingFieldsOf(suffix)), tx);
      const beforePosting = await competitionOf(tx, draft.id);

      await publishStaffRepost(staffId, draft.id, tx, NOW);

      const posted = await competitionOf(tx, draft.id);
      expect(posted.status).toBe("published");
      expect(beforePosting.workerReviewNotes).not.toBeNull();
      expect(posted.workerReviewNotes).toBeNull();
      expect(posted.repostOrigin).toBe(beforePosting.repostOrigin);
      expect(posted.repostOrigin).toBe("instagram_worker");
    });
  });

  it("the one website of a post fills the field", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageWebsite(suffix);
      const post = promoPostOf(suffix, { caption: ONE_WEBSITE_CAPTION });

      const { row } = await runToDraft(tx, post);

      expect(row.organizerWebsiteUrl).toBe("https://lombaesaieropa.com");
      expect(notesOf(row).notes).toEqual([NO_PRIZE_NOTE_TEXT]);
    });
  });

  it("a website whose path alone names a promo account gives a draft the site alone", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageWebsite(suffix, "https://himadkv.ac.id/infolomba");
      const post = promoPostOf(suffix, { caption: "Info lomba" });

      const { row } = await runToDraft(tx, post);

      expect(row.organizerWebsiteUrl).toBe("https://himadkv.ac.id");
      expect(notesOf(row).notes).not.toContain(
        promoWebsiteNoteOf("https://himadkv.ac.id/infolomba"),
      );
    });
  });

  it("a shared host is never the website of a draft", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageWebsite(suffix, "https://linktr.ee/himadkv");
      const post = promoPostOf(suffix, { caption: "Info: linktr.ee/himadkv" });

      const { row } = await runToDraft(tx, post);

      expect(row.organizerWebsiteUrl).toBeNull();
    });
  });

  it("a promo link or a person's link is never the website of a draft", async () => {
    const cases = [
      { caption: "Daftar: daftar.infolomba.com", website: "" },
      { caption: "Info lomba", website: "https://wa.me/6281234567890" },
      { caption: "Chat: wa.link/abc123", website: "" },
    ];
    for (const { caption, website } of cases) {
      const suffix = freshPart();
      await inRollback(async (tx) => {
        stageWebsite(suffix, website);

        const { row } = await runToDraft(tx, promoPostOf(suffix, { caption }));

        expect.soft(row.organizerWebsiteUrl, caption).toBeNull();
      });
    }
  });

  it("two websites fill none and are named", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageWebsite(suffix);
      const caption = "Info: batiknawilis.com dan ajanglomba.com";

      const { row } = await runToDraft(tx, promoPostOf(suffix, { caption }));

      expect(row.organizerWebsiteUrl).toBeNull();
      expect(notesOf(row).notes).toEqual([
        NO_PRIZE_NOTE_TEXT,
        "Ada lebih dari satu situs di postingan, tidak ada yang diisi: batiknawilis.com, ajanglomba.com",
      ]);
    });
  });

  it("an account name in the caption is never the website of a draft", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageWebsite(suffix);
      const caption = "Follow quartal.id dan alphastory.id";

      const { row } = await runToDraft(tx, promoPostOf(suffix, { caption }));

      expect(row.organizerWebsiteUrl).toBeNull();
      expect(notesOf(row).notes).not.toContainEqual(
        expect.stringContaining("Ada lebih dari satu situs"),
      );
    });
  });

  it("a claim on a draft the reader filled waits for staff", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageWebsite(suffix);
      const post = promoPostOf(suffix, { caption: ONE_WEBSITE_CAPTION });
      const { row: draft } = await runToDraft(tx, post);
      await publishStaffRepost(await seedStaff(tx), draft.id, tx, NOW);
      const posted = await competitionOf(tx, draft.id);
      const claimant = await seedClaimant(tx, "lombaesaieropa.com");

      const filed = await fileRepostClaim(
        { userId: claimant.userId },
        draft.id,
        {
          method: "organization_email",
          claimAction: "move",
          targetInstitutionId: claimant.workspaceId,
        },
        tx,
        NOW,
      );

      expect(posted.organizerWebsiteUrl).toBe("https://lombaesaieropa.com");
      expect(filed.outcome).toBe("pending");
      const after = await competitionOf(tx, draft.id);
      expect(after.institutionId).toBe(posted.institutionId);
      expect(after.claimedAt).toBeNull();
    });
  });

  it("the poster defaults are refused and the second try still holds the link", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageStockCase(suffix);
      const cabang = cabangOf(suffix, {
        registration_link: "",
        registration_ways: "this_post",
        event_start: closeOn(5, 1, 2027),
        event_end: closeOn(10, 1, 2027),
      });
      const readingChecks = ["differ | event_end | | poster: 2026-12-01 ; caption: 2027-01-10"];
      const answer = answerOf(suffix, { cabang: [cabang], readingChecks });
      state.create.mockResolvedValue(replyWithAnswer(answer));
      const post = promoPostOf(suffix);

      const made = await runToDraft(tx, post);

      expect(made.result).toMatchObject({ outcome: "draft_created" });
      expect(made.row.eventEndAt).toBeNull();
      expect(made.cabang?.registrationUrl).toBe(post.permalink);
    });
  });

  const PROMO_TEXT = "Isi formulir. Info lomba lain di https://linktr.ee/infolomba";

  const runWithAnswer = (tx: Database, suffix: string, parts: AnswerParts, caption?: string) => {
    state.downloadImage.mockResolvedValue(DOWNLOADED_PNG);
    state.create.mockResolvedValue(replyWithAnswer(answerOf(suffix, parts)));
    return runToDraft(tx, promoPostOf(suffix, caption === undefined ? {} : { caption }));
  };

  it.each([
    ["registration_instructions", "registrationInstructions"],
    ["description", "description"],
  ] as const)(
    "tells a promo account's link in the %s and keeps the text",
    async (answerKey, column) => {
      const suffix = freshPart();
      await inRollback(async (tx) => {
        const cabang = cabangOf(suffix, {
          registration_link: "https://forms.gle/abc",
          [answerKey]: PROMO_TEXT,
        });

        const made = await runWithAnswer(tx, suffix, { cabang: [cabang] });

        expect(made.cabang?.[column]).toBe(PROMO_TEXT);
        expect(notesOf(made.row).notes).toContain(PROMO_NAME_NOTE_TEXT);
      });
    },
  );

  it("gives no note for a mention of a promo account without a link", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      const cabang = cabangOf(suffix, { registration_instructions: "Follow @infolomba" });

      const made = await runWithAnswer(tx, suffix, { cabang: [cabang] });

      expect(made.cabang?.registrationInstructions).toBe("Follow @infolomba");
      expect(notesOf(made.row).notes).not.toContain(PROMO_NAME_NOTE_TEXT);
    });
  });

  it("tells a promo account's link of a text that the draft does not keep", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      const cabang = cabangOf(suffix, {
        registration_link: "",
        registration_instructions: PROMO_TEXT,
      });

      const made = await runWithAnswer(tx, suffix, { cabang: [cabang] });

      expect(made.cabang?.registrationInstructions).toBeNull();
      expect(notesOf(made.row).notes).toContain(PROMO_NAME_NOTE_TEXT);
    });
  });

  it("names the cabang of a promo account's link when there are two", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      const cabang = [
        cabangOf(suffix, { competition_title: "A" }),
        cabangOf(suffix, { competition_title: "B", description: PROMO_TEXT }),
      ];

      const made = await runWithAnswer(tx, suffix, { cabang });

      const { notes } = notesOf(made.row);
      expect(notes).toContain(`Cabang "B": ${PROMO_NAME_NOTE_TEXT}`);
      expect(notes).not.toContain(PROMO_NAME_NOTE_TEXT);
      expect(notes).not.toContain(`Cabang "A": ${PROMO_NAME_NOTE_TEXT}`);
    });
  });

  it("tells a guidebook link with a promo name for the whole draft", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      const link = "https://halamanlink.id/infolomba";
      const cabang = [
        cabangOf(suffix, { competition_title: "A" }),
        cabangOf(suffix, { competition_title: "B" }),
      ];
      const lomba = { guidebooks: [`Panduan | ${link}`] };

      const made = await runWithAnswer(tx, suffix, { cabang, lomba });

      expect(await guidebookEntriesOf(tx, made.row.id)).toEqual([{ name: "Panduan", url: link }]);
      expect(notesOf(made.row).notes).toContain(PROMO_NAME_NOTE_TEXT);
    });
  });

  it.each([
    ["https://www.reddit.com/r/infolomba", null],
    ["https://halamanlink.id/u/infolomba", "https://halamanlink.id"],
    ["https://halamanlink.id/?u=infolomba", "https://halamanlink.id"],
    ["https://halamanlink.id/#infolomba", "https://halamanlink.id"],
    ["https://halamanlink.id/info%6Comba", "https://halamanlink.id"],
  ])("tells a sign-up link with a promo name: %s gives the website %j", async (link, website) => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      const cabang = cabangOf(suffix, { registration_link: link });

      const made = await runWithAnswer(tx, suffix, { cabang: [cabang] });

      expect(made.cabang?.registrationUrl).toBe(link);
      expect(made.row.organizerWebsiteUrl).toBe(website);
      expect(notesOf(made.row).notes).toContain(PROMO_NAME_NOTE_TEXT);
    });
  });

  it.each([
    "https://facebook.com/groups/infolomba",
    "https://www.google.com/url?q=https://infolomba.id",
    "https://l.instagram.com/?u=https%3A%2F%2Finstagram.com%2Finfolomba",
  ])("removes a sign-up link that leads to a promo account and tells it: %s", async (link) => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      const cabang = cabangOf(suffix, { registration_link: link });

      const made = await runWithAnswer(tx, suffix, { cabang: [cabang] });

      expect(made.cabang?.registrationUrl).toBeNull();
      expect(notesOf(made.row).notes).toContain(REMOVED_PROMO_NOTE_TEXT);
    });
  });

  it("removes a guidebook link that redirects to a promo account and tells it", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      const cabang = cabangOf(suffix, { registration_link: "https://forms.gle/abc" });
      const lomba = { guidebooks: ["Panduan | https://www.google.com/url?q=https://infolomba.id"] };

      const made = await runWithAnswer(tx, suffix, { cabang: [cabang], lomba });

      expect(await guidebookEntriesOf(tx, made.row.id)).toEqual([]);
      expect(notesOf(made.row).notes).toContain(REMOVED_PROMO_NOTE_TEXT);
    });
  });

  it.each([
    "daftar?utm_source=infolomba.id",
    "daftar?ref=infolomba.id",
    "files/Info_Lomba.zip",
    "partner/infolomba.id",
    "daftar?pesan=dari%20infolomba.id",
  ])("fills an organiser's QR code that only mentions a promo site: %s", async (page) => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageWays(suffix, "qr_code");
      const link = `https://himadkv.ac.id/${suffix}/${page}`;
      state.downloadImage.mockResolvedValue(await qrImageOf(link));

      const { row, cabang } = await runToDraft(tx, promoPostOf(suffix));

      expect(cabang?.registrationUrl).toBe(link);
      expect(notesOf(row).notes).toContain(PROMO_NAME_NOTE_TEXT);
      expect(notesOf(row).notes).not.toContain(REMOVED_PROMO_NOTE_TEXT);
    });
  });

  it("fills the organiser's own site beside a promo account's page deeper in a path", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageWebsite(suffix);
      const caption = "Daftar: https://lombaesai.com/daftar\nInfo lain: patreon.com/c/infolomba";

      const { row } = await runToDraft(tx, promoPostOf(suffix, { caption }));

      expect(row.organizerWebsiteUrl).toBe("https://lombaesai.com");
    });
  });

  it.each([
    "https://linktr.ee/infolomba",
    "infolomba.id/daftar",
    "https://www.google.com/url?q=https://infolomba.id",
  ])("tells that a promo account's website was not used: %s", async (answered) => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageWebsite(suffix, answered);

      const { row } = await runToDraft(tx, promoPostOf(suffix));

      expect(row.organizerWebsiteUrl).toBeNull();
      expect(notesOf(row).notes).toContain(REMOVED_PROMO_NOTE_TEXT);
    });
  });

  it("gives no note for an empty website", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageWebsite(suffix, "");

      const { row } = await runToDraft(tx, promoPostOf(suffix));

      expect(notesOf(row).notes).not.toContain(REMOVED_PROMO_NOTE_TEXT);
    });
  });

  it("tells once that a promo account's website and guidebook link were not used", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      const cabang = cabangOf(suffix, { registration_link: "https://forms.gle/abc" });
      const lomba = {
        organizer_website: "https://linktr.ee/infolomba",
        guidebooks: ["Panduan | https://linktr.ee/infolomba"],
      };

      const made = await runWithAnswer(tx, suffix, { cabang: [cabang], lomba });

      const removedNotes = notesOf(made.row).notes.filter(
        (note) => note === REMOVED_PROMO_NOTE_TEXT,
      );
      expect(removedNotes).toHaveLength(1);
    });
  });

  it("reads the other links when the answered website holds a promo name", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageWebsite(suffix, "https://halamanlink.id/infolomba");
      const caption = "Daftar: https://lombaesai.com/daftar";

      const { row } = await runToDraft(tx, promoPostOf(suffix, { caption }));

      expect(row.organizerWebsiteUrl).toBe("https://lombaesai.com");
      expect(notesOf(row).notes).toContain(promoWebsiteNoteOf("https://halamanlink.id/infolomba"));
    });
  });

  const takenNoteOfHimadkv =
    "Situs penyelenggara diambil dari alamat yang memuat nama akun promosi: " +
    "https://himadkv.ac.id/infolomba. Periksa dulu.";

  it.each([
    ["https://himadkv.ac.id/infolomba", "Info lomba", "https://himadkv.ac.id", takenNoteOfHimadkv],
    [
      "https://himadkv.ac.id/info\u200Blomba",
      "Info lomba",
      "https://himadkv.ac.id",
      takenNoteOfHimadkv,
    ],
    [
      "https://himadkv.ac.id/infolomba",
      "Daftar: https://lombaesai.com",
      "https://lombaesai.com",
      promoWebsiteNoteOf("https://himadkv.ac.id/infolomba"),
    ],
  ])("notes the website of the answer %j beside %j", async (answered, caption, website, note) => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageWebsite(suffix, answered);

      const { row } = await runToDraft(tx, promoPostOf(suffix, { caption }));

      expect(row.organizerWebsiteUrl).toBe(website);
      expect(notesOf(row).notes).toContain(note);
    });
  });

  it.each([
    "Isi formulir.https://linktr.ee/infolomba",
    "1.https://forms.gle/abc 2.https://linktr.ee/infolomba",
    "Info lomba lain: https://linktr.ee/infolomba\u200B",
    "Info lomba lain: https://linktr.ee/infolomba\u2060",
    "Info: linktr.ee/info\u200Blomba",
  ])("tells a promo link a candidate can read or press: %j", async (text) => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      const cabang = cabangOf(suffix, {
        registration_link: "https://forms.gle/abc",
        registration_instructions: text,
      });

      const made = await runWithAnswer(tx, suffix, { cabang: [cabang] });

      expect(made.cabang?.registrationInstructions).toBe(text);
      expect(notesOf(made.row).notes).toContain(PROMO_NAME_NOTE_TEXT);
    });
  });

  it("removes and tells a promo link that ends in an unseen character", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      const cabang = cabangOf(suffix, { registration_link: "https://linktr.ee/infolomba\u200B" });
      const lomba = { guidebooks: ["Panduan | https://linktr.ee/infolomba\u200B"] };

      const made = await runWithAnswer(tx, suffix, { cabang: [cabang], lomba });

      expect(made.cabang?.registrationUrl).toBeNull();
      expect(await guidebookEntriesOf(tx, made.row.id)).toEqual([]);
      expect(notesOf(made.row).notes).toContain(REMOVED_PROMO_NOTE_TEXT);
      expect(notesOf(made.row).notes).not.toContain(PROMO_NAME_NOTE_TEXT);
    });
  });

  it("stores a sign-up link and a guidebook link without their unseen characters", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      const link = "https://forms.gle/abc";
      const cabang = cabangOf(suffix, { registration_link: `${link}\u200B` });
      const lomba = { guidebooks: [`Panduan | ${link}`, `Salinan | ${link}\u200B`] };

      const made = await runWithAnswer(tx, suffix, { cabang: [cabang], lomba });

      expect(made.cabang?.registrationUrl).toBe(link);
      expect(await guidebookEntriesOf(tx, made.row.id)).toEqual([{ name: "Panduan", url: link }]);
    });
  });

  it("tells that a promo account's sign-up link was not used, without its address", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      const cabang = cabangOf(suffix, { registration_link: "https://linktr.ee/infolomba" });

      const made = await runWithAnswer(tx, suffix, { cabang: [cabang] });

      expect(made.cabang?.registrationUrl).toBeNull();
      const { notes } = notesOf(made.row);
      expect(notes).toContain(REMOVED_PROMO_NOTE_TEXT);
      expect(notes.join("\n")).not.toContain("linktr.ee");
    });
  });

  it("names the cabang whose promo sign-up link was not used", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      const cabang = [
        cabangOf(suffix, { competition_title: "A" }),
        cabangOf(suffix, {
          competition_title: "B",
          registration_link: "https://linktr.ee/infolomba",
        }),
      ];

      const made = await runWithAnswer(tx, suffix, { cabang });

      expect(notesOf(made.row).notes).toContain(`Cabang "B": ${REMOVED_PROMO_NOTE_TEXT}`);
      expect(notesOf(made.row).notes).not.toContain(`Cabang "A": ${REMOVED_PROMO_NOTE_TEXT}`);
    });
  });

  it("tells that a promo account's guidebook link was not used", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      const lomba = { guidebooks: ["Panduan | https://linktr.ee/infolomba"] };

      const made = await runWithAnswer(tx, suffix, { lomba });

      expect(await guidebookEntriesOf(tx, made.row.id)).toEqual([]);
      expect(notesOf(made.row).notes).toContain(REMOVED_PROMO_NOTE_TEXT);
    });
  });

  it("stores a disguised sign-up and guidebook link with the host it opens", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      const disguised = "https://instagram.com\u2044p\u2044x.evil.com/a";
      const opened = `https://${new URL(disguised).host}/a`;
      const cabang = cabangOf(suffix, { registration_link: disguised });
      const lomba = { guidebooks: [`Panduan | ${disguised}`] };

      const made = await runWithAnswer(tx, suffix, { cabang: [cabang], lomba });

      expect(made.cabang?.registrationUrl).toBe(opened);
      expect(await guidebookEntriesOf(tx, made.row.id)).toEqual([{ name: "Panduan", url: opened }]);
      expect(made.row.organizerWebsiteUrl).toBeNull();
    });
  });

  it("stores a disguised sign-up link of a poster line with the host it opens", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      const disguised = "https://instagram.com\u2044p\u2044x.evil.com/a";
      const cabang = cabangOf(suffix, { registration_link: "" });
      const readingChecks = [
        `differ | registration_link | | poster: ${disguised} ; caption: https://dua.example/b`,
      ];

      const made = await runWithAnswer(tx, suffix, { cabang: [cabang], readingChecks });

      expect(made.cabang?.registrationUrl).toBe(`https://${new URL(disguised).host}/a`);
    });
  });
});

// ── What ends a post, and the second reading ─────────────────────────────────────────────────

const WINNER_PRIZES = [{ title: "Juara 1", text: "Rp500.000" }];
const MISSING_AMOUNT = { fee_state: "stated", fee_waves: [] };
const PRINTED_AMOUNT = {
  fee_state: "stated",
  fee_waves: [{ amount_idr: 50_000, until: DATE_NOT_PRINTED }],
};
const PAST_CLOSE = { registration_close: closeOn(1, 12, 2026) };

describe.skipIf(skipWithoutDatabase)("what ends a post of the Instagram worker", () => {
  const stageAnswer = (suffix: string, parts: AnswerParts): void => {
    state.downloadImage.mockResolvedValue(DOWNLOADED_PNG);
    state.create.mockResolvedValue(replyWithAnswer(answerOf(suffix, parts)));
  };

  const replyWithCabang = (suffix: string, ...cabang: Array<Record<string, unknown>>) =>
    replyWithAnswer(answerOf(suffix, { cabang }));

  const namedCabang = (suffix: string, title: string, overrides: Record<string, unknown>) =>
    cabangOf(suffix, {
      competition_title: title,
      registration_link: linkOf(`${suffix}-${title}`),
      ...overrides,
    });

  // Planted: the call counter has no other writer than the reservation under test.
  const plantCallDay = (tx: Database, calls: number) =>
    tx.insert(schema.instagramWorkerCallDays).values({ wibDate: "2026-12-03", calls });

  it("keeps the pictures whose watermark words prove no mark", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageSlides(await twoDifferentSlides());
      const readingChecks = [
        "watermark | | | image 1: INFO LOMBA",
        "watermark | | | image 2: sentralolimpiade.com",
      ];
      state.create.mockResolvedValue(replyWithAnswer(answerOf(suffix, { readingChecks })));

      const result = await runPost(tx, carouselOf(suffix, 2));

      expect(result).toMatchObject({ outcome: "draft_created" });
      expect(await imageRowsOf(tx, recordedDraftIdOf(result))).toHaveLength(2);
    });
  });

  it("makes a draft with a note when no_prize stands beside a cabang", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageAnswer(suffix, { readingChecks: ["not_lomba | | | no_prize"] });
      const post = promoPostOf(suffix);

      const result = await runPost(tx, post);

      expect(result).toMatchObject({ outcome: "draft_created" });
      const row = await competitionOf(tx, recordedDraftIdOf(result));
      expect(notesOf(row).notes).toContain(NO_PRIZE_NOTE_TEXT);
      expect(notesOf(row).notes).not.toContain(IGNORED_NOT_LOMBA_NOTE_TEXT);
      expect(loggerSpies.info).toHaveBeenCalledWith("instagram.worker.not_lomba_ignored", {
        postId: post.id,
        reason: "no_prize",
      });
    });
  });

  const PARTICIPANT_PRIZES = [{ title: "Semua peserta", text: "E-sertifikat" }];

  it("gives a draft whose only reward is for every participant no note on the prize", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageAnswer(suffix, { cabang: [cabangOf(suffix, { prizes: PARTICIPANT_PRIZES })] });

      const result = await runPost(tx, promoPostOf(suffix));

      expect(result).toMatchObject({ outcome: "draft_created" });
      const row = await competitionOf(tx, recordedDraftIdOf(result));
      expect(notesOf(row).notes).not.toContain(NO_PRIZE_NOTE_TEXT);
    });
  });

  it("makes a draft for no_entry beside a benefit row with money and a trophy", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      const prizes = [{ title: "Benefit", text: "Uang tunai Rp 5.000.000 dan trofi" }];
      const cabang = [cabangOf(suffix, { prizes })];
      stageAnswer(suffix, { cabang, readingChecks: ["not_lomba | | | no_entry"] });

      const result = await runPost(tx, promoPostOf(suffix));

      expect(result).toMatchObject({ outcome: "draft_created" });
    });
  });

  it("makes a draft for no_entry beside a participant row whose reward names a winner", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      const prizes = [
        { title: "Peserta", text: "Juara 1 Rp 5.000.000, semua peserta e-sertifikat" },
      ];
      const cabang = [cabangOf(suffix, { prizes })];
      stageAnswer(suffix, { cabang, readingChecks: ["not_lomba | | | no_entry"] });

      const result = await runPost(tx, promoPostOf(suffix));

      expect(result).toMatchObject({ outcome: "draft_created" });
    });
  });

  it("still ends a webinar whose only reward is for every participant", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      const cabang = [cabangOf(suffix, { prizes: PARTICIPANT_PRIZES })];
      stageAnswer(suffix, { cabang, readingChecks: ["not_lomba | | | no_entry"] });

      const result = await runPost(tx, promoPostOf(suffix));

      expect(result).toEqual({ kind: "recorded", outcome: "not_lomba", draftId: null });
      expect(await workerDraftsOf(tx)).toHaveLength(0);
    });
  });

  const PUPILS = { audience: ["sma_smk"] };

  it.each<[string, AnswerParts, string]>([
    ["a post for pupils without the line", {}, "draft_created"],
    ["a post for pupils of one school", { readingChecks: [ONE_SCHOOL_LINE] }, "draft_created"],
    [
      "a post with the line and a cabang for anyone",
      { readingChecks: [ONE_SCHOOL_LINE], cabang: [{ audience: ["umum"] }] },
      "draft_created",
    ],
    [
      "a post for pupils with a line without a name",
      { readingChecks: ["one_school | | | "] },
      "draft_created",
    ],
    [
      "a post for pupils with two lines on one school",
      { readingChecks: [ONE_SCHOOL_LINE, "one_school | | | SMAN 2 Malang"] },
      "draft_created",
    ],
  ])("ends %s as %s", async (_case, parts, outcome) => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      const [overrides = PUPILS] = parts.cabang ?? [];
      stageAnswer(suffix, { ...parts, cabang: [cabangOf(suffix, overrides)] });

      const result = await runPost(tx, promoPostOf(suffix));

      expect(result).toMatchObject({ kind: "recorded", outcome });
    });
  });

  const oneSchoolLine = (text: string): string => `one_school | | | ${text}`;

  const oneSchoolNoteText = (school: string | null): string =>
    school === null
      ? "Isian AI menilai lomba ini hanya untuk siswa satu sekolah. Periksa dulu."
      : `Isian AI menilai lomba ini hanya untuk siswa satu sekolah: ${school}. Periksa dulu.`;

  const oneSchoolNotesIn = (notes: string[]): string[] =>
    notes.filter((note) => note.includes("hanya untuk siswa satu sekolah"));

  it.each<[string, string]>([
    ["SMAN 1 Malang", "draft_created"],
    ["SMA/SMK se-Kota Malang", "draft_created"],
    ["SMA di Kota Malang", "draft_created"],
    ["SMA SMK Malang", "draft_created"],
    ["none", "draft_created"],
  ])("ends a post for pupils whose line says %s as %s", async (text, outcome) => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      const cabang = [cabangOf(suffix, PUPILS)];
      stageAnswer(suffix, { cabang, readingChecks: [oneSchoolLine(text)] });

      const result = await runPost(tx, promoPostOf(suffix));

      expect(result).toMatchObject({ kind: "recorded", outcome });
    });
  });

  it("makes a draft with the note for a post for one school when a picture was not seen", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageSlides([DOWNLOADED_PNG]);
      const cabang = [cabangOf(suffix, PUPILS)];
      const readingChecks = [oneSchoolLine("SMAN 1 Malang")];
      const answer = answerOf(suffix, { cabang, readingChecks });
      state.create.mockResolvedValue(replyWithAnswer(answer));

      const result = await runPost(tx, carouselOf(suffix, 2));

      expect(result).toMatchObject({ kind: "recorded", outcome: "draft_created" });
      const row = await competitionOf(tx, recordedDraftIdOf(result));
      expect(oneSchoolNotesIn(notesOf(row).notes)).toEqual([oneSchoolNoteText("SMAN 1 Malang")]);
    });
  });

  it.each<[string, string, Record<string, unknown>, string | null]>([
    ["a school of a post for pupils", oneSchoolLine("SMAN 1 Malang"), PUPILS, "SMAN 1 Malang"],
    ["a line without a name", "one_school | | |", PUPILS, null],
    [
      "a school beside a cabang with no audience",
      oneSchoolLine("SMAN 1 Malang"),
      { audience: [] },
      "SMAN 1 Malang",
    ],
    [
      "a school beside a cabang for anyone",
      oneSchoolLine("SMAN 1 Malang"),
      { audience: ["sma_smk", "umum"] },
      "SMAN 1 Malang",
    ],
    ["a school in the cabang slot only", "one_school | | SMAN 1 Malang |", PUPILS, null],
    [
      "a group of schools",
      oneSchoolLine("SMA/SMK se-Kota Malang"),
      PUPILS,
      "SMA/SMK se-Kota Malang",
    ],
    ["a school in a city", oneSchoolLine("SMA di Kota Malang"), PUPILS, "SMA di Kota Malang"],
    ["a list of schools without a sign", oneSchoolLine("SMA SMK Malang"), PUPILS, "SMA SMK Malang"],
    [
      "a name without a kind of school",
      oneSchoolLine("Taruna Nusantara"),
      PUPILS,
      "Taruna Nusantara",
    ],
  ])("tells staff once of %s on the draft", async (_case, line, overrides, school) => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      const cabang = [cabangOf(suffix, overrides)];
      stageAnswer(suffix, { cabang, readingChecks: [line] });

      const result = await runPost(tx, promoPostOf(suffix));

      expect(result).toMatchObject({ kind: "recorded" });
      const row = await competitionOf(tx, recordedDraftIdOf(result));
      expect(oneSchoolNotesIn(notesOf(row).notes)).toEqual([oneSchoolNoteText(school)]);
    });
  });

  it.each(["one_school | | Poster | none", "one_school | | | tidak ada"])(
    "gives no note on one school for the line %j",
    async (line) => {
      const suffix = freshPart();
      await inRollback(async (tx) => {
        stageAnswer(suffix, { readingChecks: [line] });

        const result = await runPost(tx, promoPostOf(suffix));

        const row = await competitionOf(tx, recordedDraftIdOf(result));
        expect(oneSchoolNotesIn(notesOf(row).notes)).toEqual([]);
      });
    },
  );

  it.each<[string, string[], string | null]>([
    ["only the second answer holds the line", [], "SMAN 2 Malang"],
    ["both answers hold one", [oneSchoolLine("SMAN 1 Malang")], "SMAN 1 Malang"],
    ["the first names no school", ["one_school | | |"], null],
  ])("gives one note on one school when %s", async (_case, firstChecks, school) => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      state.downloadImage.mockResolvedValue(DOWNLOADED_PNG);
      const first = answerOf(suffix, {
        cabang: [namedCabang(suffix, "A", MISSING_AMOUNT)],
        readingChecks: firstChecks,
      });
      const second = answerOf(suffix, {
        cabang: [namedCabang(suffix, "A", PRINTED_AMOUNT)],
        readingChecks: [oneSchoolLine("SMAN 2\u0000 Malang")],
      });
      state.create
        .mockResolvedValueOnce(replyWithAnswer(first))
        .mockResolvedValueOnce(replyWithAnswer(second));

      const result = await runPost(tx, promoPostOf(suffix));

      expect(state.create).toHaveBeenCalledTimes(2);
      const { notes } = notesOf(await competitionOf(tx, recordedDraftIdOf(result)));
      expect(oneSchoolNotesIn(notes)).toEqual([oneSchoolNoteText(school)]);
    });
  });

  const posterAndWebinar = (suffix: string, posterClose: Record<string, unknown>) => [
    namedCabang(suffix, "Poster", { prizes: WINNER_PRIZES, ...posterClose }),
    namedCabang(suffix, "Webinar", {
      prizes: [{ title: "Semua Peserta:", text: "E-sertifikat" }],
    }),
  ];

  it.each<[string, Record<string, unknown>, string]>([
    ["has closed", PAST_CLOSE, "not_lomba"],
    ["is open", {}, "draft_created"],
  ])(
    "ends a webinar beside a Poster with a prize that %s as %s",
    async (_case, posterClose, outcome) => {
      const suffix = freshPart();
      await inRollback(async (tx) => {
        const cabang = posterAndWebinar(suffix, posterClose);
        stageAnswer(suffix, { cabang, readingChecks: ["not_lomba | | | no_entry"] });

        const result = await runPost(tx, promoPostOf(suffix));

        expect(result).toMatchObject({ kind: "recorded", outcome });
      });
    },
  );

  it("ends a post whose cabang have all closed as closed beside a not_lomba line", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      const cabang = [cabangOf(suffix, { prizes: WINNER_PRIZES, ...PAST_CLOSE })];
      stageAnswer(suffix, { cabang, readingChecks: ["not_lomba | | | no_entry"] });

      const result = await runPost(tx, promoPostOf(suffix));

      expect(result).toEqual({ kind: "recorded", outcome: "closed", draftId: null });
    });
  });

  it("tells the not_lomba line of a second answer when only a closed cabang shows a prize", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      state.downloadImage.mockResolvedValue(DOWNLOADED_PNG);
      const [poster] = posterAndWebinar(suffix, PAST_CLOSE);
      const webinarOf = (price: Record<string, unknown>) => namedCabang(suffix, "Webinar", price);
      const first = [poster ?? {}, webinarOf(MISSING_AMOUNT)];
      const second = answerOf(suffix, {
        cabang: [poster ?? {}, webinarOf(PRINTED_AMOUNT)],
        readingChecks: ["not_lomba | | | no_entry"],
      });
      state.create
        .mockResolvedValueOnce(replyWithCabang(suffix, ...first))
        .mockResolvedValueOnce(replyWithAnswer(second));

      const result = await runPost(tx, promoPostOf(suffix));

      const { notes } = notesOf(await competitionOf(tx, recordedDraftIdOf(result)));
      expect(notes.filter((note) => note === IGNORED_NOT_LOMBA_NOTE_TEXT)).toHaveLength(1);
    });
  });

  it("ignores a not_lomba line beside a cabang with a prize and a way to register", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      const cabang = [cabangOf(suffix, { prizes: WINNER_PRIZES })];
      stageAnswer(suffix, { cabang, readingChecks: ["not_lomba | | | no_entry"] });
      const post = promoPostOf(suffix);

      const result = await runPost(tx, post);

      expect(result).toMatchObject({ outcome: "draft_created" });
      const row = await competitionOf(tx, recordedDraftIdOf(result));
      expect(notesOf(row).notes).not.toContain(NO_PRIZE_NOTE_TEXT);
      expect(notesOf(row).notes).not.toContain(IGNORED_NOT_LOMBA_NOTE_TEXT);
      expect(loggerSpies.info).toHaveBeenCalledWith("instagram.worker.not_lomba_ignored", {
        postId: post.id,
        reason: "no_entry",
      });
    });
  });

  const REASONS_A_CABANG_KEEPS = ["not_judged", "no_winners"];

  // The stock cabang holds a link to register and no prize.
  it.each(REASONS_A_CABANG_KEEPS)(
    "makes a draft with both notes when %s stands beside a cabang with no prize",
    async (reason) => {
      const suffix = freshPart();
      await inRollback(async (tx) => {
        stageAnswer(suffix, { readingChecks: [`not_lomba | | | ${reason}`] });
        const post = promoPostOf(suffix);

        const result = await runPost(tx, post);

        expect(result).toMatchObject({ outcome: "draft_created" });
        const { notes } = notesOf(await competitionOf(tx, recordedDraftIdOf(result)));
        expect(notes).toContain(IGNORED_NOT_LOMBA_NOTE_TEXT);
        expect(notes).toContain(NO_PRIZE_NOTE_TEXT);
        expect(loggerSpies.info).toHaveBeenCalledWith("instagram.worker.not_lomba_ignored", {
          postId: post.id,
          reason,
        });
      });
    },
  );

  it.each(REASONS_A_CABANG_KEEPS)("ends a post without a cabang for %s", async (reason) => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageAnswer(suffix, { cabang: [], readingChecks: [`not_lomba | | | ${reason}`] });

      const result = await runPost(tx, promoPostOf(suffix));

      expect(result).toEqual({ kind: "recorded", outcome: "not_lomba", draftId: null });
    });
  });

  it("ends a post for no_entry beside a cabang with no prize", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageAnswer(suffix, { readingChecks: ["not_lomba | | | no_entry"] });

      const result = await runPost(tx, promoPostOf(suffix));

      expect(result).toEqual({ kind: "recorded", outcome: "not_lomba", draftId: null });
    });
  });

  it.each(REASONS_A_CABANG_KEEPS)(
    "gives no not_lomba note for %s beside a cabang with a prize and a way to register",
    async (reason) => {
      const suffix = freshPart();
      await inRollback(async (tx) => {
        const cabang = [cabangOf(suffix, { prizes: WINNER_PRIZES })];
        stageAnswer(suffix, { cabang, readingChecks: [`not_lomba | | | ${reason}`] });

        const result = await runPost(tx, promoPostOf(suffix));

        expect(result).toMatchObject({ outcome: "draft_created" });
        const { notes } = notesOf(await competitionOf(tx, recordedDraftIdOf(result)));
        expect(notes).not.toContain(IGNORED_NOT_LOMBA_NOTE_TEXT);
      });
    },
  );

  const collectionPartsOf = (links: string[]): AnswerParts => ({
    cabang: links.map((link, index) =>
      cabangOf(link, { competition_title: `C${index}`, registration_link: link }),
    ),
    readingChecks: ["collection | | | Lomba Cerpen ; Lomba Pidato"],
  });
  const TWO_SITES = ["https://cerpen.example.org/daftar", "https://pidato.example.net/daftar"];

  it("makes a draft for a collection line whose links share one site", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      const links = [`https://bit.ly/a-${suffix}`, `https://bit.ly/b-${suffix}`];
      stageAnswer(suffix, collectionPartsOf(links));
      const post = promoPostOf(suffix);

      const result = await runPost(tx, post);

      expect(result).toMatchObject({ outcome: "draft_created" });
      const row = await competitionOf(tx, recordedDraftIdOf(result));
      expect(notesOf(row).notes).toContain(UNPROVEN_COLLECTION_NOTE_TEXT);
      expect(loggerSpies.info).toHaveBeenCalledWith("instagram.worker.collection_unproven", {
        postId: post.id,
      });
    });
  });

  it("makes a draft for a collection line whose links are on two shared hosts", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      const links = [`https://forms.gle/a-${suffix}`, `https://docs.google.com/forms/b-${suffix}`];
      stageAnswer(suffix, collectionPartsOf(links));

      const result = await runPost(tx, promoPostOf(suffix));

      expect(result).toMatchObject({ outcome: "draft_created" });
    });
  });

  it("makes no draft for a collection with sign-up links on two sites", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageAnswer(suffix, collectionPartsOf(TWO_SITES));
      const post = promoPostOf(suffix);

      const result = await runPost(tx, post);

      expect(result).toEqual({ kind: "recorded", outcome: "not_lomba", draftId: null });
      expect(await workerDraftsOf(tx)).toHaveLength(0);
      expect(loggerSpies.info).toHaveBeenCalledWith("instagram.worker.not_lomba", {
        postId: post.id,
        reason: "several_lomba",
      });
    });
  });

  it("reads a collection again later when a picture was not seen", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageSlides([DOWNLOADED_PNG]);
      const answer = answerOf(suffix, collectionPartsOf(TWO_SITES));
      state.create.mockResolvedValue(replyWithAnswer(answer));
      const post = carouselOf(suffix, 2);

      const result = await runPost(tx, post);

      await expectEndedAsReadingFailed(tx, post, result);
    });
  });

  it("reads a post once more for a missing price and takes it from the second answer", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      state.downloadImage.mockResolvedValue(DOWNLOADED_PNG);
      const second = [
        namedCabang(suffix, "A", PRINTED_AMOUNT),
        namedCabang(suffix, "B", PRINTED_AMOUNT),
      ];
      state.create
        .mockResolvedValueOnce(replyWithCabang(suffix, namedCabang(suffix, "A", MISSING_AMOUNT)))
        .mockResolvedValueOnce(replyWithCabang(suffix, ...second));
      const post = promoPostOf(suffix);

      const result = await runPost(tx, post);

      expect(state.create).toHaveBeenCalledTimes(2);
      expect((await callDayOf(tx, "2026-12-03"))?.calls).toBe(2);
      expect((await seenRowOf(tx, post.id))?.modelCalls).toBe(2);
      const draftId = recordedDraftIdOf(result);
      const rows = await cabangRowsInOrder(tx, draftId);
      expect(rows.map((entry) => entry.title)).toEqual(["A"]);
      expect(await feeAmountsOf(tx, rows[0]?.id)).toEqual([50_000]);
      const row = await competitionOf(tx, draftId);
      expect(notesOf(row).notes.join("\n")).not.toContain(UNREAD_FEE_NOTE_TEXT);
    });
  });

  type SecondReading = {
    first: (suffix: string) => Array<Record<string, unknown>>;
    stageSecond: (suffix: string) => void;
    modelCalls: number;
    // The log line on the second reading, beside the post id.
    logged: [string, Record<string, string | number>];
  };

  const prices = (filled: number, notFilled: number): SecondReading["logged"] => [
    "instagram.worker.second_reading_prices",
    { filled, notFilled },
  ];
  const failed = (error: string): SecondReading["logged"] => [
    "instagram.worker.second_reading_failed",
    { error },
  ];
  const oneMissingWithPrize = (suffix: string) => [
    namedCabang(suffix, "A", { ...MISSING_AMOUNT, prizes: WINNER_PRIZES }),
  ];
  const bothMissing = (suffix: string) => [
    namedCabang(suffix, "A", MISSING_AMOUNT),
    namedCabang(suffix, "B", MISSING_AMOUNT),
  ];

  const oneMissing = (suffix: string) => [namedCabang(suffix, "A", MISSING_AMOUNT)];
  const answersSecond = (suffix: string, ...cabang: Array<Record<string, unknown>>): void => {
    state.create.mockResolvedValueOnce(replyWithCabang(suffix, ...cabang));
  };
  const keyRefusal = () =>
    Anthropic.APIError.generate(
      401,
      { type: "error", error: { type: "authentication_error", message: "x" } },
      "x",
      new Headers(),
    );

  it.each<[string, SecondReading]>([
    [
      "still misses an amount",
      {
        first: oneMissing,
        stageSecond: (suffix) =>
          answersSecond(
            suffix,
            namedCabang(suffix, "A", MISSING_AMOUNT),
            namedCabang(suffix, "B", MISSING_AMOUNT),
          ),
        modelCalls: 2,
        logged: prices(0, 1),
      },
    ],
    [
      "says the price is free",
      {
        first: oneMissing,
        stageSecond: (suffix) => answersSecond(suffix, namedCabang(suffix, "A", {})),
        modelCalls: 2,
        logged: prices(0, 1),
      },
    ],
    [
      "says no price is stated",
      {
        first: oneMissing,
        stageSecond: (suffix) =>
          answersSecond(suffix, namedCabang(suffix, "A", { fee_state: "not_stated" })),
        modelCalls: 2,
        logged: prices(0, 1),
      },
    ],
    [
      "gives no price state",
      {
        first: oneMissing,
        stageSecond: (suffix) =>
          answersSecond(suffix, namedCabang(suffix, "A", { ...PRINTED_AMOUNT, fee_state: "" })),
        modelCalls: 2,
        logged: prices(0, 1),
      },
    ],
    [
      "gives an amount of 0",
      {
        first: oneMissing,
        stageSecond: (suffix) =>
          answersSecond(
            suffix,
            namedCabang(suffix, "A", {
              fee_state: "stated",
              fee_waves: [{ amount_idr: 0, until: DATE_NOT_PRINTED }],
            }),
          ),
        modelCalls: 2,
        logged: prices(0, 1),
      },
    ],
    [
      "holds a fee line that names the cabang",
      {
        first: oneMissing,
        stageSecond: (suffix) => {
          const cabang = [namedCabang(suffix, "A", PRINTED_AMOUNT)];
          const readingChecks = ["differ | fee | A | poster: Rp50.000; caption: Rp60.000"];
          const answer = answerOf(suffix, { cabang, readingChecks });
          state.create.mockResolvedValueOnce(replyWithAnswer(answer));
        },
        modelCalls: 2,
        logged: prices(0, 1),
      },
    ],
    [
      "holds a fee line that names no cabang",
      {
        first: bothMissing,
        stageSecond: (suffix) => {
          const cabang = [
            namedCabang(suffix, "A", PRINTED_AMOUNT),
            namedCabang(suffix, "B", PRINTED_AMOUNT),
          ];
          const readingChecks = ["differ | fee |  | poster: Rp50.000; caption: Rp60.000"];
          const answer = answerOf(suffix, { cabang, readingChecks });
          state.create.mockResolvedValueOnce(replyWithAnswer(answer));
        },
        modelCalls: 2,
        logged: prices(0, 2),
      },
    ],
    [
      "loses the price of one of two cabang",
      {
        first: bothMissing,
        stageSecond: (suffix) =>
          answersSecond(
            suffix,
            namedCabang(suffix, "A", PRINTED_AMOUNT),
            namedCabang(suffix, "B", { fee_state: "not_stated" }),
          ),
        modelCalls: 2,
        logged: prices(1, 1),
      },
    ],
    [
      "times out",
      {
        first: oneMissing,
        stageSecond: () => {
          state.create.mockRejectedValueOnce(new Anthropic.APIConnectionTimeoutError());
        },
        modelCalls: 2,
        logged: failed("repost_reading_timeout"),
      },
    ],
    [
      "is refused for the key",
      {
        first: oneMissing,
        stageSecond: () => {
          state.create.mockRejectedValueOnce(keyRefusal());
        },
        modelCalls: 1,
        logged: failed("repost_reading_failed"),
      },
    ],
    [
      "cannot be built into a reading",
      {
        first: oneMissing,
        stageSecond: () => {
          state.create.mockResolvedValueOnce({ stop_reason: "end_turn", content: [] });
        },
        modelCalls: 2,
        logged: failed("TypeError"),
      },
    ],
  ])("drafts the first answer with a note when the second one %s", async (_case, reading) => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      state.downloadImage.mockResolvedValue(DOWNLOADED_PNG);
      const first = reading.first(suffix);
      state.create.mockResolvedValueOnce(replyWithCabang(suffix, ...first));
      reading.stageSecond(suffix);
      const post = promoPostOf(suffix);

      const result = await runPost(tx, post);

      expect(state.create).toHaveBeenCalledTimes(2);
      const draftId = recordedDraftIdOf(result);
      const rows = await cabangRowsInOrder(tx, draftId);
      expect(rows).toHaveLength(first.length);
      expect(rows[0]?.feeState).not.toBe("free");
      const row = await competitionOf(tx, draftId);
      expect(notesOf(row).notes.join("\n")).toContain(UNREAD_FEE_NOTE_TEXT);
      const seen = await seenRowOf(tx, post.id);
      expect(seen?.attempts).toBe(0);
      expect(seen?.modelCalls).toBe(reading.modelCalls);
      const [event, details] = reading.logged;
      const logCalls = [...loggerSpies.info.mock.calls, ...loggerSpies.warn.mock.calls];
      expect(logCalls).toContainEqual([event, { postId: post.id, ...details }]);
    });
  });

  it.each<[string, Omit<SecondReading, "modelCalls" | "logged">]>([
    [
      "holds fewer cabang",
      {
        first: (suffix) => [...oneMissing(suffix), namedCabang(suffix, "B", {})],
        stageSecond: (suffix) => answersSecond(suffix, namedCabang(suffix, "A", PRINTED_AMOUNT)),
      },
    ],
    [
      "loses the sign-up link of the first",
      {
        first: oneMissing,
        stageSecond: (suffix) =>
          answersSecond(
            suffix,
            namedCabang(suffix, "A", { ...PRINTED_AMOUNT, registration_link: "" }),
          ),
      },
    ],
    [
      "loses the prize of the first",
      {
        first: oneMissingWithPrize,
        stageSecond: (suffix) => answersSecond(suffix, namedCabang(suffix, "A", PRINTED_AMOUNT)),
      },
    ],
    [
      "would end the post as closed",
      {
        first: oneMissing,
        stageSecond: (suffix) =>
          answersSecond(suffix, namedCabang(suffix, "A", { ...PRINTED_AMOUNT, ...PAST_CLOSE })),
      },
    ],
  ])("takes only the price when the second one %s", async (_case, reading) => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      state.downloadImage.mockResolvedValue(DOWNLOADED_PNG);
      const first = reading.first(suffix);
      state.create.mockResolvedValueOnce(replyWithCabang(suffix, ...first));
      reading.stageSecond(suffix);
      const post = promoPostOf(suffix);

      const result = await runPost(tx, post);

      const draftId = recordedDraftIdOf(result);
      const rows = await cabangRowsInOrder(tx, draftId);
      expect(rows).toHaveLength(first.length);
      expect(await feeAmountsOf(tx, rows[0]?.id)).toEqual([50_000]);
      const row = await competitionOf(tx, draftId);
      expect(notesOf(row).notes.join("\n")).not.toContain(UNREAD_FEE_NOTE_TEXT);
      expect(loggerSpies.info).toHaveBeenCalledWith("instagram.worker.second_reading_prices", {
        postId: post.id,
        filled: 1,
        notFilled: 0,
      });
    });
  });

  it("fills the price of one cabang and keeps the close date, the prizes, the way to register and the link of the first answer", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      const prizes = [
        { title: "Juara 1", text: "Rp500.000" },
        { title: "Juara 2", text: "Rp300.000" },
        { title: "Juara 3", text: "Rp200.000" },
      ];
      const instructions = "Isi formulir lalu kirim berkas.";
      const first = namedCabang(suffix, "A", {
        ...MISSING_AMOUNT,
        prizes,
        registration_instructions: instructions,
      });
      const second = namedCabang(suffix, "A", {
        ...PRINTED_AMOUNT,
        registration_close: closeOn(10, 12, 2026),
        prizes: prizes.slice(0, 1),
        registration_instructions: "",
        registration_link: linkOf(`lain-${suffix}`),
      });
      state.downloadImage.mockResolvedValue(DOWNLOADED_PNG);
      state.create
        .mockResolvedValueOnce(replyWithCabang(suffix, first))
        .mockResolvedValueOnce(replyWithCabang(suffix, second));

      const result = await runPost(tx, promoPostOf(suffix));

      const draftId = recordedDraftIdOf(result);
      const [row] = await cabangRowsInOrder(tx, draftId);
      expect(row).toMatchObject({
        feeState: "stated",
        registrationEndAt: new Date("2026-12-20T23:59:00+07:00"),
        registrationInstructions: instructions,
        registrationUrl: linkOf(`${suffix}-A`),
      });
      expect(await feeAmountsOf(tx, row?.id)).toEqual([50_000]);
      const storedPrizes = await tx
        .select()
        .from(schema.competitionPrizes)
        .where(eq(schema.competitionPrizes.competitionId, draftId));
      expect(storedPrizes.map((prize) => prize.title).sort()).toEqual([
        "Juara 1",
        "Juara 2",
        "Juara 3",
      ]);
    });
  });

  it("keeps the note on the cabang whose price the second answer does not state and leaves a free cabang free", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      state.downloadImage.mockResolvedValue(DOWNLOADED_PNG);
      const first = [namedCabang(suffix, "A", MISSING_AMOUNT), namedCabang(suffix, "B", {})];
      const second = [namedCabang(suffix, "A", {}), namedCabang(suffix, "B", PRINTED_AMOUNT)];
      state.create
        .mockResolvedValueOnce(replyWithCabang(suffix, ...first))
        .mockResolvedValueOnce(replyWithCabang(suffix, ...second));

      const result = await runPost(tx, promoPostOf(suffix));

      const draftId = recordedDraftIdOf(result);
      const [a, b] = await cabangRowsInOrder(tx, draftId);
      expect(a?.feeState).not.toBe("free");
      expect(b?.feeState).toBe("free");
      expect(await feeAmountsOf(tx, a?.id)).toEqual([]);
      expect(await feeAmountsOf(tx, b?.id)).toEqual([]);
      const { notes } = notesOf(await competitionOf(tx, draftId));
      const feeNotes = notes.filter((note) => note.includes(UNREAD_FEE_NOTE_TEXT));
      expect(feeNotes).toEqual([`Cabang "A": ${UNREAD_FEE_NOTE_TEXT}`]);
    });
  });

  it("gives each of two cabang its own price when the second answer holds them in another order", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      state.downloadImage.mockResolvedValue(DOWNLOADED_PNG);
      const priceOf = (amount: number) => ({
        fee_state: "stated",
        fee_waves: [{ amount_idr: amount, until: DATE_NOT_PRINTED }],
      });
      const second = [
        namedCabang(suffix, "B", priceOf(70_000)),
        namedCabang(suffix, "A", priceOf(50_000)),
      ];
      state.create
        .mockResolvedValueOnce(replyWithCabang(suffix, ...bothMissing(suffix)))
        .mockResolvedValueOnce(replyWithCabang(suffix, ...second));

      const result = await runPost(tx, promoPostOf(suffix));

      const [a, b] = await cabangRowsInOrder(tx, recordedDraftIdOf(result));
      expect([a?.title, b?.title]).toEqual(["A", "B"]);
      expect(await feeAmountsOf(tx, a?.id)).toEqual([50_000]);
      expect(await feeAmountsOf(tx, b?.id)).toEqual([70_000]);
    });
  });

  it.each<[string, string]>([
    ["no_entry", "not_lomba | | | no_entry"],
    ["a collection", "collection | | | Lomba Esai ; Lomba Pidato"],
  ])("leaves the note of a second answer that ends in %s on the draft", async (kind, line) => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      state.downloadImage.mockResolvedValue(DOWNLOADED_PNG);
      const second = answerOf(suffix, { cabang: oneMissing(suffix), readingChecks: [line] });
      state.create
        .mockResolvedValueOnce(replyWithCabang(suffix, ...oneMissing(suffix)))
        .mockResolvedValueOnce(replyWithAnswer(second));

      const result = await runPost(tx, promoPostOf(suffix));

      const { notes } = notesOf(await competitionOf(tx, recordedDraftIdOf(result)));
      const expected =
        kind === "no_entry" ? IGNORED_NOT_LOMBA_NOTE_TEXT : UNPROVEN_COLLECTION_NOTE_TEXT;
      expect(notes.filter((note) => note === expected)).toHaveLength(1);
    });
  });

  it("gives no not_lomba note when both answers hold the line beside a prize and a way to register", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      state.downloadImage.mockResolvedValue(DOWNLOADED_PNG);
      const cabang = [namedCabang(suffix, "A", { ...MISSING_AMOUNT, prizes: WINNER_PRIZES })];
      const readingChecks = ["not_lomba | | | no_entry"];
      const answer = answerOf(suffix, { cabang, readingChecks });
      state.create.mockResolvedValue(replyWithAnswer(answer));

      const result = await runPost(tx, promoPostOf(suffix));

      expect(state.create).toHaveBeenCalledTimes(2);
      const { notes } = notesOf(await competitionOf(tx, recordedDraftIdOf(result)));
      expect(notes.filter((note) => note === IGNORED_NOT_LOMBA_NOTE_TEXT)).toHaveLength(0);
    });
  });

  it("gives no not_lomba note when only the second answer holds the line", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      state.downloadImage.mockResolvedValue(DOWNLOADED_PNG);
      const first = [namedCabang(suffix, "A", { ...MISSING_AMOUNT, prizes: WINNER_PRIZES })];
      const second = answerOf(suffix, {
        cabang: [namedCabang(suffix, "A", PRINTED_AMOUNT)],
        readingChecks: ["not_lomba | | | no_entry"],
      });
      state.create
        .mockResolvedValueOnce(replyWithCabang(suffix, ...first))
        .mockResolvedValueOnce(replyWithAnswer(second));

      const result = await runPost(tx, promoPostOf(suffix));

      const { notes } = notesOf(await competitionOf(tx, recordedDraftIdOf(result)));
      expect(notes).not.toContain(IGNORED_NOT_LOMBA_NOTE_TEXT);
    });
  });

  it("leaves a note once when both answers hold its line", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      state.downloadImage.mockResolvedValue(DOWNLOADED_PNG);
      const readingChecks = ["collection | | | Lomba Esai ; Lomba Pidato"];
      const answer = answerOf(suffix, { cabang: oneMissing(suffix), readingChecks });
      state.create.mockResolvedValue(replyWithAnswer(answer));

      const result = await runPost(tx, promoPostOf(suffix));

      expect(state.create).toHaveBeenCalledTimes(2);
      const { notes } = notesOf(await competitionOf(tx, recordedDraftIdOf(result)));
      expect(notes.filter((note) => note === UNPROVEN_COLLECTION_NOTE_TEXT)).toHaveLength(1);
    });
  });

  const pricedAt = (...amounts: number[]) => ({
    fee_state: "stated",
    fee_waves: amounts.map((amount_idr) => ({ amount_idr, until: DATE_NOT_PRINTED })),
  });
  const otherPriceNoteOf = (list: string): string =>
    `Isian AI membaca ulang postingan ini dan menemukan biaya lain: ${list}. Periksa postingannya.`;
  const otherPriceNotesOf = (notes: string[]): string[] =>
    notes.filter((note) => note.includes("menemukan biaya lain"));

  // The draft of a post whose two readings give these answers.
  const draftFromTwoAnswers = async (
    tx: Database,
    suffix: string,
    first: AnswerParts,
    second: AnswerParts,
  ) => {
    state.downloadImage.mockResolvedValue(DOWNLOADED_PNG);
    state.create
      .mockResolvedValueOnce(replyWithAnswer(answerOf(suffix, first)))
      .mockResolvedValueOnce(replyWithAnswer(answerOf(suffix, second)));
    const draftId = recordedDraftIdOf(await runPost(tx, promoPostOf(suffix)));
    const rows = await cabangRowsInOrder(tx, draftId);
    const amounts = await Promise.all(rows.map((row) => feeAmountsOf(tx, row.id)));
    const { notes } = notesOf(await competitionOf(tx, draftId));
    return { rows, amounts, notes };
  };

  it.each<[string, Record<string, unknown>, string, number[]]>([
    ["free", {}, "free", []],
    ["not stated", { fee_state: "not_stated" }, "not_stated", []],
    ["another amount", pricedAt(40_000), "stated", [40_000]],
  ])(
    "tells staff of a price only the second reading holds when the first says %s",
    async (_case, firstPrice, feeState, firstAmounts) => {
      const suffix = freshPart();
      await inRollback(async (tx) => {
        const first = [...oneMissing(suffix), namedCabang(suffix, "Poster", firstPrice)];
        const second = [
          namedCabang(suffix, "A", pricedAt(25_000)),
          namedCabang(suffix, "Poster", PRINTED_AMOUNT),
        ];

        const draft = await draftFromTwoAnswers(tx, suffix, { cabang: first }, { cabang: second });

        expect(draft.rows[1]?.feeState).toBe(feeState);
        expect(draft.amounts).toEqual([[25_000], firstAmounts]);
        expect(otherPriceNotesOf(draft.notes)).toEqual([otherPriceNoteOf("Poster Rp 50.000")]);
      });
    },
  );

  it("tells the prices of every cabang the draft does not hold in one note", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      const second = [
        namedCabang(suffix, "A", pricedAt(25_000)),
        namedCabang(suffix, "Poster", PRINTED_AMOUNT),
        namedCabang(suffix, "Puisi", pricedAt(20_000, 30_000)),
      ];

      const draft = await draftFromTwoAnswers(
        tx,
        suffix,
        { cabang: oneMissing(suffix) },
        { cabang: second },
      );

      expect(draft.amounts).toEqual([[25_000]]);
      expect(otherPriceNotesOf(draft.notes)).toEqual([
        otherPriceNoteOf("Poster Rp 50.000, Puisi Rp 20.000 dan Rp 30.000"),
      ]);
    });
  });

  it("gives no price to the single cabang of another name and tells staff", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      const first = [namedCabang(suffix, "Lomba Esai", MISSING_AMOUNT)];
      const second = [namedCabang(suffix, "Lomba Poster", PRINTED_AMOUNT)];

      const draft = await draftFromTwoAnswers(tx, suffix, { cabang: first }, { cabang: second });

      expect(draft.amounts).toEqual([[]]);
      expect(draft.notes.join("\n")).toContain(UNREAD_FEE_NOTE_TEXT);
      expect(otherPriceNotesOf(draft.notes)).toEqual([otherPriceNoteOf("Lomba Poster Rp 50.000")]);
    });
  });

  it.each<[string, string, string]>([
    ["holds the first name", "Poster", "Lomba Poster Nasional"],
    ["is held by the first name", "Lomba Poster Nasional", "Poster"],
    ["is empty", "Poster", ""],
    ["fills an empty first name", "", "Poster"],
  ])(
    "gives the single cabang its price when the second name %s",
    async (_case, firstName, secondName) => {
      const suffix = freshPart();
      await inRollback(async (tx) => {
        const first = [namedCabang(suffix, firstName, MISSING_AMOUNT)];
        const second = [namedCabang(suffix, secondName, PRINTED_AMOUNT)];

        const draft = await draftFromTwoAnswers(tx, suffix, { cabang: first }, { cabang: second });

        expect(draft.amounts).toEqual([[50_000]]);
        expect(otherPriceNotesOf(draft.notes)).toEqual([]);
      });
    },
  );

  it.each<[string, string]>([
    ["names the cabang", "differ | fee | A | poster: Rp50.000; caption: Rp60.000"],
    ["names no cabang", "differ | fee |  | poster: Rp50.000; caption: Rp60.000"],
  ])(
    "leaves the price empty and tells staff when a fee line of the first answer %s",
    async (_case, line) => {
      const suffix = freshPart();
      await inRollback(async (tx) => {
        const first = { cabang: oneMissing(suffix), readingChecks: [line] };
        const second = { cabang: [namedCabang(suffix, "A", pricedAt(25_000))] };

        const draft = await draftFromTwoAnswers(tx, suffix, first, second);

        expect(draft.amounts).toEqual([[]]);
        expect(otherPriceNotesOf(draft.notes)).toEqual([otherPriceNoteOf("A Rp 25.000")]);
        expect(loggerSpies.info).toHaveBeenCalledWith("instagram.worker.second_reading_prices", {
          postId: expect.any(String),
          filled: 0,
          notFilled: 1,
        });
      });
    },
  );

  it("tells no other price when the draft holds every amount of the second reading", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      const poster = namedCabang(suffix, "Poster", pricedAt(40_000));
      const first = [...oneMissing(suffix), poster];
      const second = [namedCabang(suffix, "A", pricedAt(25_000)), poster];

      const draft = await draftFromTwoAnswers(tx, suffix, { cabang: first }, { cabang: second });

      expect(draft.amounts).toEqual([[25_000], [40_000]]);
      expect(otherPriceNotesOf(draft.notes)).toEqual([]);
    });
  });

  it("tells no price of a cabang that has closed", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      const closed = namedCabang(suffix, "B", { ...pricedAt(40_000), ...PAST_CLOSE });
      const first = [...oneMissing(suffix), closed];
      const second = [
        namedCabang(suffix, "A", pricedAt(25_000)),
        namedCabang(suffix, "B", PRINTED_AMOUNT),
      ];

      const draft = await draftFromTwoAnswers(tx, suffix, { cabang: first }, { cabang: second });

      expect(draft.rows.map((row) => row.title)).toEqual(["A"]);
      expect(otherPriceNotesOf(draft.notes)).toEqual([]);
    });
  });

  const disputedFeeNoteOf = (list: string): string =>
    `Isian AI membaca ulang postingan ini dan melihat biaya yang berbeda: ${list}. Periksa postingannya.`;
  const disputedFeeNotesOf = (notes: string[]): string[] =>
    notes.filter((note) => note.includes("melihat biaya yang berbeda"));
  const disputedLine = (cabang: string): string =>
    `differ | fee | ${cabang} | poster: 35000 ; caption: 25000`;

  it("tells a price the sources differ on beside the price the draft holds", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      const first = [...oneMissing(suffix), namedCabang(suffix, "Poster", pricedAt(25_000))];
      const second = {
        cabang: [
          namedCabang(suffix, "A", pricedAt(10_000)),
          namedCabang(suffix, "Poster", pricedAt(25_000)),
        ],
        readingChecks: [disputedLine("Poster")],
      };

      const draft = await draftFromTwoAnswers(tx, suffix, { cabang: first }, second);

      expect(draft.amounts).toEqual([[10_000], [25_000]]);
      expect(disputedFeeNotesOf(draft.notes)).toEqual([
        disputedFeeNoteOf("Poster Rp 35.000 dan Rp 25.000"),
      ]);
      expect(otherPriceNotesOf(draft.notes)).toEqual([]);
    });
  });

  it("tells a price the second answer gives only in a fee line", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      const second = { cabang: oneMissing(suffix), readingChecks: [disputedLine("A")] };

      const draft = await draftFromTwoAnswers(tx, suffix, { cabang: oneMissing(suffix) }, second);

      expect(draft.amounts).toEqual([[]]);
      expect(draft.notes.join("\n")).toContain(UNREAD_FEE_NOTE_TEXT);
      expect(disputedFeeNotesOf(draft.notes)).toEqual([
        disputedFeeNoteOf("A Rp 35.000 dan Rp 25.000"),
      ]);
    });
  });

  it("names no cabang for a fee line on no cabang", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      const second = { cabang: bothMissing(suffix), readingChecks: [disputedLine("")] };

      const draft = await draftFromTwoAnswers(tx, suffix, { cabang: oneMissing(suffix) }, second);

      expect(disputedFeeNotesOf(draft.notes)).toEqual([
        disputedFeeNoteOf("Rp 35.000 dan Rp 25.000"),
      ]);
    });
  });

  it("tells no fee line of a cabang that has closed", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      const closed = namedCabang(suffix, "B", { ...pricedAt(40_000), ...PAST_CLOSE });
      const second = {
        cabang: [namedCabang(suffix, "A", pricedAt(25_000)), closed],
        readingChecks: [disputedLine("B")],
      };

      const draft = await draftFromTwoAnswers(
        tx,
        suffix,
        { cabang: [...oneMissing(suffix), closed] },
        second,
      );

      expect(draft.amounts).toEqual([[25_000]]);
      expect(disputedFeeNotesOf(draft.notes)).toEqual([]);
    });
  });

  it.each<[string, string]>([
    ["the first answer holds the same values", disputedLine("A")],
    ["the line makes no check", "differ | fee | A | poster: 25000 ; caption: 25.000"],
  ])("tells no fee line again when %s", async (kind, line) => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      const readingChecks = [line];
      const first = { cabang: oneMissing(suffix), readingChecks };
      const second = { cabang: [namedCabang(suffix, "A", pricedAt(25_000))], readingChecks };

      const draft = await draftFromTwoAnswers(tx, suffix, first, second);

      expect(draft.amounts).toEqual(kind === "the line makes no check" ? [[25_000]] : [[]]);
      expect(disputedFeeNotesOf(draft.notes)).toEqual([]);
    });
  });

  it("fills the price past a raw fee line of the first answer that makes no check", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      const readingChecks = ["differ | fee | Esai | poster: 25000 ; caption: 25.000"];
      const first = { cabang: [namedCabang(suffix, "Esai", MISSING_AMOUNT)], readingChecks };
      const second = { cabang: [namedCabang(suffix, "Esai", pricedAt(25_000))] };

      const draft = await draftFromTwoAnswers(tx, suffix, first, second);

      expect(draft.amounts).toEqual([[25_000]]);
    });
  });

  it("lists only the other prices the draft's cabang does not hold", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      const first = [...oneMissing(suffix), namedCabang(suffix, "Poster", pricedAt(40_000))];
      const second = [
        namedCabang(suffix, "A", pricedAt(25_000)),
        namedCabang(suffix, "Poster", pricedAt(40_000, 50_000)),
      ];

      const draft = await draftFromTwoAnswers(tx, suffix, { cabang: first }, { cabang: second });

      expect(otherPriceNotesOf(draft.notes)).toEqual([otherPriceNoteOf("Poster Rp 50.000")]);
    });
  });

  it.each<[string, string, Record<string, unknown>]>([
    ["a name its own name holds", "Poster", {}],
    ["a name that holds its own name", "Lomba Poster Nasional", {}],
    ["a closed cabang spelled otherwise", "Poster", PAST_CLOSE],
  ])(
    "tells no other price of an unpaired cabang whose amounts stand under %s",
    async (_case, firstName, firstClose) => {
      const suffix = freshPart();
      await inRollback(async (tx) => {
        const poster = namedCabang(suffix, firstName, { ...PRINTED_AMOUNT, ...firstClose });
        const first = [...oneMissing(suffix), poster];
        const second = [
          namedCabang(suffix, "A", pricedAt(25_000)),
          namedCabang(suffix, "Lomba Poster", PRINTED_AMOUNT),
        ];

        const draft = await draftFromTwoAnswers(tx, suffix, { cabang: first }, { cabang: second });

        expect(otherPriceNotesOf(draft.notes)).toEqual([]);
      });
    },
  );

  it("tells no other price of two cabang of one name with the same prices in both answers", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      const teams = ["satu", "dua"].map((team) =>
        namedCabang(suffix, "Tim", {
          ...pricedAt(40_000, 50_000),
          registration_link: linkOf(`${suffix}-${team}`),
        }),
      );
      const second = [namedCabang(suffix, "A", pricedAt(25_000)), ...teams];

      const draft = await draftFromTwoAnswers(
        tx,
        suffix,
        { cabang: [...oneMissing(suffix), ...teams] },
        { cabang: second },
      );

      expect(draft.rows.map((row) => row.title)).toEqual(["A", "Tim", "Tim"]);
      expect(otherPriceNotesOf(draft.notes)).toEqual([]);
    });
  });

  it("writes a name of the second answer as one line that can be saved", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      const longName = `Lomba\u0000Poster \ud800 ${"a".repeat(300)}`;
      // A fee line can name only a cabang whose title is short enough for the reading to keep.
      const shortName = "Lomba\u0000Esai \udc00";
      const second = {
        cabang: [
          namedCabang(suffix, "A", pricedAt(25_000)),
          namedCabang(suffix, "B", { ...PRINTED_AMOUNT, competition_title: longName }),
          namedCabang(suffix, "C", { ...PRINTED_AMOUNT, competition_title: shortName }),
        ],
        readingChecks: [disputedLine(shortName)],
      };

      const drafting = draftFromTwoAnswers(tx, suffix, { cabang: oneMissing(suffix) }, second);

      // The draft is made and saved.
      await expect(drafting).resolves.toBeDefined();
      const draft = await drafting;
      const shownLongName = `Lomba Poster ${"a".repeat(187)}`;
      expect(draft.amounts).toEqual([[25_000]]);
      expect(otherPriceNotesOf(draft.notes)).toEqual([
        otherPriceNoteOf(`${shownLongName} Rp 50.000, Lomba Esai Rp 50.000`),
      ]);
      expect(disputedFeeNotesOf(draft.notes)).toEqual([
        disputedFeeNoteOf("Lomba Esai Rp 35.000 dan Rp 25.000"),
      ]);
    });
  });

  it("tells staff of an image number outside the image list once", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      const marks = { first: ["watermark | | | images 1/2: @infolomba"], second: [] };

      const { slides, storedSlides, notes } = await draftFromTwoSlideReadings(tx, suffix, marks);

      expect(storedSlides).toEqual([slides[1]?.bytes]);
      expect(notes.filter((note) => note === UNPLACED_MARK_NOTE_TEXT)).toHaveLength(1);
    });
  });

  it("tells staff of an image number outside the image list of the second answer", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      const second = ["watermark | | | image 1: @infolomba, image 2: @infolomba"];

      const { slides, storedSlides, notes } = await draftFromTwoSlideReadings(tx, suffix, {
        first: [],
        second,
      });

      expect(storedSlides).toEqual([slides[1]?.bytes]);
      expect(notes.filter((note) => note === UNPLACED_MARK_NOTE_TEXT)).toHaveLength(1);
    });
  });

  it("leaves the note of a second answer whose not_lomba reason cannot be read", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      const second = { cabang: oneMissing(suffix), readingChecks: ["not_lomba | | | entah"] };

      const draft = await draftFromTwoAnswers(tx, suffix, { cabang: oneMissing(suffix) }, second);

      expect(draft.notes.filter((note) => note === IGNORED_NOT_LOMBA_NOTE_TEXT)).toHaveLength(1);
    });
  });

  const databaseError = () =>
    new DrizzleQueryError("insert", [], Object.assign(new Error("down"), { code: "57014" }));

  it("makes the draft of the first answer when the reservation of the second request throws a database error", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      state.downloadImage.mockResolvedValue(DOWNLOADED_PNG);
      state.create.mockResolvedValueOnce(replyWithCabang(suffix, ...oneMissing(suffix)));
      state.secondReservationError = databaseError();
      const post = promoPostOf(suffix);

      // A draft without its price is one below the bar.
      await expect(runPost(tx, post)).resolves.toMatchObject({ outcome: "below_bar_draft" });

      const seen = await seenRowOf(tx, post.id);
      expect(seen?.attempts).toBe(0);
      expect(seen?.modelCalls).toBe(1);
      expect(loggerSpies.warn).toHaveBeenCalledWith("instagram.worker.second_reading_failed", {
        postId: post.id,
        error: "57014",
      });
    });
  });

  // A post of two slides whose first answer misses the amount and whose second gives it, unless a
  // case gives the second another price.
  const draftFromTwoSlideReadings = async (
    tx: Database,
    suffix: string,
    marks: { first: string[]; second: string[] },
    secondPrice: Record<string, unknown> = PRINTED_AMOUNT,
  ) => {
    const slides = await twoDifferentSlides();
    stageSlides(slides);
    const first = { cabang: oneMissing(suffix), readingChecks: marks.first };
    const cabang = [namedCabang(suffix, "A", secondPrice)];
    const second = { cabang, readingChecks: marks.second };
    state.create
      .mockResolvedValueOnce(replyWithAnswer(answerOf(suffix, first)))
      .mockResolvedValueOnce(replyWithAnswer(answerOf(suffix, second)));
    const result = await runPost(tx, carouselOf(suffix, 2));
    const draftId = recordedDraftIdOf(result);
    const images = await imageRowsOf(tx, draftId);
    const storedSlides = images.map((image) => state.objectBytes.get(image.r2Key));
    const { notes } = notesOf(await competitionOf(tx, draftId));
    return { slides, storedSlides, notes };
  };

  it("leaves out a picture the first answer marked and takes the price of the second", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      const marks = { first: [MARK_ON_IMAGE_2], second: [] };

      const { slides, storedSlides, notes } = await draftFromTwoSlideReadings(tx, suffix, marks);

      expect(storedSlides).toEqual([slides[0]?.bytes]);
      expect(notes).toContain("Perlu dicek: 1 gambar bertanda akun promosi tidak dipakai");
      expect(notes.join("\n")).not.toContain(UNREAD_FEE_NOTE_TEXT);
    });
  });

  it("drafts the first answer when only the two answers together mark every image", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      const marks = { first: [MARK_ON_IMAGE_2], second: [MARK_ON_IMAGE_1] };

      const { slides, storedSlides, notes } = await draftFromTwoSlideReadings(tx, suffix, marks);

      expect(storedSlides).toEqual([slides[0]?.bytes]);
      expect(notes).toContain(EVERY_IMAGE_MARKED_NOTE_TEXT);
      expect(notes.join("\n")).not.toContain(UNREAD_FEE_NOTE_TEXT);
    });
  });

  it("leaves out a picture only the second answer marked, also when it gives no price", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      const marks = { first: [], second: [MARK_ON_IMAGE_2] };

      const { slides, storedSlides, notes } = await draftFromTwoSlideReadings(
        tx,
        suffix,
        marks,
        MISSING_AMOUNT,
      );

      expect(storedSlides).toEqual([slides[0]?.bytes]);
      expect(notes).toContain("Perlu dicek: 1 gambar bertanda akun promosi tidak dipakai");
      expect(notes.join("\n")).toContain(UNREAD_FEE_NOTE_TEXT);
    });
  });

  it("keeps the pictures of the first answer and tells staff when the second one marks every image", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      const marks = { first: [], second: [MARK_ON_IMAGE_1, MARK_ON_IMAGE_2] };

      const { slides, storedSlides, notes } = await draftFromTwoSlideReadings(tx, suffix, marks);

      expect(storedSlides).toEqual(slides.map((slide) => slide.bytes));
      expect(notes).toContain(EVERY_IMAGE_MARKED_NOTE_TEXT);
    });
  });

  const UNPLACED_MARK_NOTE_TEXT =
    "Isian AI melihat tanda akun info lomba di salah satu gambar. Periksa gambarnya.";

  it.each(["semua gambar: @infolomba", "image 9: @infolomba"])(
    "keeps the pictures and tells staff of a second mark it cannot place: %s",
    async (mark) => {
      const suffix = freshPart();
      await inRollback(async (tx) => {
        const marks = { first: [], second: [`watermark | | | ${mark}`] };

        const { slides, storedSlides, notes } = await draftFromTwoSlideReadings(tx, suffix, marks);

        expect(storedSlides).toEqual(slides.map((slide) => slide.bytes));
        expect(notes.filter((note) => note === UNPLACED_MARK_NOTE_TEXT)).toHaveLength(1);
      });
    },
  );

  it("leaves only the note on every image when a second reading also marks an image it cannot place", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      const second = [MARK_ON_IMAGE_1, MARK_ON_IMAGE_2, "watermark | | | image 9: @infolomba"];

      const { notes } = await draftFromTwoSlideReadings(tx, suffix, { first: [], second });

      expect(notes).toContain(EVERY_IMAGE_MARKED_NOTE_TEXT);
      expect(notes).not.toContain(UNPLACED_MARK_NOTE_TEXT);
    });
  });

  it("sends no second request once the first one reached the day's limit", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageAnswer(suffix, { cabang: oneMissing(suffix) });
      await plantCallDay(tx, 99);

      const result = await runPost(tx, promoPostOf(suffix));

      expect(state.create).toHaveBeenCalledTimes(1);
      expect((await callDayOf(tx, "2026-12-03"))?.calls).toBe(100);
      const row = await competitionOf(tx, recordedDraftIdOf(result));
      expect(notesOf(row).notes).toContain(UNREAD_FEE_NOTE_TEXT);
    });
  });

  it.each<[string, (suffix: string) => AnswerParts]>([
    ["closed", (suffix) => ({ cabang: [cabangOf(suffix, { ...MISSING_AMOUNT, ...PAST_CLOSE })] })],
    [
      "not_lomba",
      (suffix) => ({
        cabang: [cabangOf(suffix, MISSING_AMOUNT)],
        readingChecks: ["not_lomba | | | no_entry"],
      }),
    ],
    [
      "not_lomba",
      (suffix) => {
        const parts = collectionPartsOf(TWO_SITES);
        const cabang = parts.cabang?.map((entry) => ({ ...entry, ...MISSING_AMOUNT }));
        return { ...parts, cabang: cabang ?? [cabangOf(suffix)] };
      },
    ],
    [
      "watermark",
      (suffix) => ({
        cabang: [cabangOf(suffix, MISSING_AMOUNT)],
        readingChecks: [MARK_ON_IMAGE_1],
      }),
    ],
  ])("sends two requests and no third for a post that ends as %s", async (outcome, partsOf) => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageAnswer(suffix, partsOf(suffix));

      const result = await runPost(tx, promoPostOf(suffix));

      expect(result).toEqual({ kind: "recorded", outcome, draftId: null });
      expect(state.create).toHaveBeenCalledTimes(2);
    });
  });

  it("sends no second request for a duplicate post", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageStockCase(suffix);
      await runPost(tx, promoPostOf(suffix));
      stageAnswer(suffix, { cabang: oneMissing(suffix) });

      const result = await runPost(tx, promoPostOf(suffix), "lomba_mahasiswa");

      expect(result).toEqual({ kind: "recorded", outcome: "duplicate", draftId: null });
      expect(state.create).toHaveBeenCalledTimes(2);
    });
  });

  // A listing of another Judul, so only the link ties a post to it.
  const listLink = async (tx: Database, suffix: string, registrationUrl: string) => {
    const staffId = await seedStaff(tx);
    const fields = listingFieldsOf(suffix, { title: `Lomba Lain ${suffix}`, registrationUrl });
    return makePublishedListing(tx, staffId, fields);
  };

  it("ends a post with a missing price and a link another listing holds as duplicate", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      const listing = await listLink(tx, suffix, linkOf(suffix));
      stageAnswer(suffix, { cabang: [cabangOf(suffix, MISSING_AMOUNT)] });
      const post = promoPostOf(suffix);

      const result = await runPost(tx, post);

      expect(result).toEqual({ kind: "recorded", outcome: "duplicate", draftId: null });
      expect((await seenRowOf(tx, post.id))?.duplicateOfId).toBe(listing.id);
      expect(await workerDraftsOf(tx)).toHaveLength(0);
    });
  });

  it("drafts the link of the first answer when only the second holds a listed link", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      const heldLink = linkOf(`held-${suffix}`);
      await listLink(tx, suffix, heldLink);
      state.downloadImage.mockResolvedValue(DOWNLOADED_PNG);
      const second = cabangOf(suffix, { ...PRINTED_AMOUNT, registration_link: heldLink });
      state.create
        .mockResolvedValueOnce(replyWithCabang(suffix, cabangOf(suffix, MISSING_AMOUNT)))
        .mockResolvedValueOnce(replyWithCabang(suffix, second));
      const post = promoPostOf(suffix);

      const result = await runPost(tx, post);

      expect(state.create).toHaveBeenCalledTimes(2);
      const [row] = await categoryRowsOf(tx, recordedDraftIdOf(result));
      expect(row?.registrationUrl).toBe(linkOf(suffix));
      expect((await seenRowOf(tx, post.id))?.duplicateOfId).toBeNull();
    });
  });

  it("sends no second request when only a closed cabang misses its amount", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      const cabang = [
        namedCabang(suffix, "A", {}),
        namedCabang(suffix, "B", { ...MISSING_AMOUNT, ...PAST_CLOSE }),
      ];
      stageAnswer(suffix, { cabang });

      const result = await runPost(tx, promoPostOf(suffix));

      expect(result).toMatchObject({ outcome: "draft_created" });
      expect(state.create).toHaveBeenCalledTimes(1);
    });
  });

  const feeWavesOf = async (tx: Database, competitionId: string) => {
    const [cabang] = await cabangRowsInOrder(tx, competitionId);
    const waves = schema.competitionCategoryFeeWaves;
    return tx
      .select({ name: waves.name, amount: waves.amount, endsOn: waves.endsOn })
      .from(waves)
      .where(eq(waves.categoryId, cabang!.id))
      .orderBy(waves.position);
  };

  it("stores two named prices with their days and one stage from one post", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      const cabang = cabangOf(suffix, {
        registration_close: closeOn(20, 1, 2027),
        fee_state: "stated",
        fee_basis: "per_person",
        fee_waves: [
          { name: "Early Bird", amount_idr: 50_000, until: closeOn(10, 1, 2027) },
          { name: "Normal", amount_idr: 75_000, until: closeOn(20, 1, 2027) },
        ],
      });
      const lomba = { stages: ["Final | 2027-02-10 |  | "] };
      stageAnswer(suffix, { lomba, cabang: [cabang] });

      const draftId = recordedDraftIdOf(await runPost(tx, promoPostOf(suffix)));

      expect(await cabangRowsInOrder(tx, draftId)).toHaveLength(1);
      expect(await feeWavesOf(tx, draftId)).toEqual([
        { name: "Early Bird", amount: 50_000, endsOn: "2027-01-10" },
        { name: "Normal", amount: 75_000, endsOn: "2027-01-20" },
      ]);
      expect(await loadRepostStages(tx, draftId)).toEqual([
        { title: "Final", startDate: "2027-02-10", endDate: null },
      ]);
    });
  });

  it("keeps the name of a price the second reading fills", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      state.downloadImage.mockResolvedValue(DOWNLOADED_PNG);
      const named = {
        fee_state: "stated",
        fee_waves: [{ name: "Pelajar", amount_idr: 50_000, until: DATE_NOT_PRINTED }],
      };
      state.create
        .mockResolvedValueOnce(replyWithCabang(suffix, cabangOf(suffix, MISSING_AMOUNT)))
        .mockResolvedValueOnce(replyWithCabang(suffix, cabangOf(suffix, named)));

      const draftId = recordedDraftIdOf(await runPost(tx, promoPostOf(suffix)));

      expect(await feeWavesOf(tx, draftId)).toEqual([
        { name: "Pelajar", amount: 50_000, endsOn: null },
      ]);
    });
  });

  it("stores no place that holds a phone number, and tells it in a note", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      const city = "Aula Barat, 0812 3456 7890";
      stageAnswer(suffix, { cabang: [cabangOf(suffix, { location_type: "offline", city })] });

      const draftId = recordedDraftIdOf(await runPost(tx, promoPostOf(suffix)));

      const [cabang] = await cabangRowsInOrder(tx, draftId);
      expect(cabang?.locationCity).toBeNull();
      const { notes } = notesOf(await competitionOf(tx, draftId));
      expect(notes.filter((note) => note.includes(city))).toEqual([
        `Tidak masuk ke draf: Tempat: ${city}`,
      ]);
    });
  });

  it("stores a disputed stage with the day the poster gives, and tells both days", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      const lomba = { stages: ["Final | 2027-02-11 |  | "] };
      const readingChecks = ["differ | stage | Final | poster: 2027-02-10 ; caption: 2027-02-11"];
      stageAnswer(suffix, { lomba, readingChecks });

      const draftId = recordedDraftIdOf(await runPost(tx, promoPostOf(suffix)));

      expect(await loadRepostStages(tx, draftId)).toEqual([
        { title: "Final", startDate: "2027-02-10", endDate: null },
      ]);
      const { checks } = notesOf(await competitionOf(tx, draftId));
      expect(checks).toEqual([expect.objectContaining({ field: "stage", stageName: "Final" })]);
    });
  });

  it("stores no stage of a closed cabang", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      const cabang = [
        namedCabang(suffix, "A", PAST_CLOSE),
        namedCabang(suffix, "B", { registration_close: closeOn(20, 1, 2027) }),
      ];
      const lomba = { stages: ["Final A | 2027-02-01 |  | A", "Final | 2027-02-10 |  | B"] };
      stageAnswer(suffix, { lomba, cabang });

      const draftId = recordedDraftIdOf(await runPost(tx, promoPostOf(suffix)));

      expect(await loadRepostStages(tx, draftId)).toEqual([
        { title: "Final", startDate: "2027-02-10", endDate: null },
      ]);
    });
  });

  it("stores no stage that holds a phone number, and tells it in a note", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      const name = "Technical meeting 0812 3456 7890";
      stageAnswer(suffix, { lomba: { stages: [`${name} | 2027-02-01 |  | `] } });

      const draftId = recordedDraftIdOf(await runPost(tx, promoPostOf(suffix)));

      expect(await loadRepostStages(tx, draftId)).toEqual([]);
      const { notes } = notesOf(await competitionOf(tx, draftId));
      expect(notes.filter((note) => note.includes(name))).toHaveLength(1);
    });
  });

  it("keeps no check line on a stage of a closed cabang", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      const cabang = [
        namedCabang(suffix, "A", PAST_CLOSE),
        namedCabang(suffix, "B", { registration_close: closeOn(20, 1, 2027) }),
      ];
      const lomba = { stages: ["Semifinal | 2027-02-01 |  | A", "Final | 2027-02-10 |  | B"] };
      const readingChecks = [
        "differ | stage | Semifinal | poster: 2027-02-01 ; caption: 2027-02-02",
      ];
      stageAnswer(suffix, { lomba, cabang, readingChecks });

      const draftId = recordedDraftIdOf(await runPost(tx, promoPostOf(suffix)));

      expect(await loadRepostStages(tx, draftId)).toEqual([
        { title: "Final", startDate: "2027-02-10", endDate: null },
      ]);
      const { checks } = notesOf(await competitionOf(tx, draftId));
      expect(checks.filter((check) => check.field === "stage")).toEqual([]);
    });
  });

  it("stores a stage line with a NUL under its name, with a space in its place", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      stageAnswer(suffix, { lomba: { stages: ["Grand\u0000Final | 2027-02-10 |  | "] } });

      const draftId = recordedDraftIdOf(await runPost(tx, promoPostOf(suffix)));

      expect(await loadRepostStages(tx, draftId)).toEqual([
        { title: "Grand Final", startDate: "2027-02-10", endDate: null },
      ]);
    });
  });

  const oneDayStage = (title: string, startDate: string) => ({ title, startDate, endDate: null });
  const undisputed = oneDayStage("Pembekalan", "2026-11-22");

  it.each([
    [
      "the poster gives the other another day",
      "poster: 0000-11-25 ; caption: 0000-11-20",
      [oneDayStage("Sosialisasi", "2026-11-25"), undisputed],
    ],
    [
      "the poster gives the other the same day",
      "poster: 0000-11-20 ; caption: 0000-11-25",
      [oneDayStage("Sosialisasi", "2026-11-20"), undisputed],
    ],
    [
      "a check takes the other out of the draft",
      "poster: akhir November ; caption: 0000-11-25",
      [undisputed],
    ],
  ])("tells the year of the undisputed stage alone when %s", async (_, values, stored) => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      const lomba = { stages: ["Sosialisasi | 0000-11-20 |  | ", "Pembekalan | 0000-11-22 |  | "] };
      const readingChecks = [`differ | stage | Sosialisasi | ${values}`];
      stageAnswer(suffix, { lomba, readingChecks });

      const draftId = recordedDraftIdOf(await runPost(tx, promoPostOf(suffix)));

      expect(await loadRepostStages(tx, draftId)).toEqual(stored);
      const { notes } = notesOf(await competitionOf(tx, draftId));
      expect(notes.filter((note) => note.startsWith("Tahun ini tidak tercetak"))).toEqual([
        "Tahun ini tidak tercetak, periksa: Pembekalan, 22 November 2026",
      ]);
    });
  });

  it("takes the stages of a cabang left out for a removed link with it", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      await makeRemovedListing(tx, `Lomba Lain ${suffix}`, linkOf(`${suffix}-A`));
      const cabang = [namedCabang(suffix, "A", {}), namedCabang(suffix, "B", {})];
      const lomba = { stages: ["Final | 2027-02-10 |  | A", "Final | 2027-02-12 |  | B"] };
      stageAnswer(suffix, { lomba, cabang });

      const draftId = recordedDraftIdOf(await runPost(tx, promoPostOf(suffix)));

      expect(await loadRepostStages(tx, draftId)).toEqual([
        { title: "B: Final", startDate: "2027-02-12", endDate: null },
      ]);
    });
  });

  it("keeps a price name with a promo account, with one note", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      const cabang = cabangOf(suffix, {
        fee_state: "stated",
        fee_basis: "per_person",
        fee_waves: [{ name: "Via @infolomba", amount_idr: 50_000, until: DATE_NOT_PRINTED }],
      });
      stageAnswer(suffix, { cabang: [cabang] });

      const draftId = recordedDraftIdOf(await runPost(tx, promoPostOf(suffix)));

      expect(await feeWavesOf(tx, draftId)).toEqual([
        { name: "Via @infolomba", amount: 50_000, endsOn: null },
      ]);
      const { notes } = notesOf(await competitionOf(tx, draftId));
      expect(notes.filter((note) => note.includes("akun info lomba"))).toEqual([
        "Nama harga atau jadwal menyebut akun info lomba. Periksa: Via @infolomba",
      ]);
    });
  });

  const statedPrices = (...waves: Array<Record<string, unknown>>) => ({
    fee_state: "stated",
    fee_basis: "per_person",
    fee_waves: waves,
  });

  it("makes a draft on the day only the paid way is still open", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      const cabang = cabangOf(suffix, {
        registration_close: closeOn(1, 12, 2026),
        ...statedPrices(
          { name: "Gratis", amount_idr: 0, until: closeOn(1, 12, 2026) },
          { name: "VIP", amount_idr: 25_000, until: closeOn(5, 12, 2026) },
        ),
      });
      stageAnswer(suffix, { cabang: [cabang] });

      const { row } = await runToDraft(tx, promoPostOf(suffix));

      expect(await workerDraftsOf(tx)).toHaveLength(1);
      expect(await feeWavesOf(tx, row.id)).toEqual([
        { name: "Gratis", amount: 0, endsOn: "2026-12-01" },
        { name: "VIP", amount: 25_000, endsOn: "2026-12-05" },
      ]);
      expect(row.registrationEndAt?.toISOString()).toBe("2026-12-05T16:59:00.000Z");
    });
  });

  it("tells staff that every price has ended", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      const cabang = cabangOf(
        suffix,
        statedPrices(
          { name: "Early Bird", amount_idr: 50_000, until: closeOn(1, 12, 2026) },
          { name: "Normal", amount_idr: 75_000, until: closeOn(2, 12, 2026) },
        ),
      );
      stageAnswer(suffix, { cabang: [cabang] });

      const { row } = await runToDraft(tx, promoPostOf(suffix));

      expect(notesOf(row).notes).toContain(
        "Semua harga di postingan sudah lewat (terakhir sampai 2 Desember 2026), tetapi " +
          "pendaftaran masih dibuka. Periksa harga yang berlaku sekarang.",
      );
      expect(await feeWavesOf(tx, row.id)).toHaveLength(2);
    });
  });

  it("tells staff a rank that stands only in the caption", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      const prizes = [{ title: "Juara 1", text: "Uang tunai Rp 1.000.000" }];
      stageAnswer(suffix, { cabang: [cabangOf(suffix, { prizes })] });
      const caption = `Info lomba ${suffix}: Juara 1, 2, 3, Harapan 1 dan 2`;

      const { row } = await runToDraft(tx, promoPostOf(suffix, { caption }));

      const rankNotes = notesOf(row).notes.filter((note) =>
        note.startsWith("Ada di caption, tidak ada di hadiah"),
      );
      expect(rankNotes).toEqual(["Ada di caption, tidak ada di hadiah: Harapan 1"]);
    });
  });

  it("does not fill the website from a maker of QR codes", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      const link = `https://canvaqr.com/${suffix}`;
      stageAnswer(suffix, { cabang: [cabangOf(suffix, { registration_link: link })] });

      const { row, cabang } = await runToDraft(tx, promoPostOf(suffix));

      expect(cabang?.registrationUrl).toBe(link);
      expect(row.organizerWebsiteUrl).toBeNull();
    });
  });
});
