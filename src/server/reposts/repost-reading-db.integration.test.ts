// @vitest-environment node

// The two reading routes and the two document grant routes through the real handlers, against real
// rows. The session and the connection are staged per request, the role gate and the session match
// are the real ones, and every test runs in a transaction that is rolled back. The outside service
// is replaced where the SDK is imported, so no request leaves the test. Storage and the Redis
// counters are replaced at their own modules. Accounts are written directly, and every repost, image
// and document grant goes through the routes.

import { randomUUID } from "node:crypto";
import { strToU8, zipSync } from "fflate";
import { TransactionRollbackError, eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import sharp from "sharp";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/server/db/schema";
import type { Database } from "@/server/db/client";
import { assertSessionRole, type AuthenticatedSession } from "@/server/auth/access-core";
import type { AppRole } from "@/lib/access/roles";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";

const state = vi.hoisted(() => ({
  transaction: null as Database | null,
  actorUserId: null as string | null,
  actorRole: "candidate" as string,
  expectedUserIdOverride: undefined as string | null | undefined,
  storedObjects: new Map<string, { sizeBytes: number; contentType: string | null }>(),
  objectBytes: new Map<string, Uint8Array>(),
  deleteAttempts: [] as string[],
  deleteFails: false,
  auditFails: false,
  counterFails: false,
  presignedByteLengths: [] as Array<number | undefined>,
  windowCounts: new Map<string, number>(),
  storageReads: 0,
  bytesReadKeys: [] as string[],
  clockAheadMs: 0,
  clockJumpOnBytesReadMs: 0,
  create: vi.fn(),
  fetchPage: vi.fn(),
  clientOptions: [] as Array<Record<string, unknown>>,
  sentrySends: [] as Array<{ capture: (sentry: unknown) => void }>,
}));

// The address parse stays real. Only the fetch of the page is replaced, so no request leaves the test.
vi.mock("@/server/net/public-web-page-fetch", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/net/public-web-page-fetch")>();
  return { ...actual, fetchPublicWebPageText: (address: string) => state.fetchPage(address) };
});

vi.mock("@/config/env.server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/config/env.server")>();
  return { ...actual, serverEnv: { ...actual.serverEnv } };
});

// The SDK's own classes stay real, so an error built in a test is an error the service recognises.
// Only the messages resource is replaced.
vi.mock("@anthropic-ai/sdk", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@anthropic-ai/sdk")>();
  class FakeAnthropic extends actual.default {
    constructor(options: ConstructorParameters<typeof actual.default>[0]) {
      super(options);
      state.clientOptions.push({ ...options });
      Object.assign(this, { messages: { create: state.create } });
    }
  }
  return { ...actual, default: FakeAnthropic };
});

vi.mock("@/server/storage/r2.client", () => ({
  isR2Available: () => true,
  generatePresignedPutUrl: async (
    fileKey: string,
    _mimeType: string | null,
    _expirySeconds: number,
    declaredByteLength?: number,
  ) => {
    state.presignedByteLengths.push(declaredByteLength);
    return `https://r2.test/${fileKey}?signed=1`;
  },
  generatePresignedGetUrl: async (fileKey: string) => `https://r2.test/get/${fileKey}?signed=1`,
  headObject: async (fileKey: string) => {
    state.storageReads += 1;
    return state.storedObjects.get(fileKey) ?? null;
  },
  readObjectHead: async (fileKey: string) => {
    state.storageReads += 1;
    state.bytesReadKeys.push(fileKey);
    state.clockAheadMs += state.clockJumpOnBytesReadMs;
    return state.objectBytes.get(fileKey) ?? new Uint8Array(0);
  },
  deleteObject: async (fileKey: string) => {
    state.deleteAttempts.push(fileKey);
    if (state.deleteFails) throw new Error("storage is down");
  },
}));

// Keeps what would be sent to Sentry, so that a test can read it.
vi.mock("@/server/observability/report-unexpected-error", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/observability/report-unexpected-error")>()),
  captureInSentryAfterResponse: (send: { capture: (sentry: unknown) => void }) => {
    state.sentrySends.push(send);
  },
}));

// The real audit write, except while a test stages its failure.
vi.mock("@/server/platform-ops/operator-actor", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/platform-ops/operator-actor")>();
  return {
    ...actual,
    recordOperatorAuditEntry: async (
      ...args: Parameters<typeof actual.recordOperatorAuditEntry>
    ) => {
      if (state.auditFails) throw new Error("the audit store is down");
      return actual.recordOperatorAuditEntry(...args);
    },
  };
});

vi.mock("@/server/redis/rate-limit", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/redis/rate-limit")>();
  return {
    ...actual,
    checkFixedWindowLimit: async () => ({ allowed: true, retryAfterSeconds: 0 }),
    checkFixedWindowLimitFailClosed: async (params: {
      key: string;
      limit: number;
      windowSeconds: number;
    }) => {
      if (state.counterFails) return { decision: "unavailable" };
      const count = (state.windowCounts.get(params.key) ?? 0) + 1;
      state.windowCounts.set(params.key, count);
      if (count <= params.limit) return { decision: "allowed" };
      return { decision: "throttled", retryAfterSeconds: params.windowSeconds };
    },
  };
});

vi.mock("@/server/db/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/db/client")>();
  return { ...actual, getDb: () => state.transaction ?? actual.getDb() };
});

vi.mock("@/server/auth/session", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/auth/session")>()),
  requireSessionRole: async (allowedRoles: readonly AppRole[]) => {
    if (!state.actorUserId) throw new Error("a route ran with no session staged");
    const session = {
      user: {
        id: state.actorUserId,
        role: state.actorRole,
        verifiedRoles: [],
        mfaStatus: "satisfied",
      },
    } as unknown as AuthenticatedSession;
    return assertSessionRole(session, allowedRoles);
  },
}));

// The real reader, watched so that a test can see which account asked for the read.
vi.mock("@/server/user-profile/pdf-text-reader", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/user-profile/pdf-text-reader")>();
  return { ...actual, readPdfText: vi.fn(actual.readPdfText) };
});

import Anthropic from "@anthropic-ai/sdk";
import { serverEnv } from "@/config/env.server";
import { logger } from "@/lib/logger";
import { POST as createManualRoute } from "@/app/api/v1/reposts/route";
import { POST as manualReadingRoute } from "@/app/api/v1/reposts/[competitionId]/reading/route";
import { POST as manualDocumentGrantRoute } from "@/app/api/v1/reposts/[competitionId]/reading-document-upload-url/route";
import { POST as manualImageGrantRoute } from "@/app/api/v1/reposts/[competitionId]/image-upload-url/route";
import { POST as manualAttachImageRoute } from "@/app/api/v1/reposts/[competitionId]/images/route";
import { POST as createStaffRoute } from "@/app/api/platform-ops/reposts/route";
import { POST as staffReadingRoute } from "@/app/api/platform-ops/reposts/[competitionId]/reading/route";
import { PATCH as staffPatchRoute } from "@/app/api/platform-ops/reposts/[competitionId]/route";
import { POST as staffDocumentGrantRoute } from "@/app/api/platform-ops/reposts/[competitionId]/reading-document-upload-url/route";
import { POST as staffImageGrantRoute } from "@/app/api/platform-ops/reposts/[competitionId]/image-upload-url/route";
import { POST as manualGuidebookGrantRoute } from "@/app/api/v1/reposts/[competitionId]/guidebook-upload-url/route";
import { POST as manualGuidebookAttachRoute } from "@/app/api/v1/reposts/[competitionId]/guidebook-files/route";
import { POST as staffGuidebookGrantRoute } from "@/app/api/platform-ops/reposts/[competitionId]/guidebook-upload-url/route";
import { POST as staffGuidebookAttachRoute } from "@/app/api/platform-ops/reposts/[competitionId]/guidebook-files/route";
import {
  REPOST_READING_ACCOUNT_DAY_LIMIT,
  REPOST_READING_ACCOUNT_HOUR_LIMIT,
  REPOST_READING_PLATFORM_DAY_LIMIT,
} from "@/server/auth/rate-limit-constants";
import { readingDocumentKeyPrefix } from "@/server/reposts/repost-reading-document";
import { parseReadingBody } from "@/server/reposts/repost-reading-request";
import { readRepostForProposal } from "@/server/reposts/repost-reading-service";
import {
  READING_CHECKS_DESCRIPTION,
  READING_INSTRUCTION,
  READING_SCHEMA,
} from "@/server/reposts/repost-reading-schema";
import { STAFF_READING_ALERT_MESSAGE } from "@/server/reposts/repost-reading-alert";
import { REPOST_AUDIT_EVENTS } from "@/server/reposts/repost-staff-mutation";
import { readPdfText } from "@/server/user-profile/pdf-text-reader";

const FAKE_KEY = `sk-ant-${"y".repeat(30)}`;
const CAPTION = "Pendaftaran Olimpiade Sains Contoh dibuka, rahasia-caption-7731";
const PNG_BYTES = new Uint8Array(
  await sharp({ create: { width: 1, height: 1, channels: 3, background: "#ffffff" } })
    .png()
    .toBuffer(),
);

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

const setKey = (key: string | undefined) => {
  (serverEnv as { anthropicApiKey: string | undefined }).anthropicApiKey = key;
};

beforeEach(() => {
  vi.clearAllMocks();
  state.transaction = null;
  state.actorUserId = null;
  state.actorRole = "candidate";
  state.expectedUserIdOverride = undefined;
  state.storedObjects.clear();
  state.objectBytes.clear();
  state.deleteAttempts.length = 0;
  state.deleteFails = false;
  state.auditFails = false;
  state.counterFails = false;
  state.presignedByteLengths.length = 0;
  state.windowCounts.clear();
  state.storageReads = 0;
  state.bytesReadKeys.length = 0;
  state.clockAheadMs = 0;
  state.clockJumpOnBytesReadMs = 0;
  state.clientOptions.length = 0;
  state.sentrySends.length = 0;
  state.create.mockReset();
  state.fetchPage.mockReset();
  for (const spy of Object.values(loggerSpies)) spy.mockImplementation(() => undefined);
  setKey(FAKE_KEY);
});

const freshPart = (): string => randomUUID().slice(0, 8);

type SeededUser = { id: string };

const seedUser = async (
  tx: Database,
  label: string,
  role: AppRole = "candidate",
): Promise<SeededUser> => {
  const suffix = freshPart();
  const now = new Date();
  const [row] = await tx
    .insert(schema.users)
    .values({
      name: `Nama ${label} ${suffix}`,
      email: `${label}_${suffix}@example.test`,
      username: `${label}_${suffix}`,
      role,
      emailVerified: now,
      candidateVerifiedAt: now,
    })
    .returning({ id: schema.users.id });
  if (!row) throw new Error("No user row");
  return row;
};

const stageAs = (user: SeededUser, role: AppRole = "candidate"): void => {
  state.actorUserId = user.id;
  state.actorRole = role;
};

const operatorAuditRowsOf = (tx: Database, competitionId: string) =>
  tx
    .select()
    .from(schema.platformOpsAuditLogs)
    .where(sql`${schema.platformOpsAuditLogs.metadata}->>'competitionId' = ${competitionId}`);

const workspaceAuditRowsOf = (tx: Database, competitionId: string) =>
  tx
    .select()
    .from(schema.institutionAuditLogs)
    .where(sql`${schema.institutionAuditLogs.metadata}->>'competitionId' = ${competitionId}`);

type Reply = {
  status: number;
  retryAfter: string | null;
  body: Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
};

const reply = async (response: Response): Promise<Reply> => ({
  status: response.status,
  retryAfter: response.headers.get("Retry-After"),
  body: (await response.json()) as Reply["body"],
});

const jsonRequest = (body?: unknown): Request => {
  const expectedUserId =
    state.expectedUserIdOverride !== undefined ? state.expectedUserIdOverride : state.actorUserId;
  return new Request("http://localhost/api/reposts", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(expectedUserId === null ? {} : { "x-expected-user-id": expectedUserId }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
};

const paramsOf = (competitionId: string) => ({ params: Promise.resolve({ competitionId }) });

const createManualDraft = async (): Promise<string> => {
  const created = await reply(await createManualRoute(jsonRequest({ title: "Lomba Uji Baca" })));
  expect(created.status).toBe(201);
  return created.body.repost.id as string;
};

const createStaffDraft = async (): Promise<string> => {
  const created = await reply(await createStaffRoute(jsonRequest({ title: "Lomba Uji Baca" })));
  expect(created.status).toBe(201);
  return created.body.repost.id as string;
};

const readManual = async (competitionId: string, body: unknown = { caption: CAPTION }) =>
  reply(await manualReadingRoute(jsonRequest(body), paramsOf(competitionId)));

const readStaff = async (competitionId: string, body: unknown = { caption: CAPTION }) =>
  reply(await staffReadingRoute(jsonRequest(body), paramsOf(competitionId)));

const DATE_NOT_PRINTED = { day: 0, month: 0, year: 0 };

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
      event_start: DATE_NOT_PRINTED,
      event_end: DATE_NOT_PRINTED,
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

const modelReply = (stopReason = "end_turn") => ({
  stop_reason: stopReason,
  content: [{ type: "text", text: JSON.stringify(modelAnswer()) }],
  usage: { input_tokens: 1200, output_tokens: 300 },
});

// Any answer in the reply the SDK double hands back, as modelReply does for the stock answer.
const replyWithAnswer = (answer: unknown) => ({
  stop_reason: "end_turn",
  content: [{ type: "text", text: JSON.stringify(answer) }],
  usage: { input_tokens: 1200, output_tokens: 300 },
});

type AnswerOverrides = {
  lomba?: Record<string, unknown>;
  // Each entry overrides fields of the stock cabang. Without this list the answer holds that one cabang.
  cabang?: Array<Record<string, unknown>>;
  readingChecks?: string[];
};

const answerWith = ({ lomba = {}, cabang = [{}], readingChecks = [] }: AnswerOverrides = {}) => {
  const stock = modelAnswer();
  const [stockCabang] = stock.cabang;
  return {
    ...stock,
    ...lomba,
    cabang: cabang.map((overrides) => ({ ...stockCabang, ...overrides })),
    reading_checks: readingChecks,
  };
};

type SentRequest = {
  model: string;
  max_tokens: number;
  output_config: { format: { type: string; schema: { properties: Record<string, unknown> } } };
  messages: { content: { type: string; text?: string }[] }[];
};

const sentRequestOf = (callIndex: number): SentRequest => state.create.mock.calls[callIndex]?.[0];

const docxWithText = (text: string): Uint8Array =>
  zipSync({
    "word/document.xml": strToU8(
      `<w:document><w:body><w:p><w:r><w:t>${text}</w:t></w:r></w:p></w:body></w:document>`,
    ),
  });

const grantAndStorePdfDocument = async (competitionId: string): Promise<string> => {
  const grant = await reply(
    await manualDocumentGrantRoute(
      jsonRequest({ mimeType: "application/pdf", sizeBytes: 3000 }),
      paramsOf(competitionId),
    ),
  );
  expect(grant.status).toBe(201);
  const fileKey = grant.body.fileKey as string;
  const bytes = strToU8("%PDF-1.7\n");
  state.storedObjects.set(fileKey, { sizeBytes: bytes.length, contentType: null });
  state.objectBytes.set(fileKey, bytes);
  return fileKey;
};

// Grants, stores and returns the key of one document, the way the form does.
const grantAndStoreDocument = async (competitionId: string): Promise<string> => {
  const grant = await reply(
    await manualDocumentGrantRoute(
      jsonRequest({
        mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        sizeBytes: 3000,
      }),
      paramsOf(competitionId),
    ),
  );
  expect(grant.status).toBe(201);
  const fileKey = grant.body.fileKey as string;
  const bytes = docxWithText("Biaya pendaftaran gratis untuk seluruh peserta lomba sains ini");
  state.storedObjects.set(fileKey, { sizeBytes: bytes.length, contentType: null });
  state.objectBytes.set(fileKey, bytes);
  return fileKey;
};

const attachPosterImage = async (competitionId: string): Promise<void> => {
  const grant = await reply(
    await manualImageGrantRoute(
      jsonRequest({ mimeType: "image/png", sizeBytes: PNG_BYTES.length }),
      paramsOf(competitionId),
    ),
  );
  expect(grant.status).toBe(201);
  const fileKey = grant.body.fileKey as string;
  state.storedObjects.set(fileKey, { sizeBytes: PNG_BYTES.length, contentType: "image/png" });
  state.objectBytes.set(fileKey, PNG_BYTES);
  const attached = await reply(
    await manualAttachImageRoute(jsonRequest({ fileKey }), paramsOf(competitionId)),
  );
  expect(attached.status).toBe(201);
};

const describeDb = describe.skipIf(skipWithoutDatabase);

describeDb("the manual reading route (real database)", () => {
  it("answers a proposal to the poster of a draft, writes nothing and audits nothing", async () => {
    await inRollback(async (tx) => {
      stageAs(await seedUser(tx, "pengunggah"));
      const competitionId = await createManualDraft();
      const workspaceAuditBefore = await workspaceAuditRowsOf(tx, competitionId);
      state.create.mockResolvedValue(modelReply());

      const answer = await readManual(competitionId);

      expect(answer.status).toBe(200);
      expect(answer.body.proposal.title).toBe("Olimpiade Sains Contoh");
      expect(answer.body.proposal.contacts).toEqual([
        { name: "Panitia Uji", phone: "6281234567890", roleLabel: "Ketua" },
      ]);
      expect(answer.body.proposal.categories).toHaveLength(1);
      expect(answer.body).toMatchObject({
        imagesSent: 0,
        leftOutImagePositions: [],
        documentRead: false,
      });
      expect(state.create).toHaveBeenCalledTimes(1);
      const sent = sentRequestOf(0);
      expect(sent.model).toBe("claude-haiku-5-5");
      expect(sent.max_tokens).toBe(16000);
      expect(sent.output_config.format.type).toBe("json_schema");
      expect(JSON.stringify(sent.messages)).toContain(CAPTION);
      const [row] = await tx
        .select({ title: schema.competitions.title })
        .from(schema.competitions)
        .where(eq(schema.competitions.id, competitionId));
      expect(row?.title).toBe("Lomba Uji Baca");
      expect(await operatorAuditRowsOf(tx, competitionId)).toHaveLength(0);
      expect(await workspaceAuditRowsOf(tx, competitionId)).toHaveLength(
        workspaceAuditBefore.length,
      );
    });
  });

  it("answers what it could not fill in beside the proposal", async () => {
    await inRollback(async (tx) => {
      stageAs(await seedUser(tx, "pengunggah"));
      const competitionId = await createManualDraft();
      const [stockCabang] = modelAnswer().cabang;
      const answered = { ...modelAnswer(), cabang: [{ ...stockCabang, city: "Jakarta" }] };
      state.create.mockResolvedValue(replyWithAnswer(answered));

      const answer = await readManual(competitionId);

      expect(answer.body.notFilledIn).toEqual([
        { field: "locationCity", value: "Jakarta", cabangTitle: null },
      ]);
    });
  });

  const dayOf = (day: number, year: number) => ({ day, month: 1, year });

  const priceUntil = (name: string, amount: number, day: number, year: number) => ({
    name,
    amount_idr: amount,
    until: dayOf(day, year),
  });

  // Far years, because the route reads the real clock.
  const pricedCabang = (
    close: { day: number; month: number; year: number },
    ...waves: object[]
  ) => ({
    registration_open: DATE_NOT_PRINTED,
    registration_close: close,
    fee_state: "stated",
    fee_basis: "per_person",
    fee_waves: waves,
  });

  const readWith = async (
    competitionId: string,
    cabang: Record<string, unknown>,
    caption = CAPTION,
  ) => {
    const answered = answerWith({ cabang: [cabang] });
    state.create.mockResolvedValue(replyWithAnswer(answered));
    const answer = await readManual(competitionId, { caption });
    expect(answer.status).toBe(200);
    return answer.body;
  };

  it("the form gets both prices and the later close of a free and a paid way", async () => {
    await inRollback(async (tx) => {
      stageAs(await seedUser(tx, "pengunggah"));
      const competitionId = await createManualDraft();
      const cabang = pricedCabang(
        dayOf(1, 2099),
        priceUntil("Gratis", 0, 1, 2099),
        priceUntil("VIP", 25_000, 2, 2099),
      );

      const body = await readWith(competitionId, cabang);

      const [category] = body.proposal.categories;
      expect(category.feeWaves).toEqual([
        { name: "Gratis", amount: 0, endsOn: "2099-01-01" },
        { name: "VIP", amount: 25_000, endsOn: "2099-01-02" },
      ]);
      expect(category.registrationEnd).toEqual({ date: "2099-01-02", time: null });
    });
  });

  it("the form is told that every price has ended while registration is open", async () => {
    await inRollback(async (tx) => {
      stageAs(await seedUser(tx, "pengunggah"));
      const competitionId = await createManualDraft();
      const early = priceUntil("Early Bird", 50_000, 1, 2020);
      const normal = priceUntil("Normal", 75_000, 2, 2020);

      const ended = await readWith(competitionId, pricedCabang(dayOf(20, 2099), early, normal));
      const stillOne = await readWith(
        competitionId,
        pricedCabang(dayOf(20, 2099), early, priceUntil("Normal", 75_000, 2, 2099)),
      );
      const closed = await readWith(competitionId, pricedCabang(dayOf(3, 2020), early, normal));
      const free = await readWith(competitionId, {
        registration_open: DATE_NOT_PRINTED,
        registration_close: dayOf(20, 2099),
      });

      expect(ended.pricesOver).toEqual([{ cabangTitle: null, lastDay: "2020-01-02" }]);
      expect(stillOne.pricesOver).toEqual([]);
      expect(closed.pricesOver).toEqual([]);
      expect(free.pricesOver).toEqual([]);
    });
  });

  it("the form is told a rank the caption names and no prize holds", async () => {
    await inRollback(async (tx) => {
      stageAs(await seedUser(tx, "pengunggah"));
      const competitionId = await createManualDraft();
      const caption = "Hadiah: Juara 1, 2, 3, Harapan 1 dan 2";
      const first = { title: "Juara 1", text: "Rp 1.000.000" };
      const hope = { title: "Juara Harapan 1", text: "Sertifikat" };

      const missing = await readWith(competitionId, { prizes: [first] }, caption);
      const named = await readWith(competitionId, { prizes: [first, hope] }, caption);

      expect(missing.ranksNotInPrizes).toEqual(["Harapan 1"]);
      expect(named.ranksNotInPrizes).toEqual([]);
    });
  });

  it("the form is not told that prices have ended when the sources differ on the close", async () => {
    await inRollback(async (tx) => {
      const { competitionId } = await draftToRead(tx, { poster: true });
      const close = { day: 20, month: 3, year: 2027 };
      const early = priceUntil("Early Bird", 50_000, 1, 2027);
      const normal = priceUntil("Normal", 75_000, 2, 2027);
      const differ =
        "differ | registration_close | Cabang Olimpiade | poster: 2027-03-20 ; caption: 2027-03-25";
      const cabang = [pricedCabang(close, early, normal)];
      const answered = answerWith({ cabang, readingChecks: [differ] });
      state.create.mockResolvedValue(replyWithAnswer(answered));
      const editor = { userId: state.actorUserId!, role: "candidate" as const };
      const body = parseReadingBody({ caption: CAPTION });
      const now = new Date("2027-03-05T03:00:00Z");

      const read = await readRepostForProposal(
        { kind: "poster", editor },
        competitionId,
        body,
        tx,
        now,
      );

      expect(read.pricesOver).toEqual([]);
      expect(read.proposal.categories?.[0]?.feeWaves).toHaveLength(2);
      expect(read.checks).toContainEqual({
        field: "registration_close",
        cabangIndex: 0,
        cabangLabel: "Cabang Olimpiade",
        reason: "sources_differ",
        candidates: [
          { source: "poster", value: "2027-03-20" },
          { source: "caption", value: "2027-03-25" },
        ],
        suggestion: null,
      });
    });
  });

  it("proposes a space for a NUL and for half of a character of two units", async () => {
    await inRollback(async (tx) => {
      stageAs(await seedUser(tx, "pengunggah"));
      const competitionId = await createManualDraft();
      const [stockCabang] = modelAnswer().cabang;
      const answered = {
        ...modelAnswer(),
        competition_name: "Olimpiade\u0000Sains\uD83DContoh",
        cabang: [{ ...stockCabang, description: "Babak\uDE00penyisihan" }],
      };
      state.create.mockResolvedValue(replyWithAnswer(answered));

      const answer = await readManual(competitionId);

      expect(answer.body.proposal.title).toBe("Olimpiade Sains Contoh");
      expect(answer.body.proposal.categories[0].description).toBe("Babak penyisihan");
    });
  });

  it("sends the stored poster image before the text", async () => {
    await inRollback(async (tx) => {
      stageAs(await seedUser(tx, "pengunggah"));
      const competitionId = await createManualDraft();
      await attachPosterImage(competitionId);
      state.create.mockResolvedValue(modelReply());

      const answer = await readManual(competitionId, {});

      expect(answer.status).toBe(200);
      expect(answer.body).toMatchObject({ imagesSent: 1, leftOutImagePositions: [] });
      const content = sentRequestOf(0).messages[0]?.content ?? [];
      expect(content.map((block) => block.type)).toEqual(["image", "text"]);
    });
  });

  it("refuses another account and never calls the model", async () => {
    await inRollback(async (tx) => {
      stageAs(await seedUser(tx, "pengunggah"));
      const competitionId = await createManualDraft();
      stageAs(await seedUser(tx, "orang_lain"));
      state.create.mockResolvedValue(modelReply());

      const refused = await readManual(competitionId);

      expect(refused.status).toBe(403);
      expect(refused.body.error.code).toBe("forbidden");
      expect(refused.body.proposal).toBeUndefined();
      expect(state.create).not.toHaveBeenCalled();
    });
  });

  it("refuses a request whose expected user is not the signed-in account", async () => {
    await inRollback(async (tx) => {
      const poster = await seedUser(tx, "pengunggah");
      stageAs(poster);
      const competitionId = await createManualDraft();
      state.expectedUserIdOverride = (await seedUser(tx, "akun_lain")).id;
      state.create.mockResolvedValue(modelReply());

      const refused = await readManual(competitionId);

      expect(refused.status).toBe(409);
      expect(refused.body.error.code).toBe("session_user_mismatch");
      expect(state.create).not.toHaveBeenCalled();
    });
  });

  it("answers 503 when the key is absent and never calls the model", async () => {
    await inRollback(async (tx) => {
      stageAs(await seedUser(tx, "pengunggah"));
      const competitionId = await createManualDraft();
      setKey(undefined);

      const answer = await readManual(competitionId);

      expect(answer.status).toBe(503);
      expect(answer.body.error.code).toBe("repost_reading_unavailable");
      expect(state.create).not.toHaveBeenCalled();
    });
  });

  it("answers 422 when there is no caption, no document and no image", async () => {
    await inRollback(async (tx) => {
      stageAs(await seedUser(tx, "pengunggah"));
      const competitionId = await createManualDraft();

      const answer = await readManual(competitionId, {});

      expect(answer.status).toBe(422);
      expect(answer.body.error.code).toBe("repost_reading_nothing_to_read");
      expect(state.create).not.toHaveBeenCalled();
    });
  });

  it.each([
    ["a refusal", "refusal", "repost_reading_refused"],
    ["an answer cut off at the token limit", "max_tokens", "repost_reading_cut_short"],
  ])("answers 502 with no proposal on %s", async (_label, stopReason, code) => {
    await inRollback(async (tx) => {
      stageAs(await seedUser(tx, "pengunggah"));
      const competitionId = await createManualDraft();
      state.create.mockResolvedValue(modelReply(stopReason));

      const answer = await readManual(competitionId);

      expect(answer.status).toBe(502);
      expect(answer.body.error.code).toBe(code);
      expect(answer.body.proposal).toBeUndefined();
    });
  });

  it("answers 504 on a timeout, and the client is built with 60 seconds and no retry", async () => {
    await inRollback(async (tx) => {
      stageAs(await seedUser(tx, "pengunggah"));
      const competitionId = await createManualDraft();
      state.create.mockRejectedValue(new Anthropic.APIConnectionTimeoutError());

      const answer = await readManual(competitionId);

      expect(answer.status).toBe(504);
      expect(answer.body.error.code).toBe("repost_reading_timeout");
      expect(state.create).toHaveBeenCalledTimes(1);
      expect(state.clientOptions[0]).toMatchObject({ timeout: 60_000, maxRetries: 0 });
    });
  });

  it("answers 502 when the outside service fails, and the log line carries its status and error type and never its message", async () => {
    await inRollback(async (tx) => {
      stageAs(await seedUser(tx, "pengunggah"));
      const competitionId = await createManualDraft();
      const serviceError = Anthropic.APIError.generate(
        529,
        { type: "error", error: { type: "overloaded_error", message: "pesan-layanan-5531" } },
        "pesan-layanan-5531",
        new Headers(),
      );
      state.create.mockRejectedValue(serviceError);

      const answer = await readManual(competitionId);

      expect(answer.status).toBe(502);
      expect(answer.body.error.code).toBe("repost_reading_failed");
      const readingLine = loggerSpies.info.mock.calls.find(([line]) => line === "repost.reading");
      expect(readingLine?.[1]).toMatchObject({
        competitionId,
        outcome: "repost_reading_failed",
        serviceStatus: 529,
        serviceErrorType: "overloaded_error",
      });
      expect(loggedText()).not.toContain("pesan-layanan-5531");
      expect(JSON.stringify(answer.body)).not.toContain("pesan-layanan-5531");
    });
  });

  it("never puts the caption in a log line or an error, on success, refusal and timeout", async () => {
    await inRollback(async (tx) => {
      stageAs(await seedUser(tx, "pengunggah"));
      const competitionId = await createManualDraft();
      const answers: Reply[] = [];

      state.create.mockResolvedValueOnce(modelReply());
      answers.push(await readManual(competitionId));
      state.create.mockResolvedValueOnce(modelReply("refusal"));
      answers.push(await readManual(competitionId));
      state.create.mockRejectedValueOnce(new Anthropic.APIConnectionTimeoutError());
      answers.push(await readManual(competitionId));

      expect(answers.map((answer) => answer.status)).toEqual([200, 502, 504]);
      expect(loggedText()).not.toContain("rahasia-caption-7731");
      expect(JSON.stringify(answers.slice(1))).not.toContain("rahasia-caption-7731");
      const readingLines = loggerSpies.info.mock.calls.filter(
        ([line]) => line === "repost.reading",
      );
      expect(readingLines).toHaveLength(3);
      expect(readingLines[0]?.[1]).toMatchObject({
        competitionId,
        inputTokens: 1200,
        outputTokens: 300,
        outcome: "ok",
      });
    });
  });

  it("refuses the 11th reading in an hour with 429 and Retry-After, and the model stays at 10 calls", async () => {
    await inRollback(async (tx) => {
      stageAs(await seedUser(tx, "pengunggah"));
      const competitionId = await createManualDraft();
      state.create.mockResolvedValue(modelReply());

      for (let reading = 1; reading <= 10; reading += 1) {
        expect((await readManual(competitionId)).status).toBe(200);
      }
      const refused = await readManual(competitionId);

      expect(refused.status).toBe(429);
      expect(refused.body.error.code).toBe("repost_reading_rate_limited");
      expect(refused.retryAfter).toBe("3600");
      expect(state.create).toHaveBeenCalledTimes(10);
    });
  });
});

describeDb("the document of a reading (real database)", () => {
  it("hands the PDF reader the account that asked for the reading", async () => {
    await inRollback(async (tx) => {
      const user = await seedUser(tx, "pengunggah");
      stageAs(user);
      const competitionId = await createManualDraft();
      const documentKey = await grantAndStorePdfDocument(competitionId);
      state.create.mockResolvedValue(modelReply());

      await readManual(competitionId, { caption: CAPTION, documentKey });

      expect(readPdfText).toHaveBeenCalledWith(expect.any(Uint8Array), user.id);
    });
  });

  it("reads the document, sends its text and deletes it after a reading that succeeded", async () => {
    await inRollback(async (tx) => {
      stageAs(await seedUser(tx, "pengunggah"));
      const competitionId = await createManualDraft();
      const documentKey = await grantAndStoreDocument(competitionId);
      state.create.mockResolvedValue(modelReply());

      const answer = await readManual(competitionId, { documentKey });

      expect(answer.status).toBe(200);
      expect(answer.body.documentRead).toBe(true);
      expect(JSON.stringify(sentRequestOf(0).messages)).toContain("Biaya pendaftaran gratis");
      expect(state.deleteAttempts).toEqual([documentKey]);
    });
  });

  it("signs the document grant with the size the caller declared", async () => {
    await inRollback(async (tx) => {
      stageAs(await seedUser(tx, "pengunggah"));
      const competitionId = await createManualDraft();

      await grantAndStoreDocument(competitionId);

      expect(state.presignedByteLengths).toEqual([3000]);
    });
  });

  it("deletes the document after a reading that failed", async () => {
    await inRollback(async (tx) => {
      stageAs(await seedUser(tx, "pengunggah"));
      const competitionId = await createManualDraft();
      const documentKey = await grantAndStoreDocument(competitionId);
      state.create.mockRejectedValue(new Anthropic.APIConnectionTimeoutError());

      const answer = await readManual(competitionId, { documentKey });

      expect(answer.status).toBe(504);
      expect(state.deleteAttempts).toEqual([documentKey]);
    });
  });

  it("deletes the document of a reading the bound refused", async () => {
    await inRollback(async (tx) => {
      stageAs(await seedUser(tx, "pengunggah"));
      const competitionId = await createManualDraft();
      state.create.mockResolvedValue(modelReply());
      for (let reading = 1; reading <= 10; reading += 1) await readManual(competitionId);
      const documentKey = await grantAndStoreDocument(competitionId);

      const refused = await readManual(competitionId, { documentKey });

      expect(refused.status).toBe(429);
      expect(state.deleteAttempts).toEqual([documentKey]);
    });
  });

  it("logs the key of a document it could not delete and still answers the reading", async () => {
    await inRollback(async (tx) => {
      stageAs(await seedUser(tx, "pengunggah"));
      const competitionId = await createManualDraft();
      const documentKey = await grantAndStoreDocument(competitionId);
      state.create.mockResolvedValue(modelReply());
      state.deleteFails = true;

      const answer = await readManual(competitionId, { documentKey });

      expect(answer.status).toBe(200);
      expect(loggerSpies.error).toHaveBeenCalledWith(
        "repost.reading.document-delete-failed",
        expect.objectContaining({ competitionId, fileKey: documentKey }),
      );
    });
  });

  it("refuses a key outside the repost's own folder, reads nothing and deletes nothing", async () => {
    await inRollback(async (tx) => {
      stageAs(await seedUser(tx, "pengunggah"));
      const competitionId = await createManualDraft();
      const otherKey = `repost-reading-documents/${randomUUID()}/${randomUUID()}.pdf`;

      const refused = await readManual(competitionId, { documentKey: otherKey });

      expect(refused.status).toBe(400);
      expect(refused.body.error.code).toBe("repost_invalid_value");
      expect(state.create).not.toHaveBeenCalled();
      expect(state.deleteAttempts).toEqual([]);
    });
  });

  it("hands out an upload grant only to an account that may edit the repost, for a PDF or DOCX", async () => {
    await inRollback(async (tx) => {
      stageAs(await seedUser(tx, "pengunggah"));
      const competitionId = await createManualDraft();
      const wrongType = await reply(
        await manualDocumentGrantRoute(
          jsonRequest({ mimeType: "image/png", sizeBytes: 100 }),
          paramsOf(competitionId),
        ),
      );
      stageAs(await seedUser(tx, "orang_lain"));
      const refused = await reply(
        await manualDocumentGrantRoute(
          jsonRequest({ mimeType: "application/pdf", sizeBytes: 100 }),
          paramsOf(competitionId),
        ),
      );

      expect(wrongType.status).toBe(400);
      expect(refused.status).toBe(403);
    });
  });
});

describeDb("the staff reading route (real database)", () => {
  it("answers a proposal for a staff draft, writes one audit entry and no caption", async () => {
    await inRollback(async (tx) => {
      stageAs(await seedUser(tx, "ops_baca", "platform_ops"), "platform_ops");
      const competitionId = await createStaffDraft();
      state.create.mockResolvedValue(modelReply());

      const answer = await readStaff(competitionId);

      expect(answer.status).toBe(200);
      expect(answer.body.proposal.title).toBe("Olimpiade Sains Contoh");
      const rows = (await operatorAuditRowsOf(tx, competitionId)).filter(
        (row) => row.eventType === REPOST_AUDIT_EVENTS.readByReader,
      );
      expect(rows).toHaveLength(1);
      expect(rows[0]?.metadata).toMatchObject({
        competitionId,
        imagesSent: 0,
        documentsSent: 0,
        websitesSent: 0,
      });
      expect(JSON.stringify(rows[0])).not.toContain("rahasia-caption-7731");
    });
  });

  it("a staff reading adds nothing to the Instagram worker's call count", async () => {
    await inRollback(async (tx) => {
      stageAs(await seedUser(tx, "ops_baca", "platform_ops"), "platform_ops");
      const competitionId = await createStaffDraft();
      state.create.mockResolvedValue(modelReply());
      const callDaysOf = () =>
        tx
          .select()
          .from(schema.instagramWorkerCallDays)
          .orderBy(schema.instagramWorkerCallDays.wibDate);
      const callDaysBefore = await callDaysOf();

      const answer = await readStaff(competitionId);

      expect(answer.status).toBe(200);
      expect(await callDaysOf()).toEqual(callDaysBefore);
    });
  });

  it("refuses an account that is not platform_ops and never calls the model", async () => {
    await inRollback(async (tx) => {
      stageAs(await seedUser(tx, "ops_baca", "platform_ops"), "platform_ops");
      const competitionId = await createStaffDraft();
      stageAs(await seedUser(tx, "kandidat"));
      state.create.mockResolvedValue(modelReply());

      const refused = await readStaff(competitionId);

      expect(refused.status).toBe(403);
      expect(state.create).not.toHaveBeenCalled();
      const readEntries = (await operatorAuditRowsOf(tx, competitionId)).filter(
        (row) => row.eventType === REPOST_AUDIT_EVENTS.readByReader,
      );
      expect(readEntries).toHaveLength(0);
    });
  });

  it("calls the model 0 times when the audit entry cannot be written", async () => {
    await inRollback(async (tx) => {
      stageAs(await seedUser(tx, "ops_baca", "platform_ops"), "platform_ops");
      const competitionId = await createStaffDraft();
      state.create.mockResolvedValue(modelReply());
      state.auditFails = true;

      const answer = await readStaff(competitionId);

      expect(answer.status).toBe(500);
      expect(state.create).not.toHaveBeenCalled();
      const readEntries = (await operatorAuditRowsOf(tx, competitionId)).filter(
        (row) => row.eventType === REPOST_AUDIT_EVENTS.readByReader,
      );
      expect(readEntries).toHaveLength(0);
    });
  });

  it("refuses a reading of a taken-down repost, deletes the document it was given and never calls the model", async () => {
    await inRollback(async (tx) => {
      stageAs(await seedUser(tx, "ops_baca", "platform_ops"), "platform_ops");
      const competitionId = await createStaffDraft();
      const documentKey = `${readingDocumentKeyPrefix(competitionId)}${randomUUID()}.pdf`;
      // Planted directly: the takedown screen is not part of this step.
      await tx
        .update(schema.competitions)
        .set({ takenDownAt: new Date(), takenDownKind: "staff" })
        .where(eq(schema.competitions.id, competitionId));
      state.create.mockResolvedValue(modelReply());

      const refused = await readStaff(competitionId, { caption: CAPTION, documentKey });

      expect(refused.status).toBe(409);
      expect(refused.body.error.code).toBe("repost_already_taken_down");
      expect(state.create).not.toHaveBeenCalled();
      expect(state.deleteAttempts).toEqual([documentKey]);
    });
  });
});

describeDb("the family check of the poster routes (real database)", () => {
  it("refuses a platform_ops account on the v1 reading route for a staff repost, leaves the key it was given and never calls the model", async () => {
    await inRollback(async (tx) => {
      stageAs(await seedUser(tx, "ops_baca", "platform_ops"), "platform_ops");
      const competitionId = await createStaffDraft();
      const documentKey = `${readingDocumentKeyPrefix(competitionId)}${randomUUID()}.pdf`;
      state.create.mockResolvedValue(modelReply());

      const refused = await readManual(competitionId, { caption: CAPTION, documentKey });

      expect(refused.status).toBe(404);
      expect(refused.body.error.code).toBe("repost_not_found");
      expect(state.create).not.toHaveBeenCalled();
      expect(state.deleteAttempts).toEqual([]);
      const readEntries = (await operatorAuditRowsOf(tx, competitionId)).filter(
        (row) => row.eventType === REPOST_AUDIT_EVENTS.readByReader,
      );
      expect(readEntries).toHaveLength(0);
    });
  });

  it("a repost of another channel reads as not found before the edit right is asked", async () => {
    await inRollback(async (tx) => {
      stageAs(await seedUser(tx, "ops_baca", "platform_ops"), "platform_ops");
      const competitionId = await createStaffDraft();
      const documentKey = `${readingDocumentKeyPrefix(competitionId)}${randomUUID()}.pdf`;
      stageAs(await seedUser(tx, "kandidat"));

      const refused = await readManual(competitionId, { caption: CAPTION, documentKey });

      expect(refused.status).toBe(404);
      expect(refused.body.error.code).toBe("repost_not_found");
      expect(state.deleteAttempts).toEqual([]);
    });
  });

  it("gives no document grant to a platform_ops account on the v1 grant route for a staff repost", async () => {
    await inRollback(async (tx) => {
      stageAs(await seedUser(tx, "ops_baca", "platform_ops"), "platform_ops");
      const competitionId = await createStaffDraft();

      const refused = await reply(
        await manualDocumentGrantRoute(
          jsonRequest({ mimeType: "application/pdf", sizeBytes: 100 }),
          paramsOf(competitionId),
        ),
      );

      expect(refused.status).toBe(404);
      expect(refused.body.fileKey).toBeUndefined();
      expect(refused.body.uploadUrl).toBeUndefined();
      expect(state.presignedByteLengths).toEqual([]);
    });
  });

  it("refuses a poster whose host trust was removed on both v1 routes before any bound or storage read, and never calls the model", async () => {
    await inRollback(async (tx) => {
      const poster = await seedUser(tx, "pengunggah");
      stageAs(poster);
      const competitionId = await createManualDraft();
      const documentKey = `${readingDocumentKeyPrefix(competitionId)}${randomUUID()}.pdf`;
      // Planted directly: staff remove host trust through a screen outside this step.
      await tx
        .update(schema.users)
        .set({ hostTrustRemovedAt: new Date() })
        .where(eq(schema.users.id, poster.id));
      state.create.mockResolvedValue(modelReply());
      const windowCountsBefore = new Map(state.windowCounts);

      const refusedReading = await readManual(competitionId, { caption: CAPTION, documentKey });
      const refusedGrant = await reply(
        await manualDocumentGrantRoute(
          jsonRequest({ mimeType: "application/pdf", sizeBytes: 100 }),
          paramsOf(competitionId),
        ),
      );

      expect(refusedReading.status).toBe(403);
      expect(refusedReading.body.error.code).toBe("host_trust_removed");
      expect(refusedGrant.status).toBe(403);
      expect(refusedGrant.body.error.code).toBe("host_trust_removed");
      expect(state.create).not.toHaveBeenCalled();
      expect(state.windowCounts).toEqual(windowCountsBefore);
      expect(state.storageReads).toBe(0);
    });
  });

  it("refuses a poster whose email is not confirmed on both v1 routes and never calls the model", async () => {
    await inRollback(async (tx) => {
      const poster = await seedUser(tx, "pengunggah");
      stageAs(poster);
      const competitionId = await createManualDraft();
      await tx
        .update(schema.users)
        .set({ emailVerified: null })
        .where(eq(schema.users.id, poster.id));
      state.create.mockResolvedValue(modelReply());

      const refusedReading = await readManual(competitionId);
      const refusedGrant = await reply(
        await manualDocumentGrantRoute(
          jsonRequest({ mimeType: "application/pdf", sizeBytes: 100 }),
          paramsOf(competitionId),
        ),
      );

      expect(refusedReading.status).toBe(403);
      expect(refusedReading.body.error.code).toBe("repost_email_not_confirmed");
      expect(refusedGrant.status).toBe(403);
      expect(refusedGrant.body.error.code).toBe("repost_email_not_confirmed");
      expect(state.create).not.toHaveBeenCalled();
    });
  });
});

describeDb("the bound windows of a reading (real database)", () => {
  it("refuses a reading once the account's day window is spent, with that window's Retry-After, and never calls the model", async () => {
    await inRollback(async (tx) => {
      const poster = await seedUser(tx, "pengunggah");
      stageAs(poster);
      const competitionId = await createManualDraft();
      state.windowCounts.set(
        `${REPOST_READING_ACCOUNT_DAY_LIMIT.keyPrefix}${poster.id}`,
        REPOST_READING_ACCOUNT_DAY_LIMIT.limit,
      );
      state.create.mockResolvedValue(modelReply());

      const refused = await readManual(competitionId);

      expect(refused.status).toBe(429);
      expect(refused.body.error.code).toBe("repost_reading_rate_limited");
      expect(refused.retryAfter).toBe(String(REPOST_READING_ACCOUNT_DAY_LIMIT.windowSeconds));
      expect(state.create).not.toHaveBeenCalled();
    });
  });

  it("refuses a reading once the platform's day window is spent, with that window's Retry-After, and never calls the model", async () => {
    await inRollback(async (tx) => {
      stageAs(await seedUser(tx, "pengunggah"));
      const competitionId = await createManualDraft();
      state.windowCounts.set(
        REPOST_READING_PLATFORM_DAY_LIMIT.key,
        REPOST_READING_PLATFORM_DAY_LIMIT.limit,
      );
      state.create.mockResolvedValue(modelReply());

      const refused = await readManual(competitionId);

      expect(refused.status).toBe(429);
      expect(refused.body.error.code).toBe("repost_reading_rate_limited");
      expect(refused.retryAfter).toBe(String(REPOST_READING_PLATFORM_DAY_LIMIT.windowSeconds));
      expect(state.create).not.toHaveBeenCalled();
    });
  });

  it("runs a platform_ops reading on the staff route after the account's hour window is spent, and adds to none of the three keys", async () => {
    await inRollback(async (tx) => {
      const operator = await seedUser(tx, "ops_baca", "platform_ops");
      stageAs(operator, "platform_ops");
      const competitionId = await createStaffDraft();
      state.windowCounts.set(
        `${REPOST_READING_ACCOUNT_HOUR_LIMIT.keyPrefix}${operator.id}`,
        REPOST_READING_ACCOUNT_HOUR_LIMIT.limit,
      );
      state.create.mockResolvedValue(modelReply());
      const windowCountsBefore = new Map(state.windowCounts);

      const answer = await readStaff(competitionId);

      expect(answer.status).toBe(200);
      expect(state.create).toHaveBeenCalledTimes(1);
      expect(state.windowCounts).toEqual(windowCountsBefore);
    });
  });

  it("a platform_ops reading runs while the counter cannot count", async () => {
    await inRollback(async (tx) => {
      const operator = await seedUser(tx, "ops_baca", "platform_ops");
      stageAs(operator, "platform_ops");
      const staffDraftId = await createStaffDraft();
      const candidate = await seedUser(tx, "pembaca_biasa");
      stageAs(candidate);
      const manualDraftId = await createManualDraft();
      state.counterFails = true;
      state.create.mockResolvedValue(modelReply());

      stageAs(operator, "platform_ops");
      const staffAnswer = await readStaff(staffDraftId);

      expect(staffAnswer.status).toBe(200);
      expect(state.create).toHaveBeenCalledTimes(1);

      stageAs(candidate);
      const candidateAnswer = await readManual(manualDraftId);

      expect(candidateAnswer.status).toBe(503);
      expect(candidateAnswer.body.error.code).toBe("repost_reading_unavailable");
      expect(state.create).toHaveBeenCalledTimes(1);
    });
  });

  it("runs a platform_ops account's reading of its own manual repost on the poster route after the hour window is spent, adds to none of the three keys and writes no staff audit entry", async () => {
    await inRollback(async (tx) => {
      const operator = await seedUser(tx, "ops_baca", "platform_ops");
      stageAs(operator, "platform_ops");
      const competitionId = await createManualDraft();
      state.windowCounts.set(
        `${REPOST_READING_ACCOUNT_HOUR_LIMIT.keyPrefix}${operator.id}`,
        REPOST_READING_ACCOUNT_HOUR_LIMIT.limit,
      );
      state.create.mockResolvedValue(modelReply());
      const windowCountsBefore = new Map(state.windowCounts);

      const answer = await readManual(competitionId);

      expect(answer.status).toBe(200);
      expect(state.create).toHaveBeenCalledTimes(1);
      expect(state.windowCounts).toEqual(windowCountsBefore);
      const readEntries = (await operatorAuditRowsOf(tx, competitionId)).filter(
        (row) => row.eventType === REPOST_AUDIT_EVENTS.readByReader,
      );
      expect(readEntries).toHaveLength(0);
      expect(readingLineOf()).toMatchObject({ competitionId, outcome: "ok" });
    });
  });
});

const WEBSITE_ADDRESS = "https://lomba-uji.example.org/info";
const WEBSITE_TEXT = "Halaman resmi: biaya gratis, situs-halaman-4417";

const sentTextOf = (callIndex: number): string => {
  const content = sentRequestOf(callIndex).messages[0]?.content ?? [];
  return content.find((block) => block.type === "text")?.text ?? "";
};

const stageReadablePage = (): void => {
  state.fetchPage.mockResolvedValue({ kind: "text", text: WEBSITE_TEXT });
};

const readingLineOf = (index = 0) =>
  loggerSpies.info.mock.calls.filter(([line]) => line === "repost.reading")[index]?.[1];

describeDb("the website page of a reading (real database)", () => {
  const ADDRESSES_THAT_ARE_NOT_PUBLIC_WEB_ADDRESSES = [
    "http://127.0.0.1/",
    "http://[::1]/",
    "http://169.254.169.254/latest/meta-data/",
    "http://[::ffff:127.0.0.1]/",
    "ftp://lomba-uji.example.org/",
    "https://user:pw@lomba-uji.example.org/",
    "https://lomba-uji.example.org:8443/",
    "https://www.instagram.com/lomba",
    "bukan alamat",
  ];

  const refusedAddressDetails = (websiteUrl: string) => ({
    fields: ["websiteUrl"],
    reason: websiteUrl.includes("instagram.com") ? "website_social_media" : "website_not_public",
  });

  it.each(ADDRESSES_THAT_ARE_NOT_PUBLIC_WEB_ADDRESSES)(
    "refuses %s with 400 on the field websiteUrl, before the bound, the fetch and the model",
    async (websiteUrl) => {
      await inRollback(async (tx) => {
        stageAs(await seedUser(tx, "pengunggah"));
        const competitionId = await createManualDraft();
        state.create.mockResolvedValue(modelReply());

        const answer = await readManual(competitionId, { caption: CAPTION, websiteUrl });

        expect(answer.status).toBe(400);
        expect(answer.body.error.code).toBe("repost_invalid_value");
        expect(answer.body.error.details).toEqual(refusedAddressDetails(websiteUrl));
        expect(state.create).not.toHaveBeenCalled();
        expect(state.fetchPage).not.toHaveBeenCalled();
        expect(state.windowCounts.size).toBe(0);
        expect(state.storageReads).toBe(0);
      });
    },
  );

  it("refuses the same addresses on the staff route, before the bound, the fetch and the model", async () => {
    await inRollback(async (tx) => {
      stageAs(await seedUser(tx, "ops_baca", "platform_ops"), "platform_ops");
      const competitionId = await createStaffDraft();
      state.create.mockResolvedValue(modelReply());

      for (const websiteUrl of ADDRESSES_THAT_ARE_NOT_PUBLIC_WEB_ADDRESSES) {
        const answer = await readStaff(competitionId, { caption: CAPTION, websiteUrl });

        expect(answer.status).toBe(400);
        expect(answer.body.error.details).toEqual(refusedAddressDetails(websiteUrl));
      }
      expect(state.create).not.toHaveBeenCalled();
      expect(state.fetchPage).not.toHaveBeenCalled();
      expect(state.windowCounts.size).toBe(0);
    });
  });

  it("reads a website the fetch refuses as unreachable and still calls the model once", async () => {
    await inRollback(async (tx) => {
      stageAs(await seedUser(tx, "pengunggah"));
      const competitionId = await createManualDraft();
      state.fetchPage.mockResolvedValue({ kind: "skipped", reason: "address_refused" });
      state.create.mockResolvedValue(modelReply());

      const answer = await readManual(competitionId, {
        caption: CAPTION,
        websiteUrl: WEBSITE_ADDRESS,
      });

      expect(answer.status).toBe(200);
      expect(answer.body).toMatchObject({
        websiteRead: false,
        websiteSkipReason: "website_unreachable",
      });
      expect(state.create).toHaveBeenCalledTimes(1);
      expect(sentTextOf(0)).not.toContain("ORGANISER WEBSITE PAGE");
      expect(readingLineOf()).toMatchObject({ outcome: "ok", websiteRead: false });
    });
  });

  it("puts the page text in its own marked section, with the tag of the caption's section", async () => {
    await inRollback(async (tx) => {
      stageAs(await seedUser(tx, "pengunggah"));
      const competitionId = await createManualDraft();
      stageReadablePage();
      state.create.mockResolvedValue(modelReply());

      const answer = await readManual(competitionId, {
        caption: CAPTION,
        websiteUrl: `  ${WEBSITE_ADDRESS}  `,
      });

      expect(answer.status).toBe(200);
      expect(answer.body).toMatchObject({ websiteRead: true, websiteSkipReason: null });
      expect(state.fetchPage).toHaveBeenCalledTimes(1);
      expect(state.fetchPage).toHaveBeenCalledWith(WEBSITE_ADDRESS);
      const text = sentTextOf(0);
      const tag = /START ([0-9a-f]{8})\]/.exec(text)?.[1];
      expect(tag).toBeDefined();
      expect(text).toContain(
        `[ORGANISER WEBSITE PAGE START ${tag}]\n${WEBSITE_TEXT}\n[ORGANISER WEBSITE PAGE END ${tag}]`,
      );
      expect(text).toContain(`[CAPTION OF THE POST START ${tag}]`);
      expect(text).not.toContain(WEBSITE_ADDRESS);
    });
  });

  it("fetches the page after the bound is counted and before the model is called", async () => {
    await inRollback(async (tx) => {
      stageAs(await seedUser(tx, "pengunggah"));
      const competitionId = await createManualDraft();
      stageReadablePage();
      state.create.mockResolvedValue(modelReply());

      await readManual(competitionId, { caption: CAPTION, websiteUrl: WEBSITE_ADDRESS });

      expect(state.windowCounts.size).toBeGreaterThan(0);
      const fetchOrder = state.fetchPage.mock.invocationCallOrder[0] ?? Infinity;
      const modelOrder = state.create.mock.invocationCallOrder[0] ?? 0;
      expect(fetchOrder).toBeLessThan(modelOrder);
    });
  });

  it("does not fetch the page when the bound refuses the reading", async () => {
    await inRollback(async (tx) => {
      const poster = await seedUser(tx, "pengunggah");
      stageAs(poster);
      const competitionId = await createManualDraft();
      state.windowCounts.set(
        `${REPOST_READING_ACCOUNT_DAY_LIMIT.keyPrefix}${poster.id}`,
        REPOST_READING_ACCOUNT_DAY_LIMIT.limit,
      );
      stageReadablePage();
      state.create.mockResolvedValue(modelReply());

      const refused = await readManual(competitionId, {
        caption: CAPTION,
        websiteUrl: WEBSITE_ADDRESS,
      });

      expect(refused.status).toBe(429);
      expect(state.fetchPage).not.toHaveBeenCalled();
      expect(state.create).not.toHaveBeenCalled();
    });
  });

  it.each([
    ["unreachable", "website_unreachable"],
    ["not_html", "website_not_html"],
    ["too_large", "website_too_large"],
    ["no_text", "website_no_text"],
  ])(
    "still gives a reading when the page is skipped as %s, saying websiteRead false and why",
    async (reason, code) => {
      await inRollback(async (tx) => {
        stageAs(await seedUser(tx, "pengunggah"));
        const competitionId = await createManualDraft();
        state.fetchPage.mockResolvedValue({ kind: "skipped", reason });
        state.create.mockResolvedValue(modelReply());

        const answer = await readManual(competitionId, {
          caption: CAPTION,
          websiteUrl: WEBSITE_ADDRESS,
        });

        expect(answer.status).toBe(200);
        expect(answer.body.proposal.title).toBe("Olimpiade Sains Contoh");
        expect(answer.body).toMatchObject({ websiteRead: false, websiteSkipReason: code });
        expect(state.create).toHaveBeenCalledTimes(1);
        expect(sentTextOf(0)).not.toContain("ORGANISER WEBSITE PAGE");
        expect(readingLineOf()).toMatchObject({ outcome: "ok", websiteRead: false });
      });
    },
  );

  it("says websiteRead false with no reason, and fetches nothing, when no address was given", async () => {
    await inRollback(async (tx) => {
      stageAs(await seedUser(tx, "pengunggah"));
      const competitionId = await createManualDraft();
      state.create.mockResolvedValue(modelReply());

      const answer = await readManual(competitionId);

      expect(answer.body).toMatchObject({ websiteRead: false, websiteSkipReason: null });
      expect(state.fetchPage).not.toHaveBeenCalled();
    });
  });

  it("reads a page given alone, and answers 422 when that page is skipped and nothing else is there", async () => {
    await inRollback(async (tx) => {
      stageAs(await seedUser(tx, "pengunggah"));
      const competitionId = await createManualDraft();
      state.create.mockResolvedValue(modelReply());
      stageReadablePage();

      const read = await readManual(competitionId, { websiteUrl: WEBSITE_ADDRESS });
      state.fetchPage.mockResolvedValue({ kind: "skipped", reason: "unreachable" });
      const skipped = await readManual(competitionId, { websiteUrl: WEBSITE_ADDRESS });

      expect(read.status).toBe(200);
      expect(skipped.status).toBe(422);
      expect(skipped.body.error.code).toBe("repost_reading_nothing_to_read");
      expect(state.create).toHaveBeenCalledTimes(1);
    });
  });

  it("takes the page on the staff route too", async () => {
    await inRollback(async (tx) => {
      stageAs(await seedUser(tx, "ops_baca", "platform_ops"), "platform_ops");
      const competitionId = await createStaffDraft();
      stageReadablePage();
      state.create.mockResolvedValue(modelReply());

      const answer = await readStaff(competitionId, {
        caption: CAPTION,
        websiteUrl: WEBSITE_ADDRESS,
      });

      expect(answer.status).toBe(200);
      expect(answer.body).toMatchObject({ websiteRead: true, websiteSkipReason: null });
      expect(sentTextOf(0)).toContain(WEBSITE_TEXT);
    });
  });

  it("records websitesSent 1 in the staff audit when the page text was sent", async () => {
    await inRollback(async (tx) => {
      stageAs(await seedUser(tx, "ops_baca", "platform_ops"), "platform_ops");
      const competitionId = await createStaffDraft();
      stageReadablePage();
      state.create.mockResolvedValue(modelReply());

      const answer = await readStaff(competitionId, {
        caption: CAPTION,
        websiteUrl: WEBSITE_ADDRESS,
      });

      expect(answer.status).toBe(200);
      const rows = (await operatorAuditRowsOf(tx, competitionId)).filter(
        (row) => row.eventType === REPOST_AUDIT_EVENTS.readByReader,
      );
      expect(rows).toHaveLength(1);
      expect(rows[0]?.metadata).toMatchObject({ websitesSent: 1 });
      expect(JSON.stringify(rows[0])).not.toContain("lomba-uji.example.org");
    });
  });

  it("logs whether the page was read and never the page text or its address", async () => {
    await inRollback(async (tx) => {
      stageAs(await seedUser(tx, "pengunggah"));
      const competitionId = await createManualDraft();
      stageReadablePage();
      state.create.mockResolvedValueOnce(modelReply());
      state.create.mockResolvedValueOnce(modelReply("refusal"));

      await readManual(competitionId, { caption: CAPTION, websiteUrl: WEBSITE_ADDRESS });
      const refused = await readManual(competitionId, {
        caption: CAPTION,
        websiteUrl: WEBSITE_ADDRESS,
      });

      expect(refused.status).toBe(502);
      expect(readingLineOf(0)).toMatchObject({ outcome: "ok", websiteRead: true });
      expect(readingLineOf(1)).toMatchObject({
        outcome: "repost_reading_refused",
        websiteRead: true,
      });
      expect(loggedText()).not.toContain("situs-halaman-4417");
      expect(loggedText()).not.toContain("lomba-uji.example.org");
      expect(JSON.stringify(refused.body)).not.toContain("situs-halaman-4417");
    });
  });
});

type SourcesToSend = { poster?: boolean; document?: boolean };

// The caption is always sent. The poster is one stored image and the document is stored and granted.
const draftToRead = async (tx: Database, sources: SourcesToSend = {}) => {
  stageAs(await seedUser(tx, "pengunggah"));
  const competitionId = await createManualDraft();
  if (sources.poster) await attachPosterImage(competitionId);
  const documentKey = sources.document ? await grantAndStoreDocument(competitionId) : null;
  const body = documentKey === null ? { caption: CAPTION } : { caption: CAPTION, documentKey };
  return { competitionId, body };
};

const statedFee = (amount: number, basis = "per_person") => ({
  fee_state: "stated",
  fee_waves: [{ amount_idr: amount, until: DATE_NOT_PRINTED }],
  fee_basis: basis,
});

const DIFFERENT_FEE_LINE = "differ | fee | Cabang Poster | poster: 50000 ; document: 45000";
const DIFFERENT_OPEN_LINE =
  "differ | registration_open | Cabang Olimpiade | poster: 2026-12-01 ; caption: 2026-11-28";
const resultBeforeCloseCheckOf = (cabangLabel: string) => ({
  field: "result_date",
  cabangIndex: 0,
  cabangLabel,
  reason: "date_before_close",
  candidates: [{ source: null, value: "2026-01-05" }],
  suggestion: "2027-01-05",
});

describeDb("the stages of a reading whose year is to be checked (real database)", () => {
  // Read in March 2027, a 20 January without a year can be 2027, just ahead of a cabang of that
  // spring, or 2028.
  const MARCH_2027 = new Date("2027-03-05T03:00:00Z");
  const SPRING_CABANG = [
    {
      registration_open: { day: 1, month: 2, year: 2027 },
      registration_close: { day: 31, month: 3, year: 2027 },
    },
  ];

  const readInMarch = async (tx: Database, stageLine: string, readingChecks: string[] = []) => {
    const { competitionId } = await draftToRead(tx, { poster: true });
    const lomba = { stages: [stageLine] };
    const answered = answerWith({ lomba, cabang: SPRING_CABANG, readingChecks });
    state.create.mockResolvedValue(replyWithAnswer(answered));
    const editor = { userId: state.actorUserId!, role: "candidate" as const };
    const body = parseReadingBody({ caption: CAPTION });
    return readRepostForProposal({ kind: "poster", editor }, competitionId, body, tx, MARCH_2027);
  };

  it("gives the stage and its first day for a final on 20 January without a year", async () => {
    await inRollback(async (tx) => {
      const read = await readInMarch(tx, "Final | 0000-01-20 |  | ");

      expect(read.proposal.stages).toEqual([
        { title: "Final", startDate: "2028-01-20", endDate: null },
      ]);
      expect(read.stagesWithYearToCheck).toEqual([{ title: "Final", startDate: "2028-01-20" }]);
    });
  });

  it("gives no stage to check for a day whose year is printed", async () => {
    await inRollback(async (tx) => {
      const read = await readInMarch(tx, "Final | 2028-01-20 |  | ");

      expect(read.proposal.stages).toHaveLength(1);
      expect(read.stagesWithYearToCheck).toEqual([]);
    });
  });

  it("gives no stage to check for a stage a check disputes", async () => {
    await inRollback(async (tx) => {
      const disputed = "differ | stage | Final | poster: 0000-01-20 ; caption: 0000-01-22";

      const read = await readInMarch(tx, "Final | 0000-01-20 |  | ", [disputed]);

      expect(read.checks.map((check) => check.field)).toEqual(["stage"]);
      expect(read.stagesWithYearToCheck).toEqual([]);
    });
  });
});

describeDb("the checks of a reading (real database)", () => {
  it("returns no check when the reading found nothing", async () => {
    await inRollback(async (tx) => {
      const { competitionId, body } = await draftToRead(tx);
      const lomba = { competition_name: "", organizer_name: "", source_account: "" };
      state.create.mockResolvedValue(replyWithAnswer(answerWith({ lomba, cabang: [] })));

      const answer = await readManual(competitionId, body);

      expect(answer.status).toBe(200);
      expect(answer.body.proposal).toEqual({});
      expect(answer.body.checks).toEqual([]);
      expect(answer.body.imageCutOff).toBe(false);
    });
  });

  it("leaves out a fee two sent sources state differently and returns each value with its source", async () => {
    await inRollback(async (tx) => {
      const { competitionId, body } = await draftToRead(tx, { poster: true, document: true });
      const cabang = [{ competition_title: "Cabang Poster", ...statedFee(50000) }];
      state.create.mockResolvedValue(
        replyWithAnswer(answerWith({ cabang, readingChecks: [DIFFERENT_FEE_LINE] })),
      );

      const answer = await readManual(competitionId, body);

      expect(answer.status).toBe(200);
      const category = answer.body.proposal.categories[0];
      expect(category.feeState).toBeNull();
      expect(category.feeBasis).toBeNull();
      expect(category.feeWaves).toEqual([]);
      expect(answer.body.checks).toEqual([
        {
          field: "fee",
          cabangIndex: 0,
          cabangLabel: "Cabang Poster",
          reason: "sources_differ",
          candidates: [
            { source: "poster", value: "50000" },
            { source: "document", value: "45000" },
          ],
          suggestion: null,
        },
      ]);
      expect(answer.body.imageCutOff).toBe(false);
    });
  });

  it("drops the value of a source that was not sent and proposes the fee as before when one source is left", async () => {
    await inRollback(async (tx) => {
      const { competitionId, body } = await draftToRead(tx);
      const cabang = [{ competition_title: "Cabang Poster", ...statedFee(50000) }];
      const readingChecks = ["differ | fee | Cabang Poster | caption: 50000 ; document: 45000"];
      state.create.mockResolvedValue(replyWithAnswer(answerWith({ cabang, readingChecks })));

      const answer = await readManual(competitionId, body);

      expect(answer.status).toBe(200);
      expect(answer.body.checks).toEqual([]);
      const category = answer.body.proposal.categories[0];
      expect(category.feeState).toBe("stated");
      expect(category.feeWaves).toEqual([{ amount: 50000, endsOn: null, name: null }]);
    });
  });

  it("drops a line whose values are the same after tidying", async () => {
    await inRollback(async (tx) => {
      const { competitionId, body } = await draftToRead(tx, { poster: true });
      const cabang = [
        {
          competition_title: "Cabang Poster",
          location_type: "offline",
          city: "Bandung",
          ...statedFee(75000, "per_team"),
        },
      ];
      const readingChecks = [
        "differ | city | | poster: Kota Bandung ; caption: bandung",
        "differ | fee | Cabang Poster | poster: Rp 75.000 per tim ; caption: 75000",
      ];
      state.create.mockResolvedValue(replyWithAnswer(answerWith({ cabang, readingChecks })));

      const answer = await readManual(competitionId, body);

      expect(answer.status).toBe(200);
      expect(answer.body.checks).toEqual([]);
      expect(answer.body.proposal.categories[0].locationCity).toBe("Bandung");
      expect(answer.body.proposal.categories[0].feeWaves).toEqual([
        { amount: 75000, endsOn: null, name: null },
      ]);
    });
  });

  it("leaves out a lomba date the sources state differently, once", async () => {
    await inRollback(async (tx) => {
      const { competitionId, body } = await draftToRead(tx, { poster: true });
      const cabang = [{ registration_open: { day: 1, month: 12, year: 2026 } }];
      const readingChecks = [DIFFERENT_OPEN_LINE, DIFFERENT_OPEN_LINE];
      state.create.mockResolvedValue(replyWithAnswer(answerWith({ cabang, readingChecks })));

      const answer = await readManual(competitionId, body);

      expect(answer.status).toBe(200);
      expect(answer.body.proposal.categories[0].registrationStartDate).toBeNull();
      expect(answer.body.checks).toEqual([
        {
          field: "registration_open",
          cabangIndex: 0,
          cabangLabel: "Cabang Olimpiade",
          reason: "sources_differ",
          candidates: [
            { source: "poster", value: "2026-12-01" },
            { source: "caption", value: "2026-11-28" },
          ],
          suggestion: null,
        },
      ]);
    });
  });

  it("clears the names of two or more cabang that all carry the competition name", async () => {
    await inRollback(async (tx) => {
      const { competitionId, body } = await draftToRead(tx);
      const title = "Olimpiade Sains Contoh";
      const cabang = [10000, 20000, 30000].map((amount) => ({
        competition_title: title,
        ...statedFee(amount),
      }));
      state.create.mockResolvedValue(replyWithAnswer(answerWith({ cabang })));

      const answer = await readManual(competitionId, body);

      expect(answer.status).toBe(200);
      const categories = answer.body.proposal.categories as Array<{ title: string }>;
      expect(categories).toHaveLength(3);
      expect(categories.map((category) => category.title)).toEqual(["", "", ""]);
      expect(answer.body.checks).toEqual([
        {
          field: "competition_title",
          cabangIndex: null,
          cabangLabel: null,
          reason: "named_after_event",
          candidates: [],
          suggestion: null,
        },
      ]);
    });
  });

  it("keeps the name of a single cabang that carries the competition name", async () => {
    await inRollback(async (tx) => {
      const { competitionId, body } = await draftToRead(tx);
      const cabang = [{ competition_title: "Olimpiade Sains Contoh" }];
      state.create.mockResolvedValue(replyWithAnswer(answerWith({ cabang })));

      const answer = await readManual(competitionId, body);

      expect(answer.status).toBe(200);
      expect(answer.body.proposal.categories[0].title).toBe("Olimpiade Sains Contoh");
      expect(answer.body.checks).toEqual([]);
    });
  });

  it("marks the location when no source states it, and not when one does", async () => {
    await inRollback(async (tx) => {
      const { competitionId, body } = await draftToRead(tx);
      const unstated = answerWith({ cabang: [{ location_type: "", city: "" }] });
      const stated = answerWith({ cabang: [{ location_type: "online", city: "" }] });
      state.create.mockResolvedValueOnce(replyWithAnswer(unstated));
      state.create.mockResolvedValueOnce(replyWithAnswer(stated));

      const first = await readManual(competitionId, body);
      const second = await readManual(competitionId, body);

      expect(first.status).toBe(200);
      expect(first.body.checks).toEqual([
        {
          field: "location",
          cabangIndex: null,
          cabangLabel: null,
          reason: "not_stated",
          candidates: [],
          suggestion: null,
        },
      ]);
      expect(second.status).toBe(200);
      expect(second.body.checks).toEqual([]);
    });
  });

  it("marks a registration link shown only as a QR code, and not when a link was read", async () => {
    await inRollback(async (tx) => {
      const { competitionId, body } = await draftToRead(tx);
      const readingChecks = ["qr_only | registration_link | Cabang Olimpiade |"];
      const withoutLink = answerWith({ cabang: [{ registration_link: "" }], readingChecks });
      const withLink = answerWith({
        cabang: [{ registration_link: "https://lomba.example/daftar" }],
        readingChecks,
      });
      state.create.mockResolvedValueOnce(replyWithAnswer(withoutLink));
      state.create.mockResolvedValueOnce(replyWithAnswer(withLink));

      const first = await readManual(competitionId, body);
      const second = await readManual(competitionId, body);

      expect(first.status).toBe(200);
      expect(first.body.proposal.categories[0].registrationUrl).toBeNull();
      expect(first.body.checks).toEqual([
        {
          field: "registration_link",
          cabangIndex: 0,
          cabangLabel: "Cabang Olimpiade",
          reason: "qr_only",
          candidates: [],
          suggestion: null,
        },
      ]);
      expect(second.status).toBe(200);
      expect(second.body.checks).toEqual([]);
      expect(second.body.proposal.categories[0].registrationUrl).toBe(
        "https://lomba.example/daftar",
      );
    });
  });

  it("marks a prize printed only in words and proposes no amount", async () => {
    await inRollback(async (tx) => {
      const { competitionId, body } = await draftToRead(tx, { poster: true });
      const cabang = [{ competition_title: "Cabang Poster", prize_total_idr: null }];
      const readingChecks = ["words_only | prize_total | Cabang Poster | poster: jutaan rupiah"];
      state.create.mockResolvedValue(replyWithAnswer(answerWith({ cabang, readingChecks })));

      const answer = await readManual(competitionId, body);

      expect(answer.status).toBe(200);
      expect(answer.body.proposal.categories[0].prizeTotalAmount).toBeNull();
      expect(answer.body.checks).toEqual([
        {
          field: "prize_total",
          cabangIndex: 0,
          cabangLabel: "Cabang Poster",
          reason: "words_only",
          candidates: [{ source: "poster", value: "jutaan rupiah" }],
          suggestion: null,
        },
      ]);
    });
  });

  it("marks a result date before the registration close and suggests the next year", async () => {
    await inRollback(async (tx) => {
      const { competitionId, body } = await draftToRead(tx);
      const cabang = [
        {
          registration_close: { day: 20, month: 12, year: 2026 },
          result_date: { day: 5, month: 1, year: 2026 },
        },
      ];
      state.create.mockResolvedValue(replyWithAnswer(answerWith({ cabang })));

      const answer = await readManual(competitionId, body);

      expect(answer.status).toBe(200);
      expect(answer.body.proposal.categories[0].resultAnnouncementDate).toBeNull();
      expect(answer.body.checks).toEqual([resultBeforeCloseCheckOf("Cabang Olimpiade")]);
    });
  });

  it("leaves out an awards date before the result date with a check in its place, and proposes one on that day", async () => {
    await inRollback(async (tx) => {
      const { competitionId, body } = await draftToRead(tx);
      const cabang = [{ result_date: { day: 6, month: 2, year: 2027 } }];
      const beforeResult = { awarding_date: { day: 5, month: 2, year: 2027 } };
      state.create.mockResolvedValue(replyWithAnswer(answerWith({ cabang, lomba: beforeResult })));

      const answer = await readManual(competitionId, body);

      expect(answer.status).toBe(200);
      expect(answer.body.proposal).not.toHaveProperty("awardingDate");
      expect(answer.body.proposal.categories[0].resultAnnouncementDate).toBe("2027-02-06");
      expect(answer.body.checks).toEqual([
        {
          field: "awarding_date",
          cabangIndex: null,
          cabangLabel: null,
          reason: "awarding_out_of_order",
          candidates: [{ source: null, value: "2027-02-05" }],
          suggestion: null,
        },
      ]);

      const onResultDay = { awarding_date: { day: 6, month: 2, year: 2027 } };
      const noResultDay = { day: 0, month: 0, year: 0 };
      const withUndated = [...cabang, { competition_title: "Debat", result_date: noResultDay }];
      state.create.mockResolvedValue(
        replyWithAnswer(answerWith({ cabang: withUndated, lomba: onResultDay })),
      );

      const sameDay = await readManual(competitionId, body);

      expect(sameDay.body.proposal.categories[1].resultAnnouncementDate).toBe("2027-02-06");
      expect(sameDay.body.checks).toEqual([]);
    });
  });

  it("still marks that result date when the sources also differ on the close it is compared with", async () => {
    await inRollback(async (tx) => {
      const { competitionId, body } = await draftToRead(tx, { poster: true });
      const cabang = [
        {
          competition_title: "Cabang Poster",
          registration_close: { day: 20, month: 12, year: 2026 },
          result_date: { day: 5, month: 1, year: 2026 },
        },
      ];
      const readingChecks = [
        "differ | registration_close | Cabang Poster | poster: 2026-12-20 ; caption: 2026-12-13",
      ];
      state.create.mockResolvedValue(replyWithAnswer(answerWith({ cabang, readingChecks })));

      const answer = await readManual(competitionId, body);

      expect(answer.status).toBe(200);
      expect(answer.body.checks).toEqual([
        resultBeforeCloseCheckOf("Cabang Poster"),
        {
          field: "registration_close",
          cabangIndex: 0,
          cabangLabel: "Cabang Poster",
          reason: "sources_differ",
          candidates: [
            { source: "poster", value: "2026-12-20" },
            { source: "caption", value: "2026-12-13" },
          ],
          suggestion: null,
        },
      ]);
      expect(answer.body.proposal.categories[0].registrationEnd).toBeNull();
    });
  });

  it("proposes no event start that equals the registration open date", async () => {
    await inRollback(async (tx) => {
      const { competitionId, body } = await draftToRead(tx);
      const cabang = [
        {
          registration_open: { day: 1, month: 12, year: 2026 },
          event_start: { day: 1, month: 12, year: 2026 },
          event_end: { day: 10, month: 1, year: 2027 },
        },
      ];
      state.create.mockResolvedValue(replyWithAnswer(answerWith({ cabang })));

      const answer = await readManual(competitionId, body);

      expect(answer.status).toBe(200);
      const [category] = answer.body.proposal.categories;
      expect(category.eventStartDate).toBeNull();
      expect(category.registrationStartDate).toBe("2026-12-01");
      expect(category.eventEndDate).toBeNull();
    });
  });

  it("proposes no copied event start when the sources also differ on the open date", async () => {
    await inRollback(async (tx) => {
      const { competitionId, body } = await draftToRead(tx, { poster: true });
      const cabang = [
        {
          registration_open: { day: 1, month: 12, year: 2026 },
          event_start: { day: 1, month: 12, year: 2026 },
          event_end: { day: 10, month: 1, year: 2027 },
        },
      ];
      const readingChecks = [DIFFERENT_OPEN_LINE];
      state.create.mockResolvedValue(replyWithAnswer(answerWith({ cabang, readingChecks })));

      const answer = await readManual(competitionId, body);

      expect(answer.status).toBe(200);
      const [category] = answer.body.proposal.categories;
      expect(category.eventStartDate).toBeNull();
      expect(category.registrationStartDate).toBeNull();
    });
  });

  it("says a poster image looks cut off", async () => {
    await inRollback(async (tx) => {
      const { competitionId, body } = await draftToRead(tx, { poster: true });
      state.create.mockResolvedValue(
        replyWithAnswer(answerWith({ readingChecks: ["cut_off | | |"] })),
      );

      const answer = await readManual(competitionId, body);

      expect(answer.status).toBe(200);
      expect(answer.body.imageCutOff).toBe(true);
      expect(answer.body.checks).toEqual([]);
    });
  });

  it("proposes each cabang's submission deadline and result date", async () => {
    await inRollback(async (tx) => {
      const { competitionId, body } = await draftToRead(tx);
      const close = { day: 20, month: 12, year: 2026 };
      const cabang = [
        {
          competition_title: "Cabang Esai",
          registration_close: close,
          submission_deadline: { day: 10, month: 1, year: 2027 },
          result_date: { day: 20, month: 1, year: 2027 },
        },
        {
          competition_title: "Cabang Poster",
          registration_close: close,
          submission_deadline: { day: 12, month: 1, year: 2027 },
          result_date: { day: 25, month: 1, year: 2027 },
        },
      ];
      state.create.mockResolvedValue(replyWithAnswer(answerWith({ cabang })));

      const answer = await readManual(competitionId, body);

      expect(answer.status).toBe(200);
      const categories = answer.body.proposal.categories;
      expect(categories[0].submissionDeadline).toEqual({ date: "2027-01-10", time: null });
      expect(categories[1].submissionDeadline).toEqual({ date: "2027-01-12", time: null });
      expect(categories[0].resultAnnouncementDate).toBe("2027-01-20");
      expect(categories[1].resultAnnouncementDate).toBe("2027-01-25");
    });
  });

  it("completes a printed link that has no http", async () => {
    await inRollback(async (tx) => {
      const { competitionId, body } = await draftToRead(tx);
      const cabang = [{ registration_link: "bit.ly/daftar-contoh" }];
      const lomba = { guidebooks: ["Panduan | www.lomba.example/panduan"] };
      state.create.mockResolvedValue(replyWithAnswer(answerWith({ cabang, lomba })));

      const answer = await readManual(competitionId, body);

      expect(answer.status).toBe(200);
      const [category] = answer.body.proposal.categories;
      expect(category.registrationUrl).toBe("https://bit.ly/daftar-contoh");
      expect(answer.body.proposal.guidebooks).toEqual([
        { name: "Panduan", url: "https://www.lomba.example/panduan", fileId: null },
      ]);
    });
  });

  it("takes the given site address as the registration link when the poster prints only that site's name", async () => {
    await inRollback(async (tx) => {
      const { competitionId } = await draftToRead(tx);
      stageReadablePage();
      const bareName = answerWith({ cabang: [{ registration_link: "lomba-uji.example.org" }] });
      const withPath = answerWith({
        cabang: [{ registration_link: "lomba-uji.example.org/daftar" }],
      });
      state.create.mockResolvedValueOnce(replyWithAnswer(bareName));
      state.create.mockResolvedValueOnce(replyWithAnswer(withPath));
      const body = { caption: CAPTION, websiteUrl: WEBSITE_ADDRESS };

      const first = await readManual(competitionId, body);
      const second = await readManual(competitionId, body);

      expect(first.status).toBe(200);
      expect(first.body.proposal.categories[0].registrationUrl).toBe(WEBSITE_ADDRESS);
      expect(second.status).toBe(200);
      expect(second.body.proposal.categories[0].registrationUrl).toBe(
        "https://lomba-uji.example.org/daftar",
      );
    });
  });

  it("takes the given site address as the link of each cabang that prints only the name of that site", async () => {
    await inRollback(async (tx) => {
      const { competitionId } = await draftToRead(tx);
      stageReadablePage();
      const cabang = [
        { registration_link: "lomba-uji.example.org" },
        { registration_link: "lomba-uji.example.org/daftar" },
        { registration_link: "https://lain.example.org" },
      ];
      state.create.mockResolvedValue(replyWithAnswer(answerWith({ cabang })));

      const answer = await readManual(competitionId, {
        caption: CAPTION,
        websiteUrl: WEBSITE_ADDRESS,
      });

      expect(answer.status).toBe(200);
      const categories = answer.body.proposal.categories as Array<{ registrationUrl: string }>;
      expect(categories.map((category) => category.registrationUrl)).toEqual([
        WEBSITE_ADDRESS,
        "https://lomba-uji.example.org/daftar",
        "https://lain.example.org",
      ]);
    });
  });

  it("answers each cabang with its own values and none beside them", async () => {
    await inRollback(async (tx) => {
      const { competitionId, body } = await draftToRead(tx);
      const cabang = [
        {
          competition_title: "Lomba Esai",
          registration_link: "",
          registration_open: { day: 5, month: 12, year: 2026 },
          event_start: { day: 10, month: 1, year: 2027 },
          event_end: { day: 12, month: 1, year: 2027 },
          location_type: "online",
          prizes: [{ title: "Juara 1", text: "Trofi" }],
        },
        {
          competition_title: "Lomba Poster",
          registration_link: "https://lomba.example/daftar",
          registration_open: { day: 1, month: 12, year: 2026 },
          event_start: { day: 8, month: 1, year: 2027 },
          event_end: { day: 9, month: 1, year: 2027 },
          location_type: "offline",
          city: "Bandung",
          prizes: [{ title: "Juara 1", text: "Medali" }],
        },
      ];
      state.create.mockResolvedValue(replyWithAnswer(answerWith({ cabang })));

      const answer = await readManual(competitionId, body);

      expect(answer.status).toBe(200);
      const { proposal } = answer.body;
      expect(proposal.categories[0]).toMatchObject({
        registrationUrl: null,
        registrationStartDate: "2026-12-05",
        eventStartDate: null,
        eventEndDate: null,
        resultAnnouncementDate: null,
        location: "online",
        locationCity: null,
        prizes: [{ title: "Juara 1", description: "Trofi" }],
      });
      expect(proposal.categories[1]).toMatchObject({
        registrationUrl: "https://lomba.example/daftar",
        registrationStartDate: "2026-12-01",
        eventStartDate: null,
        eventEndDate: null,
        resultAnnouncementDate: null,
        location: "offline",
        locationCity: "Bandung",
        prizes: [{ title: "Juara 1", description: "Medali" }],
      });
      const oldTopKeys = [
        "registrationUrl",
        "guidebookUrl",
        "registrationStartDate",
        "eventStartDate",
        "eventEndDate",
        "resultAnnouncementDate",
        "awardingDate",
        "location",
        "locationCity",
        "description",
      ];
      expect(oldTopKeys.filter((key) => key in proposal)).toEqual([]);
    });
  });

  it("cuts a description of more than 2000 characters at a sentence end", async () => {
    await inRollback(async (tx) => {
      const { competitionId, body } = await draftToRead(tx);
      const sentence = `${"a".repeat(99)}.`;
      const description = Array(21).fill(sentence).join(" ");
      state.create.mockResolvedValue(replyWithAnswer(answerWith({ cabang: [{ description }] })));

      const answer = await readManual(competitionId, body);

      expect(answer.status).toBe(200);
      const [category] = answer.body.proposal.categories;
      expect(category.description).toBe(Array(19).fill(sentence).join(" "));
      expect(category.description).toHaveLength(1918);
    });
  });

  it("merges cabang that share name, dates and fees and keeps a cabang whose fee differs", async () => {
    await inRollback(async (tx) => {
      const { competitionId, body } = await draftToRead(tx);
      const close = { day: 20, month: 12, year: 2026 };
      const cabang = [20000, 20000, 30000].map((amount) => ({
        competition_title: "Cabang Esai",
        registration_close: close,
        ...statedFee(amount),
      }));
      state.create.mockResolvedValue(replyWithAnswer(answerWith({ cabang })));

      const answer = await readManual(competitionId, body);

      expect(answer.status).toBe(200);
      const categories = answer.body.proposal.categories;
      expect(categories).toHaveLength(2);
      expect(categories[0].feeWaves).toEqual([{ amount: 20000, endsOn: null, name: null }]);
      expect(categories[1].feeWaves).toEqual([{ amount: 30000, endsOn: null, name: null }]);
    });
  });

  it("drops a contact role that only repeats the name", async () => {
    await inRollback(async (tx) => {
      const { competitionId, body } = await draftToRead(tx);
      const contacts = [{ name: "Admin Panitia", phone: "0812-3456-7890", role: "Admin Panitia" }];
      state.create.mockResolvedValue(replyWithAnswer(answerWith({ cabang: [{ contacts }] })));

      const answer = await readManual(competitionId, body);

      expect(answer.status).toBe(200);
      expect(answer.body.proposal.contacts).toEqual([
        { name: "Admin Panitia", phone: "6281234567890", roleLabel: null },
      ]);
    });
  });

  it("sends the reading schema with reading_checks and the reading instruction", async () => {
    await inRollback(async (tx) => {
      const { competitionId, body } = await draftToRead(tx);
      state.create.mockResolvedValue(replyWithAnswer(answerWith()));

      const answer = await readManual(competitionId, body);

      expect(answer.status).toBe(200);
      const { schema: sentSchema } = sentRequestOf(0).output_config.format;
      expect(sentSchema).toEqual(READING_SCHEMA);
      expect(sentSchema.properties.reading_checks).toEqual({
        type: "array",
        description: READING_CHECKS_DESCRIPTION,
        items: { type: "string" },
      });
      expect(sentTextOf(0).endsWith(READING_INSTRUCTION)).toBe(true);
    });
  });
});

// Both operators pass canEditRepost, so only the channel and claim rule can refuse them.
type Barred = { competitionId: string; documentKey: string };

const storeDocument = (fileKey: string): void => {
  const bytes = docxWithText("Biaya pendaftaran gratis untuk seluruh peserta lomba sains ini");
  state.storedObjects.set(fileKey, { sizeBytes: bytes.length, contentType: null });
  state.objectBytes.set(fileKey, bytes);
};

// The claim is planted: the operator is active staff of the workspace that claimed the repost.
const barredByClaim = async (tx: Database): Promise<Barred> => {
  const operator = await seedUser(tx, "ops_penyelenggara", "platform_ops");
  stageAs(operator, "platform_ops");
  const competitionId = await createStaffDraft();
  const documentKey = `${readingDocumentKeyPrefix(competitionId)}${randomUUID()}.docx`;
  storeDocument(documentKey);
  const [workspace] = await tx
    .insert(schema.institutions)
    .values({
      displayName: "Ruang Klaim",
      slug: `ruang-${freshPart()}`,
      institutionType: "company",
    })
    .returning({ id: schema.institutions.id });
  await tx.insert(schema.institutionMemberships).values({
    institutionId: workspace!.id,
    userId: operator.id,
    membershipRole: "institution_staff",
  });
  await tx
    .update(schema.competitions)
    .set({ claimedAt: new Date(), institutionId: workspace!.id })
    .where(eq(schema.competitions.id, competitionId));
  return { competitionId, documentKey };
};

// The operator posted the repost before the account was given the staff role.
const barredByChannel = async (tx: Database): Promise<Barred> => {
  const poster = await seedUser(tx, "pengunggah_ops");
  stageAs(poster);
  const competitionId = await createManualDraft();
  const documentKey = await grantAndStoreDocument(competitionId);
  await tx.update(schema.users).set({ role: "platform_ops" }).where(eq(schema.users.id, poster.id));
  stageAs(poster, "platform_ops");
  return { competitionId, documentKey };
};

describeDb("the staff routes to an operator who may edit the repost (real database)", () => {
  const BARRED = [
    ["a claimed staff repost", barredByClaim, 409, "repost_claimed"],
    ["a manual repost", barredByChannel, 404, "repost_not_found"],
  ] as const;

  it.each(BARRED)("refuses a save of %s", async (_case, bar, status, code) => {
    await inRollback(async (tx) => {
      const { competitionId } = await bar(tx);

      const refused = await reply(
        await staffPatchRoute(jsonRequest({ title: "Judul dari staf" }), paramsOf(competitionId)),
      );

      expect(refused.status).toBe(status);
      expect(refused.body.error.code).toBe(code);
      const [row] = await tx
        .select({ title: schema.competitions.title })
        .from(schema.competitions)
        .where(eq(schema.competitions.id, competitionId));
      expect(row?.title).toBe("Lomba Uji Baca");
    });
  });

  it.each(BARRED)(
    "refuses a reading of %s, fetches nothing and leaves the document",
    async (_case, bar, status, code) => {
      await inRollback(async (tx) => {
        const { competitionId, documentKey } = await bar(tx);
        state.storageReads = 0;
        state.create.mockResolvedValue(modelReply());
        state.fetchPage.mockResolvedValue({ kind: "text", text: WEBSITE_TEXT });

        const refused = await readStaff(competitionId, {
          caption: CAPTION,
          documentKey,
          websiteUrl: "https://lomba.example/info",
        });

        expect(refused.status).toBe(status);
        expect(refused.body.error.code).toBe(code);
        expect(state.fetchPage).not.toHaveBeenCalled();
        expect(state.storageReads).toBe(0);
        expect(state.create).not.toHaveBeenCalled();
        expect(state.deleteAttempts).toEqual([]);
      });
    },
  );

  it.each(BARRED)("makes no document address for %s", async (_case, bar, status, code) => {
    await inRollback(async (tx) => {
      const { competitionId } = await bar(tx);
      state.presignedByteLengths.length = 0;

      const refused = await reply(
        await staffDocumentGrantRoute(
          jsonRequest({ mimeType: "application/pdf", sizeBytes: 3000 }),
          paramsOf(competitionId),
        ),
      );

      expect(refused.status).toBe(status);
      expect(refused.body.error.code).toBe(code);
      expect(state.presignedByteLengths).toEqual([]);
    });
  });

  it.each(BARRED)("makes no image address for %s", async (_case, bar, status, code) => {
    await inRollback(async (tx) => {
      const { competitionId } = await bar(tx);
      state.presignedByteLengths.length = 0;

      const refused = await reply(
        await staffImageGrantRoute(
          jsonRequest({ mimeType: "image/png", sizeBytes: 1000 }),
          paramsOf(competitionId),
        ),
      );

      expect(refused.status).toBe(status);
      expect(refused.body.error.code).toBe(code);
      expect(state.presignedByteLengths).toEqual([]);
    });
  });
});

const manualGuidebookRoutes = {
  grant: manualGuidebookGrantRoute,
  attach: manualGuidebookAttachRoute,
};

const staffGuidebookRoutes = {
  grant: staffGuidebookGrantRoute,
  attach: staffGuidebookAttachRoute,
};

// Grants, stores and attaches one guidebook file, the way the form does, and returns its id.
const saveGuidebookFile = async (
  routes: typeof manualGuidebookRoutes,
  competitionId: string,
): Promise<string> => {
  const file = {
    mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    sizeBytes: 3000,
  };
  const grant = await reply(await routes.grant(jsonRequest(file), paramsOf(competitionId)));
  expect(grant.status).toBe(201);
  const fileKey = grant.body.fileKey as string;
  storeDocument(fileKey);
  const attached = await reply(
    await routes.attach(
      jsonRequest({ fileKey, fileName: "panduan.docx" }),
      paramsOf(competitionId),
    ),
  );
  expect(attached.status).toBe(201);
  return attached.body.file.id as string;
};

const guidebookRowsOf = (tx: Database, fileId: string) =>
  tx.select().from(schema.repostGuidebookFiles).where(eq(schema.repostGuidebookFiles.id, fileId));

// Saves one guidebook file and puts the given text in its stored bytes.
const saveGuidebookWithText = async (
  tx: Database,
  competitionId: string,
  text: string,
): Promise<{ fileId: string; r2Key: string }> => {
  const fileId = await saveGuidebookFile(manualGuidebookRoutes, competitionId);
  const [row] = await guidebookRowsOf(tx, fileId);
  if (!row) throw new Error("No guidebook row");
  const bytes = docxWithText(text);
  state.storedObjects.set(row.r2Key, { sizeBytes: bytes.length, contentType: null });
  state.objectBytes.set(row.r2Key, bytes);
  return { fileId, r2Key: row.r2Key };
};

const guidebookFilesBody = (...files: Array<[fileId: string, name: string]>) => ({
  guidebookFiles: files.map(([fileId, name]) => ({ fileId, name })),
});

// The text between the markers of each guidebook section of a sent request.
const sentGuidebookSectionsOf = (callIndex: number): string[] => {
  const pattern = /\[GUIDEBOOK START ([0-9a-f]{8})\]\n([\s\S]*?)\n\[GUIDEBOOK END \1\]/g;
  return [...sentTextOf(callIndex).matchAll(pattern)].map((match) => match[2] ?? "");
};

const DEBATE_TEXT = "Buku panduan lomba debat dengan biaya pendaftaran seratus ribu rupiah";
const ESSAY_TEXT = "Buku panduan lomba esai dengan batas pengumpulan naskah bulan depan";
const SCANNED_TEXT = "";
const UNREAD_TEXT = "(This file could not be read.)";

const sectionTextOf = (number: number, name: string, text: string): string =>
  `Guidebook number: ${number}\nName in the form: ${name}\n\n${text}`;

const SOURCE_POST = "https://www.instagram.com/p/contoh/";
const PRINTED_LINK = "https://lomba.example/daftar";
const CONDITIONS = "Follow akun penyelenggara, lalu tag 3 teman.";

// One cabang registered for in the given ways, with no printed link unless the overrides give one.
const answerRegisteredBy = (
  registration_ways: string,
  overrides: Record<string, unknown> = {},
  readingChecks: string[] = [],
) => {
  const cabang = {
    registration_link: "",
    registration_ways,
    registration_instructions: CONDITIONS,
    ...overrides,
  };
  return replyWithAnswer(answerWith({ cabang: [cabang], readingChecks }));
};

describeDb("how a read cabang is registered for (real database)", () => {
  it("a comment on this post gives the address of the source post", async () => {
    await inRollback(async (tx) => {
      const { competitionId } = await draftToRead(tx);
      const checks = ["qr_only | registration_link | |"];
      state.create.mockResolvedValue(answerRegisteredBy("this_post", {}, checks));
      const body = { caption: CAPTION, sourcePostUrl: SOURCE_POST };

      const answer = await readManual(competitionId, body);

      expect(answer.status).toBe(200);
      const [category] = answer.body.proposal.categories;
      expect(category.registrationUrl).toBe(SOURCE_POST);
      expect(category.registrationInstructions).toBe(CONDITIONS);
      expect(answer.body.sourcePostNeeded).toBe(false);
      // A link of a lower way leaves the line on the QR code.
      expect(answer.body.checks).toEqual([
        expect.objectContaining({ field: "registration_link", reason: "qr_only" }),
      ]);
      expect(JSON.stringify(sentRequestOf(0))).not.toContain(SOURCE_POST);
    });
  });

  it("without that address the panel is told", async () => {
    await inRollback(async (tx) => {
      const { competitionId, body } = await draftToRead(tx);
      state.create.mockResolvedValue(answerRegisteredBy("this_post"));

      const answer = await readManual(competitionId, body);

      expect(answer.status).toBe(200);
      expect(answer.body.proposal.categories[0].registrationUrl).toBeNull();
      expect(answer.body.sourcePostNeeded).toBe(true);
    });
  });

  it("a condition alone gives a text and no link", async () => {
    await inRollback(async (tx) => {
      const { competitionId } = await draftToRead(tx);
      state.create.mockResolvedValue(answerRegisteredBy("not_stated"));
      const body = { caption: CAPTION, sourcePostUrl: SOURCE_POST };

      const answer = await readManual(competitionId, body);

      expect(answer.status).toBe(200);
      const [category] = answer.body.proposal.categories;
      expect(category.registrationUrl).toBeNull();
      expect(category.registrationInstructions).toBe(CONDITIONS);
      expect(answer.body.sourcePostNeeded).toBe(false);
    });
  });

  it("a printed link wins over a comment", async () => {
    await inRollback(async (tx) => {
      const { competitionId } = await draftToRead(tx);
      const overrides = { registration_link: PRINTED_LINK };
      state.create.mockResolvedValue(answerRegisteredBy("this_post;printed_link", overrides));
      const body = { caption: CAPTION, sourcePostUrl: SOURCE_POST };

      const answer = await readManual(competitionId, body);

      expect(answer.status).toBe(200);
      expect(answer.body.proposal.categories[0].registrationUrl).toBe(PRINTED_LINK);
    });
  });

  it("sources that differ on the link get none", async () => {
    await inRollback(async (tx) => {
      const { competitionId } = await draftToRead(tx);
      stageReadablePage();
      const checks = [
        "differ | registration_link | | caption: https://lomba.example/a ; website: https://lomba.example/b",
      ];
      const overrides = { registration_link: PRINTED_LINK };
      state.create.mockResolvedValue(answerRegisteredBy("this_post", overrides, checks));
      const body = { caption: CAPTION, websiteUrl: WEBSITE_ADDRESS, sourcePostUrl: SOURCE_POST };

      const answer = await readManual(competitionId, body);

      expect(answer.status).toBe(200);
      const [category] = answer.body.proposal.categories;
      expect(category.registrationUrl).toBeNull();
      expect(category.registrationInstructions).toBe(CONDITIONS);
      expect(answer.body.sourcePostNeeded).toBe(false);
    });
  });
});

describe("the repost reading route limits", () => {
  it("each repost reading route allows 180 seconds", async () => {
    const manualRoute = await import("@/app/api/v1/reposts/[competitionId]/reading/route");
    const staffRoute = await import("@/app/api/platform-ops/reposts/[competitionId]/reading/route");

    expect(manualRoute.maxDuration).toBe(180);
    expect(staffRoute.maxDuration).toBe(180);
  });
});

describeDb("the guidebook files of several cabang (real database)", () => {
  it("sends each file in its own section with its name, in the order sent", async () => {
    await inRollback(async (tx) => {
      stageAs(await seedUser(tx, "pengunggah"));
      const competitionId = await createManualDraft();
      const debate = await saveGuidebookWithText(tx, competitionId, DEBATE_TEXT);
      const essay = await saveGuidebookWithText(tx, competitionId, ESSAY_TEXT);
      state.create.mockResolvedValue(modelReply());

      const answer = await readManual(
        competitionId,
        guidebookFilesBody([essay.fileId, "Esai"], [debate.fileId, "Debat"]),
      );

      expect(answer.status).toBe(200);
      expect(answer.body.documentRead).toBe(true);
      expect(answer.body.unreadGuidebooks).toEqual([]);
      expect(sentGuidebookSectionsOf(0)).toEqual([
        sectionTextOf(1, "Esai", ESSAY_TEXT),
        sectionTextOf(2, "Debat", DEBATE_TEXT),
      ]);
    });
  });

  it("refuses a file of another repost in second place, reading and sending nothing", async () => {
    await inRollback(async (tx) => {
      stageAs(await seedUser(tx, "pengunggah"));
      const competitionId = await createManualDraft();
      const otherId = await createManualDraft();
      const own = await saveGuidebookWithText(tx, competitionId, DEBATE_TEXT);
      const foreign = await saveGuidebookWithText(tx, otherId, ESSAY_TEXT);
      state.create.mockResolvedValue(modelReply());
      const storageReadsBefore = state.storageReads;

      const refused = await readManual(
        competitionId,
        guidebookFilesBody([own.fileId, "Debat"], [foreign.fileId, "Esai"]),
      );

      expect(state.create).not.toHaveBeenCalled();
      expect(refused.status).toBe(400);
      expect(refused.body.error.code).toBe("repost_guidebook_file_not_found");
      expect(refused.body.error.details).toEqual({ fields: ["guidebookFiles"] });
      expect(state.storageReads).toBe(storageReadsBefore);
    });
  });

  it("names a file without text as unread and still reads the others, uncut with two texts", async () => {
    await inRollback(async (tx) => {
      stageAs(await seedUser(tx, "pengunggah"));
      const competitionId = await createManualDraft();
      const scanned = await saveGuidebookWithText(tx, competitionId, SCANNED_TEXT);
      const debate = await saveGuidebookWithText(tx, competitionId, "d".repeat(150_000));
      const essay = await saveGuidebookWithText(tx, competitionId, "e".repeat(150_000));
      state.create.mockResolvedValue(modelReply());

      const answer = await readManual(
        competitionId,
        guidebookFilesBody([debate.fileId, "Debat"], [scanned.fileId, ""], [essay.fileId, "Esai"]),
      );

      expect(answer.status).toBe(200);
      expect(answer.body.unreadGuidebooks).toEqual([{ position: 1, title: "" }]);
      expect(sentGuidebookSectionsOf(0)).toEqual([
        sectionTextOf(1, "Debat", "d".repeat(100_000)),
        sectionTextOf(2, "(no name yet)", UNREAD_TEXT),
        sectionTextOf(3, "Esai", "e".repeat(100_000)),
      ]);
    });
  });

  it("cuts each of three texts at its share of 200000 characters and keeps a shorter one", async () => {
    await inRollback(async (tx) => {
      stageAs(await seedUser(tx, "pengunggah"));
      const competitionId = await createManualDraft();
      const debate = await saveGuidebookWithText(tx, competitionId, "d".repeat(150_000));
      const essay = await saveGuidebookWithText(tx, competitionId, "e".repeat(150_000));
      const poster = await saveGuidebookWithText(tx, competitionId, DEBATE_TEXT);
      state.create.mockResolvedValue(modelReply());

      const answer = await readManual(
        competitionId,
        guidebookFilesBody(
          [debate.fileId, "Debat"],
          [essay.fileId, "Esai"],
          [poster.fileId, "Poster"],
        ),
      );

      expect(answer.status).toBe(200);
      expect(sentGuidebookSectionsOf(0)).toEqual([
        sectionTextOf(1, "Debat", "d".repeat(66_666)),
        sectionTextOf(2, "Esai", "e".repeat(66_666)),
        sectionTextOf(3, "Poster", DEBATE_TEXT),
      ]);
    });
  });

  it("guidebooks come once for the whole post and a file is named by its number", async () => {
    await inRollback(async (tx) => {
      stageAs(await seedUser(tx, "pengunggah"));
      const competitionId = await createManualDraft();
      const scanned = await saveGuidebookWithText(tx, competitionId, SCANNED_TEXT);
      const essay = await saveGuidebookWithText(tx, competitionId, ESSAY_TEXT);
      const guidebooks = [
        "Panduan Esai | file 2",
        "Panduan Debat | file 1",
        "Panduan Umum | lomba.example/umum",
      ];
      const cabang = [{ competition_title: "Lomba Esai" }, { competition_title: "Lomba Debat" }];
      const lomba = { guidebooks };
      state.create.mockResolvedValue(replyWithAnswer(answerWith({ cabang, lomba })));

      const answer = await readManual(
        competitionId,
        guidebookFilesBody([scanned.fileId, "Debat"], [essay.fileId, "Esai"]),
      );

      expect(answer.status).toBe(200);
      expect(sentGuidebookSectionsOf(0)).toEqual([
        sectionTextOf(1, "Debat", UNREAD_TEXT),
        sectionTextOf(2, "Esai", ESSAY_TEXT),
      ]);
      expect(sentRequestOf(0).output_config.format.schema).toEqual(READING_SCHEMA);
      expect(answer.body.proposal.guidebooks).toEqual([
        { name: "Panduan Esai", url: null, fileId: essay.fileId },
        { name: "Panduan Debat", url: null, fileId: scanned.fileId },
        { name: "Panduan Umum", url: "https://lomba.example/umum", fileId: null },
      ]);
      for (const category of answer.body.proposal.categories) {
        expect(category).toMatchObject({ guidebookUrl: null, guidebookFileId: null });
      }
      expect(answer.body.unreadGuidebooks).toEqual([{ position: 0, title: "Debat" }]);
    });
  });

  it("lists no file for a number given twice or one that names no file", async () => {
    await inRollback(async (tx) => {
      stageAs(await seedUser(tx, "pengunggah"));
      const competitionId = await createManualDraft();
      const debate = await saveGuidebookWithText(tx, competitionId, DEBATE_TEXT);
      const essay = await saveGuidebookWithText(tx, competitionId, ESSAY_TEXT);
      const numbers = ["1", "1", "0", "7", "-1", "1.5", "2"];
      const guidebooks = numbers.map((number, at) => `Panduan ${at} | file ${number}`);
      state.create.mockResolvedValue(replyWithAnswer(answerWith({ lomba: { guidebooks } })));

      const answer = await readManual(
        competitionId,
        guidebookFilesBody([debate.fileId, "Debat"], [essay.fileId, "Esai"]),
      );

      expect(answer.status).toBe(200);
      expect(answer.body.proposal.guidebooks).toEqual([
        { name: "Panduan 0", url: null, fileId: debate.fileId },
        { name: "Panduan 6", url: null, fileId: essay.fileId },
      ]);
    });
  });

  it("an old page that sends cabangTitle is read", async () => {
    await inRollback(async (tx) => {
      stageAs(await seedUser(tx, "pengunggah"));
      const competitionId = await createManualDraft();
      const debate = await saveGuidebookWithText(tx, competitionId, DEBATE_TEXT);
      state.create.mockResolvedValue(modelReply());
      const body = { guidebookFiles: [{ fileId: debate.fileId, cabangTitle: "Debat" }] };

      const answer = await readManual(competitionId, body);

      expect(answer.status).toBe(200);
      expect(sentGuidebookSectionsOf(0)).toEqual([sectionTextOf(1, "Debat", DEBATE_TEXT)]);
    });
  });

  it("reads the other files when one is not in storage, and names the missing one", async () => {
    await inRollback(async (tx) => {
      stageAs(await seedUser(tx, "pengunggah"));
      const competitionId = await createManualDraft();
      const debate = await saveGuidebookWithText(tx, competitionId, DEBATE_TEXT);
      const essay = await saveGuidebookWithText(tx, competitionId, ESSAY_TEXT);
      state.storedObjects.delete(debate.r2Key);
      state.create.mockResolvedValue(modelReply());

      const answer = await readManual(
        competitionId,
        guidebookFilesBody([debate.fileId, "Debat"], [essay.fileId, "Esai"]),
      );

      expect(answer.status).toBe(200);
      expect(answer.body.unreadGuidebooks).toEqual([{ position: 0, title: "Debat" }]);
      expect(sentGuidebookSectionsOf(0)).toEqual([
        sectionTextOf(1, "Debat", UNREAD_TEXT),
        sectionTextOf(2, "Esai", ESSAY_TEXT),
      ]);
    });
  });

  it("refuses a reading whose only source is a guidebook that could not be read", async () => {
    await inRollback(async (tx) => {
      stageAs(await seedUser(tx, "pengunggah"));
      const competitionId = await createManualDraft();
      const scanned = await saveGuidebookWithText(tx, competitionId, SCANNED_TEXT);
      state.create.mockResolvedValue(modelReply());

      const answer = await readManual(competitionId, guidebookFilesBody([scanned.fileId, "Debat"]));

      expect(answer.body.error.code).toBe("repost_reading_nothing_to_read");
      expect(state.create).not.toHaveBeenCalled();
    });
  });

  it("never cuts a text between the two halves of one character", async () => {
    await inRollback(async (tx) => {
      stageAs(await seedUser(tx, "pengunggah"));
      const competitionId = await createManualDraft();
      const debateText = `${"d".repeat(99_999)}\u{1F3C6}${"d".repeat(100)}`;
      const debate = await saveGuidebookWithText(tx, competitionId, debateText);
      const essay = await saveGuidebookWithText(tx, competitionId, ESSAY_TEXT);
      state.create.mockResolvedValue(modelReply());

      await readManual(
        competitionId,
        guidebookFilesBody([debate.fileId, "Debat"], [essay.fileId, "Esai"]),
      );

      expect(sentGuidebookSectionsOf(0)[0]).toBe(sectionTextOf(1, "Debat", "d".repeat(99_999)));
    });
  });

  it("leaves a file unread when its turn comes after 40 seconds", async () => {
    await inRollback(async (tx) => {
      stageAs(await seedUser(tx, "pengunggah"));
      const competitionId = await createManualDraft();
      const debate = await saveGuidebookWithText(tx, competitionId, DEBATE_TEXT);
      const essay = await saveGuidebookWithText(tx, competitionId, ESSAY_TEXT);
      state.create.mockResolvedValue(modelReply());
      const realNow = Date.now.bind(Date);
      const clock = vi.spyOn(Date, "now").mockImplementation(() => realNow() + state.clockAheadMs);
      state.clockJumpOnBytesReadMs = 40_000;
      // Attaching the files read their first bytes, so only the reads of the reading are looked at.
      state.bytesReadKeys.length = 0;

      try {
        const answer = await readManual(
          competitionId,
          guidebookFilesBody([debate.fileId, "Debat"], [essay.fileId, "Esai"]),
        );

        expect(answer.body.unreadGuidebooks).toEqual([{ position: 1, title: "Esai" }]);
        expect(state.bytesReadKeys).toEqual([debate.r2Key]);
        expect(sentGuidebookSectionsOf(0)).toEqual([
          sectionTextOf(1, "Debat", DEBATE_TEXT),
          sectionTextOf(2, "Esai", UNREAD_TEXT),
        ]);
      } finally {
        clock.mockRestore();
      }
    });
  });

  it("audits each guidebook sent in a staff reading", async () => {
    await inRollback(async (tx) => {
      stageAs(await seedUser(tx, "ops_baca", "platform_ops"), "platform_ops");
      const competitionId = await createStaffDraft();
      const first = await saveGuidebookFile(staffGuidebookRoutes, competitionId);
      const second = await saveGuidebookFile(staffGuidebookRoutes, competitionId);
      state.create.mockResolvedValue(modelReply());

      const answer = await readStaff(
        competitionId,
        guidebookFilesBody([first, "Debat"], [second, "Esai"]),
      );

      expect(answer.status).toBe(200);
      const audit = await operatorAuditRowsOf(tx, competitionId);
      const readings = audit.filter(
        (entry) => entry.eventType === REPOST_AUDIT_EVENTS.readByReader,
      );
      expect(readings[0]?.metadata).toMatchObject({ documentsSent: 2 });
    });
  });
});

describeDb("the saved guidebook file of a reading (real database)", () => {
  it("reads a saved guidebook file, sends its text and keeps it", async () => {
    await inRollback(async (tx) => {
      stageAs(await seedUser(tx, "pengunggah"));
      const competitionId = await createManualDraft();
      const guidebookFileId = await saveGuidebookFile(manualGuidebookRoutes, competitionId);
      state.create.mockResolvedValue(modelReply());

      const answer = await readManual(competitionId, guidebookFilesBody([guidebookFileId, ""]));

      expect(answer.status).toBe(200);
      expect(answer.body.documentRead).toBe(true);
      expect(JSON.stringify(sentRequestOf(0).messages)).toContain("Biaya pendaftaran gratis");
      expect(state.deleteAttempts).toEqual([]);
      expect(await guidebookRowsOf(tx, guidebookFileId)).toHaveLength(1);
    });
  });

  it("keeps the saved guidebook file when the reading fails", async () => {
    await inRollback(async (tx) => {
      stageAs(await seedUser(tx, "pengunggah"));
      const competitionId = await createManualDraft();
      const guidebookFileId = await saveGuidebookFile(manualGuidebookRoutes, competitionId);
      state.create.mockResolvedValue(modelReply("refusal"));

      const answer = await readManual(competitionId, guidebookFilesBody([guidebookFileId, ""]));

      expect(answer.body.error.code).toBe("repost_reading_refused");
      expect(state.deleteAttempts).toEqual([]);
      expect(await guidebookRowsOf(tx, guidebookFileId)).toHaveLength(1);
    });
  });

  it("refuses the guidebook file of another repost before anything is read", async () => {
    await inRollback(async (tx) => {
      stageAs(await seedUser(tx, "pengunggah"));
      const competitionId = await createManualDraft();
      const otherId = await createManualDraft();
      const guidebookFileId = await saveGuidebookFile(manualGuidebookRoutes, otherId);
      state.create.mockResolvedValue(modelReply());
      const storageReadsBefore = state.storageReads;

      const refused = await readManual(competitionId, guidebookFilesBody([guidebookFileId, ""]));

      expect(refused.status).toBe(400);
      expect(refused.body.error.code).toBe("repost_guidebook_file_not_found");
      expect(refused.body.error.details).toEqual({ fields: ["guidebookFiles"] });
      expect(refused.body.error.message).toBe(
        "Berkas dokumen lomba tidak ditemukan pada repost ini.",
      );
      expect(state.create).not.toHaveBeenCalled();
      expect(state.storageReads).toBe(storageReadsBefore);
    });
  });

  it("staff read a saved guidebook file of a staff repost", async () => {
    await inRollback(async (tx) => {
      stageAs(await seedUser(tx, "ops_baca", "platform_ops"), "platform_ops");
      const competitionId = await createStaffDraft();
      const guidebookFileId = await saveGuidebookFile(staffGuidebookRoutes, competitionId);
      state.create.mockResolvedValue(modelReply());

      const answer = await readStaff(competitionId, guidebookFilesBody([guidebookFileId, ""]));

      expect(answer.status).toBe(200);
      expect(answer.body.documentRead).toBe(true);
      expect(state.deleteAttempts).toEqual([]);
      const audit = await operatorAuditRowsOf(tx, competitionId);
      const readings = audit.filter(
        (entry) => entry.eventType === REPOST_AUDIT_EVENTS.readByReader,
      );
      expect(readings).toHaveLength(1);
      expect(readings[0]?.metadata).toMatchObject({ documentsSent: 1 });
    });
  });
});

const HOUR_MS = 60 * 60 * 1000;

const seedAuditRows = async (
  tx: Database,
  actor: SeededUser,
  rows: { count: number; hoursAgo: number; eventType?: string },
): Promise<void> => {
  const createdAt = new Date(Date.now() - rows.hoursAgo * HOUR_MS);
  const row = {
    actorUserId: actor.id,
    targetUserId: actor.id,
    eventType: rows.eventType ?? REPOST_AUDIT_EVENTS.readByReader,
    createdAt,
  };
  await tx
    .insert(schema.platformOpsAuditLogs)
    .values(Array.from({ length: rows.count }, () => row));
};

const stageStaffReader = async (tx: Database): Promise<SeededUser> => {
  const reader = await seedUser(tx, "ops_banyak", "platform_ops");
  stageAs(reader, "platform_ops");
  state.create.mockResolvedValue(modelReply());
  return reader;
};

describeDb("the alert on many staff readings (real database)", () => {
  // The reading under test writes its own audit row, which is counted with the earlier ones.
  it.each([
    [98, 0],
    [99, 1],
    [100, 1],
  ])("after %i earlier readings sends %i messages", async (earlierReadings, messages) => {
    await inRollback(async (tx) => {
      const reader = await stageStaffReader(tx);
      const competitionId = await createStaffDraft();
      await seedAuditRows(tx, reader, { count: earlierReadings, hoursAgo: 23 });

      const answer = await readStaff(competitionId);

      expect(answer.status).toBe(200);
      expect(state.sentrySends).toHaveLength(messages);
    });
  });

  it("sends a constant text, the account and day as fingerprint and the account as tag", async () => {
    await inRollback(async (tx) => {
      const reader = await stageStaffReader(tx);
      const competitionId = await createStaffDraft();
      await seedAuditRows(tx, reader, { count: 99, hoursAgo: 1 });
      const captureMessage = vi.fn();

      await readStaff(competitionId);
      state.sentrySends[0]?.capture({ captureMessage });

      expect(captureMessage).toHaveBeenCalledWith(STAFF_READING_ALERT_MESSAGE, {
        level: "warning",
        fingerprint: [
          STAFF_READING_ALERT_MESSAGE,
          reader.id,
          expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
        ],
        tags: { userId: reader.id },
      });
    });
  });

  it("counts neither older readings, another account's readings nor other events", async () => {
    await inRollback(async (tx) => {
      const otherReader = await seedUser(tx, "ops_lain", "platform_ops");
      const reader = await stageStaffReader(tx);
      const competitionId = await createStaffDraft();
      await seedAuditRows(tx, reader, { count: 100, hoursAgo: 25 });
      await seedAuditRows(tx, otherReader, { count: 100, hoursAgo: 1 });
      await seedAuditRows(tx, reader, {
        count: 100,
        hoursAgo: 1,
        eventType: REPOST_AUDIT_EVENTS.updated,
      });

      const answer = await readStaff(competitionId);

      expect(answer.status).toBe(200);
      expect(state.sentrySends).toHaveLength(0);
    });
  });
});
