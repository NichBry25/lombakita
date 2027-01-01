// @vitest-environment node

// The two hosted reading routes through the real handlers, against real rows. The session and the
// connection are staged per request, the role gate and the session match are the real ones, and
// every test runs in a transaction that is rolled back. The outside service is replaced where the
// SDK is imported, so no request leaves the test. Storage and the Redis counters are replaced at
// their own modules. Accounts, workspaces, competitions, a freeze and an open host check are
// planted directly, and every poster and document grant goes through the routes.

import { randomUUID } from "node:crypto";
import { strToU8, zipSync } from "fflate";
import { TransactionRollbackError, eq } from "drizzle-orm";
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
  // The role the session token claims. The role gate returns the live database role instead.
  tokenRole: "candidate" as string,
  expectedUserIdOverride: undefined as string | null | undefined,
  storedObjects: new Map<string, { sizeBytes: number; contentType: string | null }>(),
  objectBytes: new Map<string, Uint8Array>(),
  deleteAttempts: [] as string[],
  presignedKeys: [] as string[],
  windowCounts: new Map<string, number>(),
  create: vi.fn(),
  fetchPage: vi.fn(),
}));

vi.mock("@/server/net/public-web-page-fetch", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/net/public-web-page-fetch")>();
  return { ...actual, fetchPublicWebPageText: (address: string) => state.fetchPage(address) };
});

vi.mock("@/config/env.server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/config/env.server")>();
  return { ...actual, serverEnv: { ...actual.serverEnv } };
});

// The SDK's own classes stay real. Only the messages resource is replaced.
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

vi.mock("@/server/storage/r2.client", () => ({
  isR2Available: () => true,
  generatePresignedPutUrl: async (fileKey: string) => {
    state.presignedKeys.push(fileKey);
    return `https://r2.test/${fileKey}?signed=1`;
  },
  generatePresignedGetUrl: async (fileKey: string) => `https://r2.test/get/${fileKey}?signed=1`,
  headObject: async (fileKey: string) => state.storedObjects.get(fileKey) ?? null,
  readObjectHead: async (fileKey: string) => state.objectBytes.get(fileKey) ?? new Uint8Array(0),
  deleteObject: async (fileKey: string) => {
    state.deleteAttempts.push(fileKey);
  },
}));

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

// The real session callback reads the account's role from the database on every request, so the
// role gate returns that live role. The token's own claim is reachable only through
// getCurrentSession.
vi.mock("@/server/auth/session", async (importOriginal) => {
  const liveRoleOf = async (userId: string): Promise<AppRole> => {
    const { users } = await import("@/server/db/schema");
    const [row] = await (state.transaction as Database)
      .select({ role: users.role })
      .from(users)
      .where(eq(users.id, userId));
    if (!row) throw new Error("the staged account has no row");
    return row.role as AppRole;
  };
  const sessionOf = (userId: string, role: string) =>
    ({
      user: { id: userId, role, verifiedRoles: [], mfaStatus: "satisfied" },
    }) as unknown as AuthenticatedSession;
  return {
    ...(await importOriginal<typeof import("@/server/auth/session")>()),
    requireSessionRole: async (allowedRoles: readonly AppRole[]) => {
      if (!state.actorUserId) throw new Error("a route ran with no session staged");
      const liveRole = await liveRoleOf(state.actorUserId);
      return assertSessionRole(sessionOf(state.actorUserId, liveRole), allowedRoles);
    },
    getCurrentSession: async () => {
      if (!state.actorUserId) throw new Error("a route ran with no session staged");
      return sessionOf(state.actorUserId, state.tokenRole);
    },
  };
});

// The real reader, watched so that a test can see which account asked for the read.
vi.mock("@/server/user-profile/pdf-text-reader", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/user-profile/pdf-text-reader")>();
  return { ...actual, readPdfText: vi.fn(actual.readPdfText) };
});

import { readPdfText } from "@/server/user-profile/pdf-text-reader";
import Anthropic from "@anthropic-ai/sdk";
import { serverEnv } from "@/config/env.server";
import { logger } from "@/lib/logger";
import { POST as hostedReadingRoute } from "@/app/api/v1/competitions/[competitionId]/reading/route";
import { POST as hostedDocumentGrantRoute } from "@/app/api/v1/competitions/[competitionId]/reading-document-upload-url/route";
import { POST as imageUploadRoute } from "@/app/api/v1/competitions/[competitionId]/image-upload-url/route";
import { POST as attachImageRoute } from "@/app/api/v1/competitions/[competitionId]/images/route";
import {
  HOSTED_READING_INSTRUCTION,
  HOSTED_READING_SCHEMA,
} from "@/server/competitions/hosted-reading-request";
import { REPOST_READING_ACCOUNT_HOUR_LIMIT } from "@/server/auth/rate-limit-constants";

const FAKE_KEY = `sk-ant-${"y".repeat(30)}`;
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

const setKey = (key: string | undefined) => {
  (serverEnv as { anthropicApiKey: string | undefined }).anthropicApiKey = key;
};

beforeEach(() => {
  vi.clearAllMocks();
  state.transaction = null;
  state.actorUserId = null;
  state.tokenRole = "candidate";
  state.expectedUserIdOverride = undefined;
  state.storedObjects.clear();
  state.objectBytes.clear();
  state.deleteAttempts.length = 0;
  state.presignedKeys.length = 0;
  state.windowCounts.clear();
  state.create.mockReset();
  state.fetchPage.mockReset();
  for (const spy of Object.values(loggerSpies)) spy.mockImplementation(() => undefined);
  setKey(FAKE_KEY);
});

const freshPart = (): string => randomUUID().slice(0, 8);

// ── Planted rows ─────────────────────────────────────────────────────────────────────────────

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
      email: `${label}_${suffix}@example.test`,
      username: `${label}_${suffix}`,
      role,
      emailVerified: now,
      candidateVerifiedAt: now,
    })
    .returning({ id: schema.users.id });
  if (!row) throw new Error("No user row");
  return { id: row.id };
};

type HostWorkspace = { institutionId: string; owner: SeededUser };

const seedHostWorkspace = async (tx: Database): Promise<HostWorkspace> => {
  const owner = await seedUser(tx, "pemilik");
  const [institution] = await tx
    .insert(schema.institutions)
    .values({
      displayName: `Ruang Uji ${freshPart()}`,
      slug: `ruang-${freshPart()}`,
      institutionType: "company",
    })
    .returning({ id: schema.institutions.id });
  if (!institution) throw new Error("No workspace row");
  await tx.insert(schema.institutionMemberships).values({
    institutionId: institution.id,
    userId: owner.id,
    membershipRole: "institution_owner",
  });
  return { institutionId: institution.id, owner };
};

type PlantedCompetition = {
  institutionId: string;
  channel?: "hosted" | "manual_repost";
  isFrozen?: boolean;
};

const plantCompetition = async (tx: Database, plant: PlantedCompetition): Promise<string> => {
  const suffix = freshPart();
  const [row] = await tx
    .insert(schema.competitions)
    .values({
      institutionId: plant.institutionId,
      slug: `lomba-${suffix}`,
      title: `Lomba Uji ${suffix}`,
      status: "draft",
      ...(plant.channel ? { channel: plant.channel } : {}),
      ...(plant.isFrozen ? { frozenAt: new Date(), frozenReason: "Diperiksa staf." } : {}),
    })
    .returning({ id: schema.competitions.id });
  if (!row) throw new Error("No competition row");
  return row.id;
};

const plantPendingHostCheck = async (
  tx: Database,
  userId: string,
  competitionId: string,
): Promise<void> => {
  await tx.insert(schema.recruiterVerificationSubmissions).values({
    userId,
    fullName: "Rina Pratama",
    mobileNumber: "0812345678",
    status: "pending_review",
    competitionId,
  });
};

// Planted directly: a stored poster on a repost, so that a reading the guard did not stop would have
// material to send to the model. The hosted routes never attach a poster to a repost.
const plantPosterRow = async (tx: Database, competitionId: string): Promise<void> => {
  const r2Key = `repost-posters/${competitionId}/${randomUUID()}.png`;
  await tx.insert(schema.competitionImages).values({ competitionId, r2Key, position: 0 });
  state.storedObjects.set(r2Key, { sizeBytes: PNG_BYTES.length, contentType: "image/png" });
  state.objectBytes.set(r2Key, PNG_BYTES);
};

const countOf = async (tx: Database, competitionId: string) => {
  const [competition] = await tx
    .select({ title: schema.competitions.title, city: schema.competitions.locationCity })
    .from(schema.competitions)
    .where(eq(schema.competitions.id, competitionId));
  const categories = await tx
    .select({ id: schema.competitionCategories.id })
    .from(schema.competitionCategories)
    .where(eq(schema.competitionCategories.competitionId, competitionId));
  const contacts = await tx
    .select({ id: schema.competitionContacts.id })
    .from(schema.competitionContacts)
    .where(eq(schema.competitionContacts.competitionId, competitionId));
  return {
    title: competition?.title,
    city: competition?.city,
    categories: categories.length,
    contacts: contacts.length,
  };
};

// ── Calls through the real handlers ──────────────────────────────────────────────────────────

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
  return new Request("http://localhost/api/v1/competitions", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(expectedUserId === null ? {} : { "x-expected-user-id": expectedUserId }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
};

const paramsOf = (competitionId: string) => ({ params: Promise.resolve({ competitionId }) });

const stageAs = (user: SeededUser): void => {
  state.actorUserId = user.id;
};

const readHosted = async (competitionId: string, body: unknown = {}) =>
  reply(await hostedReadingRoute(jsonRequest(body), paramsOf(competitionId)));

// Grants, stores and attaches one poster through the hosted routes, the way the editor does.
const attachPoster = async (competitionId: string): Promise<void> => {
  const grant = await reply(
    await imageUploadRoute(
      jsonRequest({ mimeType: "image/png", sizeBytes: PNG_BYTES.length }),
      paramsOf(competitionId),
    ),
  );
  expect(grant.status).toBe(201);
  const fileKey = grant.body.fileKey as string;
  state.storedObjects.set(fileKey, { sizeBytes: PNG_BYTES.length, contentType: "image/png" });
  state.objectBytes.set(fileKey, PNG_BYTES);
  const attached = await reply(
    await attachImageRoute(jsonRequest({ fileKey }), paramsOf(competitionId)),
  );
  expect(attached.status).toBe(201);
};

const docxWithText = (text: string): Uint8Array =>
  zipSync({
    "word/document.xml": strToU8(
      `<w:document><w:body><w:p><w:r><w:t>${text}</w:t></w:r></w:p></w:body></w:document>`,
    ),
  });

const grantAndStorePdfDocument = async (competitionId: string): Promise<string> => {
  const grant = await reply(
    await hostedDocumentGrantRoute(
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

// Grants, stores and returns the key of one document, the way the editor does.
const grantAndStoreDocument = async (competitionId: string): Promise<string> => {
  const grant = await reply(
    await hostedDocumentGrantRoute(
      jsonRequest({
        mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        sizeBytes: 3000,
      }),
      paramsOf(competitionId),
    ),
  );
  expect(grant.status).toBe(201);
  const fileKey = grant.body.fileKey as string;
  const bytes = docxWithText("Buku panduan lomba sains tingkat nasional untuk seluruh peserta");
  state.storedObjects.set(fileKey, { sizeBytes: bytes.length, contentType: null });
  state.objectBytes.set(fileKey, bytes);
  return fileKey;
};

const NO_DATE = { day: 0, month: 0, year: 0 };

const modelAnswer = () => ({
  competition_name: "Olimpiade Sains Contoh",
  organizer_name: "Himpunan Uji",
  source_account: "",
  organizer_website: "",
  cabang: [
    {
      competition_title: "Cabang Olimpiade",
      registration_link: "",
      guidebook_link: "",
      contacts: [{ name: "Panitia Uji", phone: "0812-3456-7890", role: "Ketua" }],
      location_type: "offline",
      city: "Bandung",
      registration_open: NO_DATE,
      registration_close: { day: 20, month: 12, year: 2026 },
      registration_close_time: "",
      event_start: NO_DATE,
      event_end: NO_DATE,
      submission_deadline: { day: 28, month: 12, year: 2026 },
      result_date: { day: 15, month: 1, year: 2027 },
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
    {
      competition_title: "Cabang Esai",
      registration_link: "",
      guidebook_link: "",
      contacts: [],
      location_type: "",
      city: "",
      registration_open: NO_DATE,
      registration_close: NO_DATE,
      registration_close_time: "",
      event_start: NO_DATE,
      event_end: NO_DATE,
      submission_deadline: { day: 5, month: 1, year: 2027 },
      result_date: NO_DATE,
      audience: [],
      mode: "",
      team_min: null,
      team_max: null,
      fee_state: "not_stated",
      fee_waves: [],
      fee_basis: "",
      prize_total_idr: null,
      prize_first_idr: null,
      topics: ["essay"],
      description: "",
    },
  ],
});

const modelReply = () => ({
  stop_reason: "end_turn",
  content: [{ type: "text", text: JSON.stringify(modelAnswer()) }],
  usage: { input_tokens: 1200, output_tokens: 300 },
});

// Any answer in the reply the SDK double hands back, as modelReply does for the stock answer.
const replyWithAnswer = (answer: unknown) => ({
  stop_reason: "end_turn",
  content: [{ type: "text", text: JSON.stringify(answer) }],
  usage: { input_tokens: 1200, output_tokens: 300 },
});

// One of the two stock cabang with fields overridden.
const stockCabang = (index: 0 | 1, overrides: Record<string, unknown> = {}) => ({
  ...modelAnswer().cabang[index],
  ...overrides,
});

type AnswerOverrides = {
  lomba?: Record<string, unknown>;
  // Without this list the answer holds the two stock cabang.
  cabang?: Array<Record<string, unknown>>;
  readingChecks?: string[];
};

const answerWith = ({ lomba = {}, cabang, readingChecks = [] }: AnswerOverrides = {}) => {
  const stock = modelAnswer();
  return {
    ...stock,
    ...lomba,
    cabang: cabang ?? stock.cabang,
    reading_checks: readingChecks,
  };
};

type SentRequest = {
  output_config: { format: { schema: { properties: Record<string, unknown> } } };
  messages: { content: { type: string; text?: string }[] }[];
};

const sentRequestOf = (callIndex: number): SentRequest => state.create.mock.calls[callIndex]?.[0];

// The poster is always sent. The document is stored and granted when asked for.
const draftToRead = async (tx: Database, sources: { document?: boolean } = {}) => {
  const { institutionId, owner } = await seedHostWorkspace(tx);
  const competitionId = await plantCompetition(tx, { institutionId });
  stageAs(owner);
  await attachPoster(competitionId);
  const body = sources.document ? { documentKey: await grantAndStoreDocument(competitionId) } : {};
  return { competitionId, body };
};

const hourKeyOf = (user: SeededUser): string =>
  `${REPOST_READING_ACCOUNT_HOUR_LIMIT.keyPrefix}${user.id}`;

const describeDb = describe.skipIf(skipWithoutDatabase);

describeDb("the hosted reading routes (real database)", () => {
  it("hands the PDF reader the account that asked for the reading", async () => {
    await inRollback(async (tx) => {
      const { competitionId } = await draftToRead(tx);
      const documentKey = await grantAndStorePdfDocument(competitionId);
      state.create.mockResolvedValue(modelReply());

      await readHosted(competitionId, { documentKey });

      expect(readPdfText).toHaveBeenCalledWith(expect.any(Uint8Array), state.actorUserId);
    });
  });

  it("a member reads a hosted draft and gets a proposal", async () => {
    await inRollback(async (tx) => {
      const { institutionId, owner } = await seedHostWorkspace(tx);
      const competitionId = await plantCompetition(tx, { institutionId });
      stageAs(owner);
      await attachPoster(competitionId);
      state.create.mockResolvedValue(modelReply());
      const before = await countOf(tx, competitionId);

      const answer = await readHosted(competitionId);

      expect(answer.status).toBe(200);
      expect(answer.body.proposal.competition.title).toBe("Olimpiade Sains Contoh");
      expect(answer.body.proposal.competition.locationCity).toBe("Bandung");
      expect(answer.body.proposal.contacts).toEqual([
        { name: "Panitia Uji", phone: "6281234567890", roleLabel: "Ketua" },
      ]);
      expect(answer.body.proposal.cabang).toHaveLength(2);
      expect(answer.body.proposal.cabang[0].submissionDeadline).toEqual({
        date: "2026-12-28",
        time: null,
      });
      expect(answer.body.proposal.cabang[1].submissionDeadline).toEqual({
        date: "2027-01-05",
        time: null,
      });
      expect(answer.body.imagesSent).toBe(1);
      expect(await countOf(tx, competitionId)).toEqual(before);
    });
  });

  it("proposes a space for a NUL and for half of a character of two units", async () => {
    await inRollback(async (tx) => {
      const { institutionId, owner } = await seedHostWorkspace(tx);
      const competitionId = await plantCompetition(tx, { institutionId });
      stageAs(owner);
      await attachPoster(competitionId);
      const answered = { ...modelAnswer(), competition_name: "Olimpiade\u0000Sains\uD83DContoh" };
      state.create.mockResolvedValue(replyWithAnswer(answered));

      const answer = await readHosted(competitionId);

      expect(answer.body.proposal.competition.title).toBe("Olimpiade Sains Contoh");
    });
  });

  it("an account outside the institution cannot read", async () => {
    await inRollback(async (tx) => {
      const { institutionId, owner } = await seedHostWorkspace(tx);
      const competitionId = await plantCompetition(tx, { institutionId });
      stageAs(owner);
      await attachPoster(competitionId);
      const outsider = await seedUser(tx, "orang_luar");
      stageAs(outsider);
      state.create.mockResolvedValue(modelReply());

      const refused = await readHosted(competitionId);

      expect(refused.status).toBe(403);
      expect(refused.body.error.code).toBe("forbidden");
      expect(refused.body.proposal).toBeUndefined();
      expect(state.create).toHaveBeenCalledTimes(0);
      expect(state.windowCounts.get(hourKeyOf(outsider))).toBeUndefined();
    });
  });

  it("a frozen competition and a pending host check refuse a reading", async () => {
    await inRollback(async (tx) => {
      const { institutionId, owner } = await seedHostWorkspace(tx);
      const frozenId = await plantCompetition(tx, { institutionId, isFrozen: true });
      const pendingId = await plantCompetition(tx, { institutionId });
      await plantPendingHostCheck(tx, owner.id, pendingId);
      stageAs(owner);
      state.create.mockResolvedValue(modelReply());

      const frozen = await readHosted(frozenId);
      const pending = await readHosted(pendingId);

      expect(frozen.body.error.code).toBe("competition_frozen");
      expect(pending.body.error.code).toBe("competition_host_check_pending");
      expect(state.create).toHaveBeenCalledTimes(0);
    });
  });

  it("the hosted reading route refuses a repost", async () => {
    await inRollback(async (tx) => {
      const { institutionId, owner } = await seedHostWorkspace(tx);
      const repostId = await plantCompetition(tx, { institutionId, channel: "manual_repost" });
      await plantPosterRow(tx, repostId);
      stageAs(owner);
      state.create.mockResolvedValue(modelReply());

      const refused = await readHosted(repostId);

      expect(refused.status).toBe(409);
      expect(refused.body.error.code).toBe("competition_not_hosted");
      expect(state.create).toHaveBeenCalledTimes(0);
    });
  });

  it("a host's eleventh reading in an hour is refused", async () => {
    await inRollback(async (tx) => {
      const { institutionId, owner } = await seedHostWorkspace(tx);
      const competitionId = await plantCompetition(tx, { institutionId });
      stageAs(owner);
      await attachPoster(competitionId);
      state.create.mockResolvedValue(modelReply());

      for (let reading = 1; reading <= 10; reading += 1) {
        expect((await readHosted(competitionId)).status).toBe(200);
      }
      const refused = await readHosted(competitionId);

      expect(refused.status).toBe(429);
      expect(refused.body.error.code).toBe("repost_reading_rate_limited");
      expect(state.create).toHaveBeenCalledTimes(10);
    });
  });

  it("a host whose token says platform_ops is still counted", async () => {
    await inRollback(async (tx) => {
      const { institutionId, owner } = await seedHostWorkspace(tx);
      const competitionId = await plantCompetition(tx, { institutionId });
      stageAs(owner);
      await attachPoster(competitionId);
      state.tokenRole = "platform_ops";
      state.create.mockResolvedValue(modelReply());

      for (let reading = 1; reading <= 10; reading += 1) {
        expect((await readHosted(competitionId)).status).toBe(200);
      }
      const refused = await readHosted(competitionId);

      expect(refused.status).toBe(429);
      expect(refused.body.error.code).toBe("repost_reading_rate_limited");
      expect(state.create).toHaveBeenCalledTimes(10);
    });
  });

  it("a reading request for another account is refused", async () => {
    await inRollback(async (tx) => {
      const { institutionId, owner } = await seedHostWorkspace(tx);
      const competitionId = await plantCompetition(tx, { institutionId });
      stageAs(owner);
      await attachPoster(competitionId);
      state.expectedUserIdOverride = (await seedUser(tx, "akun_lain")).id;
      state.create.mockResolvedValue(modelReply());

      const refused = await readHosted(competitionId);

      expect(refused.status).toBe(409);
      expect(refused.body.error.code).toBe("session_user_mismatch");
      expect(state.create).toHaveBeenCalledTimes(0);
    });
  });

  it("a reading document grant request for another account is refused and issues no grant", async () => {
    await inRollback(async (tx) => {
      const { institutionId, owner } = await seedHostWorkspace(tx);
      const competitionId = await plantCompetition(tx, { institutionId });
      stageAs(owner);
      state.expectedUserIdOverride = (await seedUser(tx, "akun_lain")).id;

      const refused = await reply(
        await hostedDocumentGrantRoute(
          jsonRequest({
            mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            sizeBytes: 3000,
          }),
          paramsOf(competitionId),
        ),
      );

      expect(refused.status).toBe(409);
      expect(refused.body.error.code).toBe("session_user_mismatch");
      expect(state.presignedKeys).toEqual([]);
    });
  });

  it("the reading document is deleted after a failed reading", async () => {
    await inRollback(async (tx) => {
      const { institutionId, owner } = await seedHostWorkspace(tx);
      const competitionId = await plantCompetition(tx, { institutionId });
      stageAs(owner);
      await attachPoster(competitionId);
      const documentKey = await grantAndStoreDocument(competitionId);
      state.create.mockRejectedValue(new Anthropic.APIConnectionTimeoutError());

      const failed = await readHosted(competitionId, { documentKey });

      expect(failed.status).toBe(504);
      expect(state.deleteAttempts).toEqual([documentKey]);
    });
  });
});

const statedFee = (amount: number) => ({
  fee_state: "stated",
  fee_waves: [{ amount_idr: amount, until: NO_DATE }],
});

const FEE_LINE = "differ | fee | Cabang Olimpiade | poster: 50000 ; document: 45000";
const OPEN_LINE = "differ | registration_open | | poster: 2026-12-01 ; document: 2026-11-28";
const CLOSE_LINE =
  "differ | registration_close | Cabang Olimpiade | poster: 2026-12-20 ; document: 2026-12-13";
const RESULT_BEFORE_CLOSE_CHECK = {
  field: "result_date",
  cabangIndex: 0,
  cabangLabel: "Cabang Olimpiade",
  reason: "date_before_close",
  candidates: [{ source: null, value: "2026-01-05" }],
  suggestion: "2027-01-05",
};
const RESULT_BEFORE_CLOSE_CABANG = stockCabang(0, {
  registration_close: { day: 20, month: 12, year: 2026 },
  submission_deadline: NO_DATE,
  result_date: { day: 5, month: 1, year: 2026 },
});
const EARLY_EVENT_START_CABANG = stockCabang(0, {
  registration_open: { day: 1, month: 12, year: 2026 },
  event_start: { day: 1, month: 12, year: 2026 },
  guidebook_link: "bit.ly/panduan-contoh",
});

describeDb("the checks of a hosted reading (real database)", () => {
  it("returns no check when the hosted reading found nothing", async () => {
    await inRollback(async (tx) => {
      const { competitionId, body } = await draftToRead(tx);
      const lomba = { competition_name: "" };
      state.create.mockResolvedValue(replyWithAnswer(answerWith({ lomba, cabang: [] })));

      const answer = await readHosted(competitionId, body);

      expect(answer.status).toBe(200);
      expect(answer.body.proposal).toEqual({ competition: {}, contacts: [], cabang: [] });
      expect(answer.body.checks).toEqual([]);
      expect(answer.body.imageCutOff).toBe(false);
    });
  });

  it("the hosted reading sends the reading schema with reading_checks and the reading instruction", async () => {
    await inRollback(async (tx) => {
      const { competitionId, body } = await draftToRead(tx);
      state.create.mockResolvedValue(replyWithAnswer(answerWith()));

      const answer = await readHosted(competitionId, body);

      expect(answer.status).toBe(200);
      const sent = sentRequestOf(0);
      expect(sent.output_config.format.schema).toEqual(HOSTED_READING_SCHEMA);
      expect(sent.output_config.format.schema.properties).toHaveProperty("reading_checks");
      const textBlock = sent.messages[0]?.content.find((block) => block.type === "text");
      expect(textBlock?.text?.endsWith(HOSTED_READING_INSTRUCTION)).toBe(true);
    });
  });

  it("leaves out a cabang fee two sent sources state differently and returns the check", async () => {
    await inRollback(async (tx) => {
      const { competitionId, body } = await draftToRead(tx, { document: true });
      const cabang = [stockCabang(0, statedFee(50000)), stockCabang(1)];
      state.create.mockResolvedValue(
        replyWithAnswer(answerWith({ cabang, readingChecks: [FEE_LINE] })),
      );

      const answer = await readHosted(competitionId, body);

      expect(answer.status).toBe(200);
      const first = answer.body.proposal.cabang[0];
      expect(first.feeState).toBeNull();
      expect(first.feeWaves).toEqual([]);
      expect(answer.body.checks).toEqual([
        {
          field: "fee",
          cabangIndex: 0,
          cabangLabel: "Cabang Olimpiade",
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

  it("gives a hosted cabang no fee state for a price row of 0, and does not call it free", async () => {
    await inRollback(async (tx) => {
      const { competitionId, body } = await draftToRead(tx);
      const cabang = [stockCabang(0, statedFee(0))];
      state.create.mockResolvedValue(replyWithAnswer(answerWith({ cabang })));

      const answer = await readHosted(competitionId, body);

      expect(answer.status).toBe(200);
      const first = answer.body.proposal.cabang[0];
      expect(first.feeState).toBeNull();
      expect(first.feeWaves).toEqual([]);
    });
  });

  it("drops a caption value, because a hosted reading sends no caption", async () => {
    await inRollback(async (tx) => {
      const { competitionId, body } = await draftToRead(tx);
      const cabang = [stockCabang(0, statedFee(50000)), stockCabang(1)];
      const readingChecks = ["differ | fee | Cabang Olimpiade | caption: 50000 ; poster: 45000"];
      state.create.mockResolvedValue(replyWithAnswer(answerWith({ cabang, readingChecks })));

      const answer = await readHosted(competitionId, body);

      expect(answer.status).toBe(200);
      expect(answer.body.checks).toEqual([]);
      const first = answer.body.proposal.cabang[0];
      expect(first.feeState).toBe("stated");
      expect(first.feeWaves).toEqual([{ amount: 50000, endsOn: null }]);
    });
  });

  it("marks a cabang result date before its own close and suggests the next year", async () => {
    await inRollback(async (tx) => {
      const { competitionId, body } = await draftToRead(tx);
      const cabang = [RESULT_BEFORE_CLOSE_CABANG, stockCabang(1)];
      state.create.mockResolvedValue(replyWithAnswer(answerWith({ cabang })));

      const answer = await readHosted(competitionId, body);

      expect(answer.status).toBe(200);
      expect(answer.body.proposal.cabang[0].resultAnnouncement).toBeNull();
      expect(answer.body.checks).toEqual([RESULT_BEFORE_CLOSE_CHECK]);
    });
  });

  it("still marks that result date when the sources also differ on its close", async () => {
    await inRollback(async (tx) => {
      const { competitionId, body } = await draftToRead(tx, { document: true });
      const cabang = [RESULT_BEFORE_CLOSE_CABANG, stockCabang(1)];
      state.create.mockResolvedValue(
        replyWithAnswer(answerWith({ cabang, readingChecks: [CLOSE_LINE] })),
      );

      const answer = await readHosted(competitionId, body);

      expect(answer.status).toBe(200);
      expect(answer.body.checks).toEqual([
        RESULT_BEFORE_CLOSE_CHECK,
        {
          field: "registration_close",
          cabangIndex: 0,
          cabangLabel: "Cabang Olimpiade",
          reason: "sources_differ",
          candidates: [
            { source: "poster", value: "2026-12-20" },
            { source: "document", value: "2026-12-13" },
          ],
          suggestion: null,
        },
      ]);
      expect(answer.body.proposal.cabang[0].registrationEnd).toBeNull();
    });
  });

  it("keeps a cabang result date that is after its own close and before another cabang's close", async () => {
    await inRollback(async (tx) => {
      const { competitionId, body } = await draftToRead(tx);
      const cabang = [
        stockCabang(0, {
          registration_close: { day: 20, month: 12, year: 2026 },
          submission_deadline: NO_DATE,
          result_date: { day: 25, month: 12, year: 2026 },
        }),
        stockCabang(1, { registration_close: { day: 10, month: 1, year: 2027 } }),
      ];
      state.create.mockResolvedValue(replyWithAnswer(answerWith({ cabang })));

      const answer = await readHosted(competitionId, body);

      expect(answer.status).toBe(200);
      expect(answer.body.checks).toEqual([]);
      expect(answer.body.proposal.cabang[0].resultAnnouncement).toEqual({
        date: "2026-12-25",
        time: null,
      });
    });
  });

  it("clears the names of the cabang that all carry the competition name, and marks the location stated nowhere", async () => {
    await inRollback(async (tx) => {
      const { competitionId, body } = await draftToRead(tx);
      const unplaced = { competition_title: "Olimpiade Sains Contoh", location_type: "", city: "" };
      const cabang = [stockCabang(0, unplaced), stockCabang(1, unplaced)];
      state.create.mockResolvedValue(replyWithAnswer(answerWith({ cabang })));

      const answer = await readHosted(competitionId, body);

      expect(answer.status).toBe(200);
      expect(answer.body.proposal.cabang[0].title).toBe("");
      expect(answer.body.proposal.cabang[1].title).toBe("");
      expect(answer.body.proposal.competition).not.toHaveProperty("location");
      expect(answer.body.checks).toEqual([
        {
          field: "competition_title",
          cabangIndex: null,
          cabangLabel: null,
          reason: "named_after_event",
          candidates: [],
          suggestion: null,
        },
        {
          field: "location",
          cabangIndex: null,
          cabangLabel: null,
          reason: "not_stated",
          candidates: [],
          suggestion: null,
        },
      ]);
    });
  });

  it("proposes no event start equal to the registration open date, and completes a guidebook link without http", async () => {
    await inRollback(async (tx) => {
      const { competitionId, body } = await draftToRead(tx);
      const cabang = [EARLY_EVENT_START_CABANG, stockCabang(1)];
      state.create.mockResolvedValue(replyWithAnswer(answerWith({ cabang })));

      const answer = await readHosted(competitionId, body);

      expect(answer.status).toBe(200);
      const { competition } = answer.body.proposal;
      expect(competition).not.toHaveProperty("eventStartAt");
      expect(competition.registrationStartAt).toBe("2026-11-30T17:00:00.000Z");
      expect(competition.guidebookUrl).toBe("https://bit.ly/panduan-contoh");
    });
  });

  it("proposes no copied event start when the sources also differ on the open date", async () => {
    await inRollback(async (tx) => {
      const { competitionId, body } = await draftToRead(tx, { document: true });
      const cabang = [EARLY_EVENT_START_CABANG, stockCabang(1)];
      state.create.mockResolvedValue(
        replyWithAnswer(answerWith({ cabang, readingChecks: [OPEN_LINE] })),
      );

      const answer = await readHosted(competitionId, body);

      expect(answer.status).toBe(200);
      const { competition } = answer.body.proposal;
      expect(competition).not.toHaveProperty("eventStartAt");
      expect(competition).not.toHaveProperty("registrationStartAt");
    });
  });

  it("skips the lines of fields the hosted form does not hold", async () => {
    await inRollback(async (tx) => {
      const { competitionId, body } = await draftToRead(tx);
      const readingChecks = [
        "qr_only | registration_link | |",
        "words_only | prize_total | Cabang Olimpiade | poster: jutaan rupiah",
      ];
      state.create.mockResolvedValue(replyWithAnswer(answerWith({ readingChecks })));

      const answer = await readHosted(competitionId, body);

      expect(answer.status).toBe(200);
      expect(answer.body.checks).toEqual([]);
    });
  });

  it("merges hosted cabang that share name, dates and fees", async () => {
    await inRollback(async (tx) => {
      const { competitionId, body } = await draftToRead(tx);
      const cabang = [stockCabang(0), stockCabang(0), stockCabang(1)];
      state.create.mockResolvedValue(replyWithAnswer(answerWith({ cabang })));

      const answer = await readHosted(competitionId, body);

      expect(answer.status).toBe(200);
      expect(answer.body.proposal.cabang).toHaveLength(2);
      expect(answer.body.proposal.cabang[0].title).toBe("Cabang Olimpiade");
      expect(answer.body.proposal.cabang[1].title).toBe("Cabang Esai");
    });
  });
});
