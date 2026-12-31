// @vitest-environment node
//
// THE PUBLISH OF A HOSTED COMPETITION READS ITS CABANG, THROUGH THE REAL ROUTES, AGAINST A REAL POSTGRES.
//
// Every competition is created through createCompetitionDraft and every cabang is written through
// the categories route, so the access check, the guards and the writes are the code that runs in
// production. A competition is published through the publish route. Every test runs inside a
// transaction that is always rolled back, so nothing it seeds survives it.
//
// Two tests call transitionCompetitionStatus directly with a wrapped database, because they need a
// write to land after the publish's gates and before its status write, which no route call can do.
// Rows planted directly are the institution states, the date check mark of a published competition
// and the fee rule's end, which no production path writes in the middle of a test.

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { TransactionRollbackError, and, asc, eq, inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import type { AuthenticatedSession } from "@/server/auth/access-core";
import * as schema from "@/server/db/schema";
import {
  competitionCategories,
  competitionCategoryFeeWaves,
  competitionPartEdits,
  competitions,
  financeFeeDisclosureAcknowledgements,
  financeFeeRuleConsents,
  financeFeeRuleNotices,
  financeFeeRules,
  institutionMemberships,
  institutionPaymentInstructions,
  institutions,
  notifications,
  users,
} from "@/server/db/schema";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";
import type { Database } from "@/server/db/client";
import type { FeeRuleChangeNoticePayload } from "@/server/async/contracts";
import { COMPETITION_CHANGED_DURING_EDIT_REASON } from "@/lib/competitions/publish-locks";

const DATABASE_URL = TEST_DATABASE_URL;
const client = DATABASE_URL ? postgres(DATABASE_URL, { max: 1 }) : null;
const db = client ? drizzle(client, { schema }) : null;

afterAll(async () => {
  await client?.end();
});

const inRollback = async (body: (tx: Database) => Promise<void>): Promise<void> => {
  if (!db) throw new Error("no database");
  try {
    await db.transaction(async (tx) => {
      await body(tx as unknown as Database);
      tx.rollback();
    });
  } catch (error) {
    if (!(error instanceof TransactionRollbackError)) throw error;
  }
};

// Hoisted because the auth adapter calls `getDb()` while this file's own imports are still being
// evaluated, before any module-scope `let` is assigned.
const routeState = vi.hoisted(() => ({
  transaction: null as Database | null,
  actorUserId: null as string | null,
  testRunStarted: false,
}));

const enqueueSpies = vi.hoisted(() => ({
  enqueueCompetitionEdited: vi.fn(),
  enqueueCompetitionCancelled: vi.fn(),
  enqueueCompetitionSearchSync: vi.fn(),
  enqueueFeeRuleChangeNotice: vi.fn(),
  enqueueFeeRuleNoticeAfterLombaChange: vi.fn(),
}));

vi.mock("@/server/async/enqueue", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/async/enqueue")>();
  return { ...actual, ...enqueueSpies };
});

const emailSpies = vi.hoisted(() => ({ sendFeeRuleChangeEmail: vi.fn() }));

vi.mock("@/server/notifications/notification-email", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/notifications/notification-email")>()),
  ...emailSpies,
}));

vi.mock("@/server/db/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/db/client")>();
  return {
    ...actual,
    getDb: () => {
      if (routeState.transaction) return routeState.transaction;
      if (!routeState.testRunStarted) return actual.getDb();
      throw new Error("a route read the database outside a test");
    },
  };
});

vi.mock("@/server/auth/session", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/auth/session")>()),
  requireAuthenticatedSession: async () => {
    if (!routeState.actorUserId) throw new Error("a route ran with no session staged");
    return {
      user: { id: routeState.actorUserId, role: "recruiter" },
    } as unknown as AuthenticatedSession;
  },
}));

import { PUT as putCategoriesRoute } from "@/app/api/v1/competitions/[competitionId]/categories/route";
import { PATCH as patchCompetitionRoute } from "@/app/api/v1/competitions/[competitionId]/route";
import { POST as publishRoute } from "@/app/api/v1/institutions/[institutionSlug]/competitions/[competitionId]/publish/route";
import { setCompetitionEligibilityForEditor } from "@/server/competitions/competition-eligibility-service";
import { replaceCompetitionContactsForEditor } from "@/server/competitions/competition-contacts-service";
import { resolveCompetitionPublishReadiness } from "@/server/competitions/competition-publish-readiness";
import {
  createCompetitionDraft,
  transitionCompetitionStatus,
  updateCompetitionDraft,
} from "@/server/competitions/competition-service";
import { CompetitionError } from "@/server/competitions/competition-core";
import { readCompetitionLastEditedAt } from "@/server/competitions/competition-part-edits";
import { setCompetitionTopicsForEditor } from "@/server/competitions/competition-topics-service";
import { loadHostedCategories } from "@/server/competitions/hosted-cabang-store";
import {
  processFeeRuleChangeFanoutJob,
  type FeeRuleChangeFanoutJob,
} from "@/server/async/jobs/fee-rule-change-fanout";
import {
  processFeeRuleChangeNoticeJob,
  type FeeRuleChangeNoticeJob,
} from "@/server/async/jobs/fee-rule-change-notice";

beforeAll(() => {
  routeState.testRunStarted = true;
});

beforeEach(() => {
  routeState.transaction = null;
  routeState.actorUserId = null;
  for (const spy of Object.values(enqueueSpies)) {
    spy.mockReset();
    spy.mockResolvedValue({});
  }
  emailSpies.sendFeeRuleChangeEmail.mockReset();
  emailSpies.sendFeeRuleChangeEmail.mockResolvedValue(undefined);
});

type RecordingJob = FeeRuleChangeNoticeJob & { data: FeeRuleChangeNoticePayload };

const makeNoticeJob = (data: FeeRuleChangeNoticePayload): RecordingJob => {
  const job = {
    id: "job-fee-notice",
    data,
    updateData: async (next: FeeRuleChangeNoticePayload) => {
      job.data = next;
    },
  };
  return job as unknown as RecordingJob;
};

let seq = 0;
const uniqueSuffix = (): string => `${Date.now().toString(36)}${seq++}`;

const DAY_MS = 24 * 60 * 60 * 1000;

// ── Dates ────────────────────────────────────────────────────────────────────────────────────
// Every date is counted from one WIB day 90 days ahead, so the suite never runs past its own dates.

const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;
const BASE_DATE = new Date(Date.now() + 90 * DAY_MS + WIB_OFFSET_MS).toISOString().slice(0, 10);

const dateAfter = (days: number): string =>
  new Date(new Date(`${BASE_DATE}T00:00:00Z`).getTime() + days * DAY_MS).toISOString().slice(0, 10);

const wibInstantOf = (days: number, time: string): Date =>
  new Date(`${dateAfter(days)}T${time}:00+07:00`);

// ── Seeds ────────────────────────────────────────────────────────────────────────────────────

type Host = {
  ownerId: string;
  staffId: string;
  institutionId: string;
  institutionSlug: string;
  feeRuleId: string;
};

const seedUser = async (tx: Database, label: string): Promise<string> => {
  const id = uniqueSuffix();
  const [user] = await tx
    .insert(users)
    .values({
      email: `publish_${label}_${id}@example.test`,
      username: `publish_${label}_${id}`,
      emailVerified: new Date(),
      role: "recruiter",
      candidateVerifiedAt: new Date(),
      recruiterVerifiedAt: new Date(),
      recruiterVerificationTier: "elevated",
    })
    .returning({ id: users.id });
  return user!.id;
};

// A verified institution with published payment instructions and a fee rule in force, an owner and
// a staff member.
const seedHost = async (tx: Database): Promise<Host> => {
  const id = uniqueSuffix();
  const ownerId = await seedUser(tx, "owner");
  const staffId = await seedUser(tx, "staff");
  const [institution] = await tx
    .insert(institutions)
    .values({
      slug: `publish-inst-${id}`,
      institutionType: "company",
      displayName: `Publish ${id}`,
      verificationStatus: "verified",
    })
    .returning({ id: institutions.id, slug: institutions.slug });
  await tx.insert(institutionMemberships).values([
    {
      institutionId: institution!.id,
      userId: ownerId,
      membershipRole: "institution_owner",
      status: "active",
    },
    {
      institutionId: institution!.id,
      userId: staffId,
      membershipRole: "institution_staff",
      status: "active",
    },
  ]);
  await tx.insert(institutionPaymentInstructions).values({
    institutionId: institution!.id,
    bankName: "Bank Contoh",
    accountNumber: "1234567890",
    accountHolderName: "Panitia Lomba",
  });
  const [rule] = await tx
    .insert(financeFeeRules)
    .values({
      institutionId: institution!.id,
      currency: "IDR",
      basisPoints: 250,
      flatAmount: 0,
      effectiveFrom: new Date(Date.now() - 30 * DAY_MS),
    })
    .returning({ id: financeFeeRules.id });
  return {
    ownerId,
    staffId,
    institutionId: institution!.id,
    institutionSlug: institution!.slug,
    feeRuleId: rule!.id,
  };
};

type DraftOptions = { competitionAudience?: boolean; contactPerson?: boolean };

// A draft that passes the competition's own part of the publish checklist, created through the
// production path. Its first cabang is the one createCompetitionDraft makes.
const createDraft = async (
  tx: Database,
  host: Host,
  options: DraftOptions = {},
): Promise<string> => {
  const { competitionAudience = true, contactPerson = true } = options;
  const draft = await createCompetitionDraft(
    host.ownerId,
    {
      institutionSlug: host.institutionSlug,
      title: "Olimpiade Sains Nasional",
      description: "Deskripsi lomba untuk pengujian.",
      slug: null,
      topics: ["essay", "debate"],
      mode: "individual",
      registrationStartAt: new Date(Date.now() + DAY_MS),
      registrationEndAt: wibInstantOf(0, "10:00"),
      eventStartAt: wibInstantOf(5, "10:00"),
      eventEndAt: wibInstantOf(7, "10:00"),
      resultAnnouncementAt: wibInstantOf(9, "10:00"),
    },
    tx,
  );
  await updateCompetitionDraft(host.ownerId, draft.id, { location: "online" }, tx);
  if (competitionAudience) {
    await setCompetitionEligibilityForEditor(host.ownerId, draft.id, { audience: ["umum"] }, tx);
  }
  if (contactPerson) {
    await replaceCompetitionContactsForEditor(
      host.ownerId,
      draft.id,
      { contacts: [{ name: "Panitia Uji", phone: "081234567890", roleLabel: "Panitia" }] },
      tx,
    );
  }
  return draft.id;
};

// ── Routes ───────────────────────────────────────────────────────────────────────────────────

type Answer = { status: number; body: Record<string, unknown> };

const answerOf = async (response: Response): Promise<Answer> => ({
  status: response.status,
  body: (await response.json()) as Record<string, unknown>,
});

type ErrorBody = {
  code?: string;
  message?: string;
  details?: {
    fields?: string[];
    failures?: Array<{ field: string; code: string; message: string }>;
  };
};

const errorOf = (answer: Answer): ErrorBody => (answer.body.error as ErrorBody | undefined) ?? {};

const stageActor = (tx: Database, actorUserId: string): void => {
  routeState.transaction = tx;
  routeState.actorUserId = actorUserId;
};

type CabangRequest = Record<string, unknown>;

const putCategories = async (
  tx: Database,
  actorUserId: string,
  competitionId: string,
  categories: CabangRequest[],
): Promise<Answer> => {
  stageActor(tx, actorUserId);
  const response = await putCategoriesRoute(
    new Request(`https://lombakita.test/api/v1/competitions/${competitionId}/categories`, {
      method: "PUT",
      headers: { "content-type": "application/json", "X-Expected-User-Id": actorUserId },
      body: JSON.stringify({ categories }),
    }),
    { params: Promise.resolve({ competitionId }) },
  );
  return answerOf(response);
};

const patchCompetition = async (
  tx: Database,
  actorUserId: string,
  competitionId: string,
  body: Record<string, unknown>,
): Promise<Answer> => {
  stageActor(tx, actorUserId);
  const response = await patchCompetitionRoute(
    new Request(`https://lombakita.test/api/v1/competitions/${competitionId}`, {
      method: "PATCH",
      headers: { "content-type": "application/json", "X-Expected-User-Id": actorUserId },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ competitionId }) },
  );
  return answerOf(response);
};

// The request body is the JSON of `body`, or none when it is undefined.
const publishAs = async (
  tx: Database,
  host: Host,
  actorUserId: string,
  competitionId: string,
  body?: Record<string, unknown>,
): Promise<Answer> => {
  stageActor(tx, actorUserId);
  const response = await publishRoute(
    new Request(
      `https://lombakita.test/api/v1/institutions/${host.institutionSlug}/competitions/${competitionId}/publish`,
      {
        method: "POST",
        headers: { "content-type": "application/json", "X-Expected-User-Id": actorUserId },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      },
    ),
    { params: Promise.resolve({ institutionSlug: host.institutionSlug, competitionId }) },
  );
  return answerOf(response);
};

type ShownWave = {
  categoryId: string;
  wavePosition: number;
  amount: number;
  endsOn: string | null;
};

// The body of a press whose owner ticked the consent for the rule and the waves given.
const acknowledgedBody = (feeRuleId: string, shownWaves: ShownWave[]) => ({
  feeDisclosureAcknowledged: true,
  feeRuleId,
  shownWaves,
});

// The body of an owner whose screen showed the rule in force and every wave stored for the draft.
const ownerAcknowledges = async (tx: Database, host: Host, competitionId: string) => {
  const waves = await tx
    .select({
      categoryId: competitionCategories.id,
      wavePosition: competitionCategoryFeeWaves.position,
      amount: competitionCategoryFeeWaves.amount,
      endsOn: competitionCategoryFeeWaves.endsOn,
    })
    .from(competitionCategoryFeeWaves)
    .innerJoin(
      competitionCategories,
      eq(competitionCategoryFeeWaves.categoryId, competitionCategories.id),
    )
    .where(eq(competitionCategories.competitionId, competitionId));
  return acknowledgedBody(host.feeRuleId, waves);
};

// ── Cabang requests ──────────────────────────────────────────────────────────────────────────

type StoredCabang = CabangRequest & { id: string };

// A cabang request that passes every rule of a draft and of the publish checklist.
const newCabang = (title: string, overrides: CabangRequest = {}): CabangRequest => ({
  title,
  registrationEnd: { date: dateAfter(3), time: null },
  submissionDeadline: { date: dateAfter(6), time: null },
  audience: ["umum"],
  mode: "individual",
  feeState: "free",
  topics: ["essay"],
  description: null,
  minimumParticipantEntries: null,
  resultAnnouncement: { date: dateAfter(10), time: null },
  ...overrides,
});

const paidCabang = (
  title: string,
  feeWaves: Array<{ amount: number; endsOn: string | null }>,
  overrides: CabangRequest = {},
): CabangRequest => newCabang(title, { feeState: "stated", feeWaves, ...overrides });

const saveOk = async (
  tx: Database,
  host: Host,
  competitionId: string,
  categories: CabangRequest[],
): Promise<StoredCabang[]> => {
  const answer = await putCategories(tx, host.ownerId, competitionId, categories);
  expect(answer.status).toBe(200);
  return answer.body.categories as StoredCabang[];
};

// The draft's first cabang, as the draft created it, with the changes of `overrides`.
const saveOnlyCabang = async (
  tx: Database,
  host: Host,
  competitionId: string,
  overrides: CabangRequest,
): Promise<StoredCabang[]> => {
  const [first] = await tx
    .select({ id: competitionCategories.id })
    .from(competitionCategories)
    .where(eq(competitionCategories.competitionId, competitionId));
  return saveOk(tx, host, competitionId, [{ id: first!.id, ...newCabang("Biologi", overrides) }]);
};

// A draft with one complete free cabang.
const createFreeDraft = async (tx: Database, host: Host, options: DraftOptions = {}) => {
  const competitionId = await createDraft(tx, host, options);
  await saveOnlyCabang(tx, host, competitionId, {});
  return competitionId;
};

// A draft with one cabang priced by the given waves.
const createPaidDraft = async (
  tx: Database,
  host: Host,
  feeWaves: Array<{ amount: number; endsOn: string | null }> = [{ amount: 50_000, endsOn: null }],
) => {
  const competitionId = await createDraft(tx, host);
  await saveOnlyCabang(tx, host, competitionId, { feeState: "stated", feeWaves });
  return competitionId;
};

// ── Row readers and plants ───────────────────────────────────────────────────────────────────

const statusOf = async (tx: Database, competitionId: string) => {
  const [row] = await tx
    .select({ status: competitions.status })
    .from(competitions)
    .where(eq(competitions.id, competitionId));
  return row!.status;
};

const acknowledgementRowsOf = (tx: Database, competitionId: string) =>
  tx
    .select()
    .from(financeFeeDisclosureAcknowledgements)
    .where(eq(financeFeeDisclosureAcknowledgements.competitionId, competitionId));

const cabangRowsOf = (tx: Database, competitionId: string) =>
  tx
    .select()
    .from(competitionCategories)
    .where(eq(competitionCategories.competitionId, competitionId))
    .orderBy(asc(competitionCategories.position));

const plantVerificationStatus = async (
  tx: Database,
  institutionId: string,
  values: Partial<typeof institutions.$inferInsert>,
): Promise<void> => {
  await tx.update(institutions).set(values).where(eq(institutions.id, institutionId));
};

const plantNameChecked = (tx: Database, institutionId: string) =>
  plantVerificationStatus(tx, institutionId, {
    verificationStatus: "verified",
    tickPath: "domain",
    nameCheckedAt: new Date(),
  });

type Refusal = {
  status: number;
  code: string | undefined;
  message?: string;
  state: { status: string; acknowledgements: number };
};

const refusalOf = async (
  tx: Database,
  answer: Answer,
  competitionId: string,
  withMessage = false,
): Promise<Refusal> => ({
  status: answer.status,
  code: errorOf(answer).code,
  ...(withMessage ? { message: errorOf(answer).message } : {}),
  state: {
    status: await statusOf(tx, competitionId),
    acknowledgements: (await acknowledgementRowsOf(tx, competitionId)).length,
  },
});

const DRAFT_WITHOUT_ACKNOWLEDGEMENT = { status: "draft", acknowledgements: 0 };

// ── Injection ────────────────────────────────────────────────────────────────────────────────

// A database whose first UPDATE inside the service's own transaction runs `writeBeforeUpdate`
// first, as a save from another request would after the publish's gates and before its status
// write. The write itself goes through the unwrapped transaction. `transaction` is wrapped as well,
// because the update to intercept is made on the transaction the service opens, and a wrapper that
// only covered `update` on the object passed in would never fire.
const withWriteBeforeFirstUpdateInTransaction = (
  tx: Database,
  writeBeforeUpdate: () => Promise<void>,
): Database => {
  let hasWritten = false;
  const runWriteOnce = async (): Promise<void> => {
    if (hasWritten) return;
    hasWritten = true;
    await writeBeforeUpdate();
  };

  const delayExecution = (chain: object): object =>
    new Proxy(chain, {
      get(target, property) {
        const value: unknown = Reflect.get(target, property, target);
        if (property === "then" && typeof value === "function") {
          return (resolve: (result: unknown) => void, reject: (reason: unknown) => void) =>
            runWriteOnce().then(() => Reflect.apply(value, target, [resolve, reject]), reject);
        }
        if (typeof value !== "function") return value;
        return (...args: unknown[]) => {
          const result: unknown = Reflect.apply(value, target, args);
          return typeof result === "object" && result !== null ? delayExecution(result) : result;
        };
      },
    });

  const delayFirstUpdate = (innerTx: Database): Database =>
    new Proxy(innerTx, {
      get(target, property) {
        const value: unknown = Reflect.get(target, property, target);
        if (typeof value !== "function") return value;
        if (property !== "update") return value.bind(target);
        return (...args: unknown[]) => delayExecution(Reflect.apply(value, target, args));
      },
    });

  return new Proxy(tx, {
    get(target, property) {
      const value: unknown = Reflect.get(target, property, target);
      if (typeof value !== "function") return value;
      if (property !== "transaction") return value.bind(target);
      return (callback: (innerTx: Database) => Promise<unknown>, ...rest: unknown[]) =>
        Reflect.apply(value, target, [
          (innerTx: Database) => callback(delayFirstUpdate(innerTx)),
          ...rest,
        ]);
    },
  });
};

const refusalOfService = async (work: Promise<unknown>): Promise<CompetitionError> => {
  try {
    await work;
  } catch (error) {
    if (error instanceof CompetitionError) return error;
    throw error;
  }
  throw new Error("Expected the publish to be refused");
};

const SUBMISSION_OUTSIDE_EVENT =
  "Batas pengumpulan karya harus setelah lomba dimulai dan paling lambat saat lomba berakhir.";

// ── Tests ────────────────────────────────────────────────────────────────────────────────────

const MISSING_CASES: Array<{
  name: string;
  overrides: CabangRequest;
  emptyKeys: string[];
}> = [
  { name: "title", overrides: { title: "" }, emptyKeys: ["title"] },
  { name: "registrationEnd", overrides: { registrationEnd: null }, emptyKeys: ["registrationEnd"] },
  {
    name: "submissionDeadline",
    overrides: { submissionDeadline: null },
    emptyKeys: ["submissionDeadline"],
  },
  { name: "audience", overrides: { audience: [] }, emptyKeys: ["audience"] },
  { name: "mode", overrides: { mode: null }, emptyKeys: ["mode"] },
  {
    name: "team sizes",
    overrides: { mode: "team", minTeamSize: null, maxTeamSize: null },
    emptyKeys: ["minTeamSize", "maxTeamSize"],
  },
  {
    name: "the maximum of both",
    overrides: { mode: "both", minTeamSize: 1, maxTeamSize: null },
    emptyKeys: ["maxTeamSize"],
  },
  { name: "feeState", overrides: { feeState: null }, emptyKeys: ["feeState"] },
  { name: "topics", overrides: { topics: [] }, emptyKeys: ["topics"] },
  {
    name: "resultAnnouncement",
    overrides: { resultAnnouncement: null },
    emptyKeys: ["resultAnnouncement"],
  },
];

describe.skipIf(skipWithoutDatabase)("the checklist and the paid gate of a hosted publish", () => {
  it("a draft of the site's own form starts with a free cabang", async () => {
    await inRollback(async (tx) => {
      const host = await seedHost(tx);
      const competitionId = await createDraft(tx, host);

      const categories = await loadHostedCategories(tx, competitionId);

      expect(categories.map((cabang) => cabang.feeState)).toEqual(["free"]);
    });
  });

  it("publish names every cabang field that is missing", async () => {
    for (const { name, overrides, emptyKeys } of MISSING_CASES) {
      await inRollback(async (tx) => {
        const host = await seedHost(tx);
        const competitionId = await createDraft(tx, host);
        await saveOnlyCabang(tx, host, competitionId, overrides);

        const answer = await publishAs(tx, host, host.ownerId, competitionId);

        const error = errorOf(answer);
        expect({ case: name, status: answer.status, code: error.code }, `the case ${name}`).toEqual(
          {
            case: name,
            status: 422,
            code: "competition_publish_validation_failed",
          },
        );
        for (const key of emptyKeys) {
          expect(error.details?.failures, `the case ${name}`).toContainEqual({
            field: `categories.0.${key}`,
            code: "missing",
            message: `categories.0.${key} is required to publish`,
          });
        }
        expect(await statusOf(tx, competitionId), `the case ${name}`).toBe("draft");
      });
    }
  });

  it("publishing a hosted draft with no contact person is refused", async () => {
    await inRollback(async (tx) => {
      const host = await seedHost(tx);
      const competitionId = await createFreeDraft(tx, host, { contactPerson: false });

      const answer = await publishAs(tx, host, host.ownerId, competitionId);

      expect(answer.status).toBe(422);
      expect(errorOf(answer).code).toBe("competition_organizer_contact_missing");
      expect(await statusOf(tx, competitionId)).toBe("draft");
    });
  });

  it("publishing with one contact person goes through", async () => {
    await inRollback(async (tx) => {
      const host = await seedHost(tx);
      const competitionId = await createFreeDraft(tx, host);

      const answer = await publishAs(tx, host, host.ownerId, competitionId);

      expect(answer.status).toBe(200);
      expect(await statusOf(tx, competitionId)).toBe("published");
    });
  });

  it("publish reads the cabang, not the competition columns", async () => {
    await inRollback(async (tx) => {
      const host = await seedHost(tx);
      const competitionId = await createFreeDraft(tx, host, { competitionAudience: false });
      await setCompetitionTopicsForEditor(host.ownerId, competitionId, { topics: [] }, tx);
      const [competition] = await tx
        .select({ audience: competitions.audience })
        .from(competitions)
        .where(eq(competitions.id, competitionId));
      expect(competition!.audience).toBeNull();

      const answer = await publishAs(tx, host, host.ownerId, competitionId);

      expect(answer.status).toBe(200);
      expect(await statusOf(tx, competitionId)).toBe("published");
    });
  });
});

describe.skipIf(skipWithoutDatabase)("the cabang check inside the publish transaction", () => {
  it("a cabang emptied while the publish waits for the row is refused", async () => {
    await inRollback(async (tx) => {
      const host = await seedHost(tx);
      const competitionId = await createFreeDraft(tx, host);
      const injections: number[] = [];
      const racingTx = withWriteBeforeFirstUpdateInTransaction(tx, async () => {
        injections.push(1);
        await tx
          .update(competitionCategories)
          .set({ audience: null })
          .where(eq(competitionCategories.competitionId, competitionId));
      });

      const error = await refusalOfService(
        transitionCompetitionStatus(host.ownerId, competitionId, "published", racingTx),
      );

      expect({
        code: error.code,
        status: error.httpStatus,
        failures: error.details?.failures,
        stored: await statusOf(tx, competitionId),
        injections: injections.length,
      }).toEqual({
        code: "competition_publish_validation_failed",
        status: 422,
        failures: [
          {
            field: "categories.0.audience",
            code: "missing",
            message: "categories.0.audience is required to publish",
          },
        ],
        stored: "draft",
        injections: 1,
      });
    });
  });

  it("a wave saved while a staff publish of a free draft waits for the row is refused", async () => {
    await inRollback(async (tx) => {
      const host = await seedHost(tx);
      const competitionId = await createFreeDraft(tx, host);
      const injections: number[] = [];
      const racingTx = withWriteBeforeFirstUpdateInTransaction(tx, async () => {
        injections.push(1);
        const [cabang] = await tx
          .update(competitionCategories)
          .set({ feeState: "stated" })
          .where(eq(competitionCategories.competitionId, competitionId))
          .returning({ id: competitionCategories.id });
        await tx
          .insert(competitionCategoryFeeWaves)
          .values({ categoryId: cabang!.id, position: 0, amount: 50_000, endsOn: null });
      });

      const error = await refusalOfService(
        transitionCompetitionStatus(host.staffId, competitionId, "published", racingTx),
      );

      expect({
        status: error.httpStatus,
        code: error.code,
        message: error.message,
        stored: await statusOf(tx, competitionId),
        acknowledgements: (await acknowledgementRowsOf(tx, competitionId)).length,
        injections: injections.length,
      }).toEqual({
        status: 409,
        code: "competition_changed_during_edit",
        message: COMPETITION_CHANGED_DURING_EDIT_REASON,
        stored: "draft",
        acknowledgements: 0,
        injections: 1,
      });
    });
  });
});

describe.skipIf(skipWithoutDatabase)("the paid publish gate reads the waves", () => {
  it("a paid cabang needs a verified and name-checked institution", async () => {
    await inRollback(async (tx) => {
      const host = await seedHost(tx);
      const paidId = await createPaidDraft(tx, host);
      const [competition] = await tx
        .select({ feeAmount: competitions.feeAmount })
        .from(competitions)
        .where(eq(competitions.id, paidId));
      expect(competition!.feeAmount).toBeNull();

      await plantVerificationStatus(tx, host.institutionId, {
        verificationStatus: "pending_verification",
      });
      const body = await ownerAcknowledges(tx, host, paidId);
      const unverified = await publishAs(tx, host, host.ownerId, paidId, body);
      const unverifiedRefusal = await refusalOf(tx, unverified, paidId);

      await plantVerificationStatus(tx, host.institutionId, {
        verificationStatus: "verified",
        tickPath: "domain",
        nameCheckedAt: null,
      });
      const unchecked = await publishAs(tx, host, host.ownerId, paidId, body);
      const uncheckedRefusal = await refusalOf(tx, unchecked, paidId);

      const otherHost = await seedHost(tx);
      await plantVerificationStatus(tx, otherHost.institutionId, {
        verificationStatus: "verified",
        tickPath: "domain",
        nameCheckedAt: null,
      });
      const freeId = await createFreeDraft(tx, otherHost);
      await tx
        .update(competitions)
        .set({ feeAmount: 50_000, feeCurrency: "IDR" })
        .where(eq(competitions.id, freeId));
      const free = await publishAs(tx, otherHost, otherHost.ownerId, freeId);

      expect({
        refusals: [unverifiedRefusal, uncheckedRefusal],
        free: { status: free.status, stored: await statusOf(tx, freeId) },
      }).toEqual({
        refusals: [
          {
            status: 422,
            code: "competition_institution_not_verified",
            state: DRAFT_WITHOUT_ACKNOWLEDGEMENT,
          },
          {
            status: 422,
            code: "competition_institution_name_check_pending",
            state: DRAFT_WITHOUT_ACKNOWLEDGEMENT,
          },
        ],
        free: { status: 200, stored: "published" },
      });
    });
  });
});

describe.skipIf(skipWithoutDatabase)("the fee rule notice of a paid publish", () => {
  const plantComingRule = async (
    tx: Database,
    host: Host,
    overrides: Partial<typeof financeFeeRules.$inferInsert> = {},
  ) => {
    const [rule] = await tx
      .insert(financeFeeRules)
      .values({
        institutionId: host.institutionId,
        currency: "IDR",
        basisPoints: 500,
        flatAmount: 0,
        asksConsent: true,
        effectiveFrom: new Date(Date.now() + 20 * DAY_MS),
        ...overrides,
      })
      .returning({ id: financeFeeRules.id });
    return rule!;
  };

  const plantConsentToRule = async (tx: Database, host: Host, feeRuleId: string) => {
    await tx.insert(financeFeeRuleConsents).values({
      institutionId: host.institutionId,
      feeRuleId,
      consentedByUserId: host.ownerId,
      consentedByRole: "institution_owner",
      feeBasisPoints: 500,
      feeFlatAmount: 0,
      minimumFeeAmount: null,
      maximumFeeAmount: null,
      currency: "IDR",
    });
  };

  const noticeInboxRowsOf = (tx: Database, userId: string) =>
    tx
      .select()
      .from(notifications)
      .where(
        and(eq(notifications.userId, userId), eq(notifications.type, "fee_rule_change_notice")),
      );

  const displayNameOf = async (tx: Database, institutionId: string): Promise<string> => {
    const [institution] = await tx
      .select({ displayName: institutions.displayName })
      .from(institutions)
      .where(eq(institutions.id, institutionId));
    return institution!.displayName;
  };

  const publishPaidDraftAsOwner = async (tx: Database, host: Host) => {
    const paidId = await createPaidDraft(tx, host);
    const body = await ownerAcknowledges(tx, host, paidId);
    return publishAs(tx, host, host.ownerId, paidId, body);
  };

  it("a paid publish queues the notice of a coming rule the institution has not consented to", async () => {
    await inRollback(async (tx) => {
      const host = await seedHost(tx);
      const comingRule = await plantComingRule(tx, host);
      const paidId = await createPaidDraft(tx, host);
      const body = await ownerAcknowledges(tx, host, paidId);

      const answer = await publishAs(tx, host, host.ownerId, paidId, body);

      expect(answer.status).toBe(200);
      expect(enqueueSpies.enqueueFeeRuleNoticeAfterLombaChange).toHaveBeenCalledTimes(1);
      expect(enqueueSpies.enqueueFeeRuleNoticeAfterLombaChange).toHaveBeenCalledWith(
        {
          feeRuleId: comingRule.id,
          institutionId: host.institutionId,
          kind: "scheduled",
        },
        { competitionId: paidId, changedAt: expect.any(Date) },
      );
      expect(enqueueSpies.enqueueFeeRuleChangeNotice).not.toHaveBeenCalled();
    });
  });

  it("a paid publish queues nothing for a rule the institution consented to or a rule that does not ask", async () => {
    await inRollback(async (tx) => {
      const host = await seedHost(tx);
      const consentedRule = await plantComingRule(tx, host);
      await plantConsentToRule(tx, host, consentedRule.id);

      const answer = await publishPaidDraftAsOwner(tx, host);

      expect(answer.status).toBe(200);
      expect(enqueueSpies.enqueueFeeRuleNoticeAfterLombaChange).not.toHaveBeenCalled();
    });

    await inRollback(async (tx) => {
      const host = await seedHost(tx);
      await plantComingRule(tx, host, { asksConsent: false });

      const answer = await publishPaidDraftAsOwner(tx, host);

      expect(answer.status).toBe(200);
      expect(enqueueSpies.enqueueFeeRuleNoticeAfterLombaChange).not.toHaveBeenCalled();
    });
  });

  it("a free publish queues no fee rule notice", async () => {
    await inRollback(async (tx) => {
      const host = await seedHost(tx);
      await plantComingRule(tx, host);
      const freeId = await createFreeDraft(tx, host);

      const answer = await publishAs(tx, host, host.ownerId, freeId);

      expect(answer.status).toBe(200);
      expect(enqueueSpies.enqueueFeeRuleNoticeAfterLombaChange).not.toHaveBeenCalled();
    });
  });

  it("a publish whose notice cannot be queued still publishes", async () => {
    await inRollback(async (tx) => {
      const host = await seedHost(tx);
      await plantComingRule(tx, host);
      enqueueSpies.enqueueFeeRuleNoticeAfterLombaChange.mockRejectedValue(
        new Error("redis is down"),
      );
      const paidId = await createPaidDraft(tx, host);
      const body = await ownerAcknowledges(tx, host, paidId);

      const answer = await publishAs(tx, host, host.ownerId, paidId, body);

      expect(answer.status).toBe(200);
      expect(await statusOf(tx, paidId)).toBe("published");
    });
  });

  it("a published save that moves a cabang close queues the notice of a coming rule under its own key, and a save that moves none queues nothing", async () => {
    await inRollback(async (tx) => {
      const host = await seedHost(tx);
      const comingRule = await plantComingRule(tx, host, {
        effectiveFrom: wibInstantOf(4, "10:00"),
      });
      const paidId = await createPaidDraft(tx, host);
      const body = await ownerAcknowledges(tx, host, paidId);
      const published = await publishAs(tx, host, host.ownerId, paidId, body);
      expect(published.status).toBe(200);
      await tx
        .update(competitions)
        .set({ dateCheckRequiredAt: new Date() })
        .where(eq(competitions.id, paidId));
      enqueueSpies.enqueueFeeRuleNoticeAfterLombaChange.mockClear();
      enqueueSpies.enqueueFeeRuleChangeNotice.mockClear();
      const [stored] = await loadHostedCategories(tx, paidId);
      const closeMovedByADay = { ...stored!, registrationEnd: { date: dateAfter(4), time: null } };

      const moved = await putCategories(tx, host.ownerId, paidId, [closeMovedByADay]);

      expect(moved.status).toBe(200);
      expect(enqueueSpies.enqueueFeeRuleNoticeAfterLombaChange).toHaveBeenCalledTimes(1);
      expect(enqueueSpies.enqueueFeeRuleNoticeAfterLombaChange).toHaveBeenCalledWith(
        {
          feeRuleId: comingRule.id,
          institutionId: host.institutionId,
          kind: "scheduled",
        },
        { competitionId: paidId, changedAt: expect.any(Date) },
      );
      expect(enqueueSpies.enqueueFeeRuleChangeNotice).not.toHaveBeenCalled();

      const unmoved = await putCategories(tx, host.ownerId, paidId, [closeMovedByADay]);

      expect(unmoved.status).toBe(200);
      expect(enqueueSpies.enqueueFeeRuleNoticeAfterLombaChange).toHaveBeenCalledTimes(1);
    });
  });

  it("a paid publish and the fanout tell each institution of a shared owner once", async () => {
    await inRollback(async (tx) => {
      const hostX = await seedHost(tx);
      const hostY = await seedHost(tx);
      await tx.insert(institutionMemberships).values({
        institutionId: hostY.institutionId,
        userId: hostX.ownerId,
        membershipRole: "institution_owner",
        status: "active",
      });
      const startInstant = new Date(Date.now() + 20 * DAY_MS);
      const ruleX = await plantComingRule(tx, hostX, { effectiveFrom: startInstant });
      const ruleY = await plantComingRule(tx, hostY, { effectiveFrom: startInstant });
      const publishedX = await publishPaidDraftAsOwner(tx, hostX);
      const publishedY = await publishPaidDraftAsOwner(tx, hostY);
      expect(publishedX.status).toBe(200);
      expect(publishedY.status).toBe(200);

      const lombaChangeNotices = enqueueSpies.enqueueFeeRuleNoticeAfterLombaChange.mock.calls.map(
        ([input]) => input as FeeRuleChangeNoticePayload,
      );
      for (const input of lombaChangeNotices) {
        await processFeeRuleChangeNoticeJob(makeNoticeJob(input));
      }
      for (const rule of [ruleX, ruleY]) {
        const fanoutJob = { id: "job-fanout", data: { feeRuleId: rule.id } };
        await processFeeRuleChangeFanoutJob(fanoutJob as unknown as FeeRuleChangeFanoutJob);
      }
      const fanoutNotices = enqueueSpies.enqueueFeeRuleChangeNotice.mock.calls.map(
        ([input]) => input as FeeRuleChangeNoticePayload,
      );
      for (const input of fanoutNotices) {
        await processFeeRuleChangeNoticeJob(makeNoticeJob(input));
      }

      const noticeRows = await tx
        .select({
          feeRuleId: financeFeeRuleNotices.feeRuleId,
          institutionId: financeFeeRuleNotices.institutionId,
          kind: financeFeeRuleNotices.kind,
        })
        .from(financeFeeRuleNotices)
        .where(inArray(financeFeeRuleNotices.feeRuleId, [ruleX.id, ruleY.id]));
      expect(
        noticeRows.map((row) => `${row.feeRuleId}:${row.institutionId}:${row.kind}`).sort(),
      ).toEqual(
        [
          `${ruleX.id}:${hostX.institutionId}:scheduled`,
          `${ruleY.id}:${hostY.institutionId}:scheduled`,
        ].sort(),
      );
      const ownerRows = await noticeInboxRowsOf(tx, hostX.ownerId);
      expect(ownerRows).toHaveLength(2);
      for (const host of [hostX, hostY]) {
        const name = await displayNameOf(tx, host.institutionId);
        const sentence = `Persetujuan berlaku untuk semua lomba ${name}.`;
        expect(ownerRows.filter((row) => row.body.includes(sentence))).toHaveLength(1);
      }
      expect(await noticeInboxRowsOf(tx, hostX.staffId)).toHaveLength(1);
      expect(await noticeInboxRowsOf(tx, hostY.ownerId)).toHaveLength(1);
      expect(await noticeInboxRowsOf(tx, hostY.staffId)).toHaveLength(1);
      expect(emailSpies.sendFeeRuleChangeEmail).toHaveBeenCalledTimes(5);
    });
  });
});

describe.skipIf(skipWithoutDatabase)("the acknowledgements of a paid publish", () => {
  it("an owner publishing a paid draft with two waves records one acknowledgement per wave", async () => {
    await inRollback(async (tx) => {
      const host = await seedHost(tx);
      const competitionId = await createDraft(tx, host);
      const [first] = await tx
        .select({ id: competitionCategories.id })
        .from(competitionCategories)
        .where(eq(competitionCategories.competitionId, competitionId));
      const saved = await saveOk(tx, host, competitionId, [
        { id: first!.id, ...newCabang("Biologi") },
        paidCabang(
          "Fisika",
          [
            { amount: 50_000, endsOn: dateAfter(1) },
            { amount: 75_000, endsOn: null },
          ],
          { registrationEnd: { date: dateAfter(4), time: null } },
        ),
        paidCabang("Kimia", [{ amount: 100_000, endsOn: null }]),
      ]);
      const [, fisika, kimia] = saved;
      expect(await acknowledgementRowsOf(tx, competitionId)).toEqual([]);
      const body = acknowledgedBody(host.feeRuleId, [
        { categoryId: fisika!.id, wavePosition: 0, amount: 50_000, endsOn: dateAfter(1) },
        { categoryId: fisika!.id, wavePosition: 1, amount: 75_000, endsOn: null },
        { categoryId: kimia!.id, wavePosition: 0, amount: 100_000, endsOn: null },
      ]);

      const answer = await publishAs(tx, host, host.ownerId, competitionId, body);

      expect(answer.status).toBe(200);
      const rows = await acknowledgementRowsOf(tx, competitionId);
      const shared = {
        institutionId: host.institutionId,
        acknowledgedByUserId: host.ownerId,
        feeRuleId: host.feeRuleId,
        feeBasisPoints: 250,
        feeFlatAmount: 0,
        feeCurrency: "IDR",
      };
      expect(
        rows
          .map((row) => ({
            categoryId: row.categoryId,
            wavePosition: row.wavePosition,
            feeAmount: row.feeAmount,
            institutionId: row.institutionId,
            acknowledgedByUserId: row.acknowledgedByUserId,
            feeRuleId: row.feeRuleId,
            feeBasisPoints: row.feeBasisPoints,
            feeFlatAmount: row.feeFlatAmount,
            feeCurrency: row.feeCurrency,
          }))
          .sort((left, right) => left.feeAmount - right.feeAmount),
      ).toEqual([
        { categoryId: fisika!.id, wavePosition: 0, feeAmount: 50_000, ...shared },
        { categoryId: fisika!.id, wavePosition: 1, feeAmount: 75_000, ...shared },
        { categoryId: kimia!.id, wavePosition: 0, feeAmount: 100_000, ...shared },
      ]);
    });
  });

  it("a publish whose shown waves miss a wave is refused", async () => {
    await inRollback(async (tx) => {
      const host = await seedHost(tx);
      const competitionId = await createDraft(tx, host);
      const [first] = await tx
        .select({ id: competitionCategories.id })
        .from(competitionCategories)
        .where(eq(competitionCategories.competitionId, competitionId));
      const saved = await saveOk(tx, host, competitionId, [
        {
          id: first!.id,
          ...newCabang("Fisika", {
            feeState: "stated",
            feeWaves: [
              { amount: 50_000, endsOn: dateAfter(1) },
              { amount: 75_000, endsOn: null },
            ],
          }),
        },
        paidCabang("Kimia", [{ amount: 100_000, endsOn: null }]),
      ]);
      const [fisika] = saved;
      const body = acknowledgedBody(host.feeRuleId, [
        { categoryId: fisika!.id, wavePosition: 0, amount: 50_000, endsOn: dateAfter(1) },
      ]);

      const answer = await publishAs(tx, host, host.ownerId, competitionId, body);

      expect(await refusalOf(tx, answer, competitionId, true)).toEqual({
        status: 409,
        code: "competition_changed_during_edit",
        message: COMPETITION_CHANGED_DURING_EDIT_REASON,
        state: DRAFT_WITHOUT_ACKNOWLEDGEMENT,
      });
    });
  });

  it("a publish whose shown wave end date differs from the stored one is refused", async () => {
    await inRollback(async (tx) => {
      const host = await seedHost(tx);
      const competitionId = await createPaidDraft(tx, host, [
        { amount: 50_000, endsOn: dateAfter(1) },
        { amount: 75_000, endsOn: null },
      ]);
      const stored = await ownerAcknowledges(tx, host, competitionId);
      const shownWaves = stored.shownWaves.map((wave) =>
        wave.amount === 50_000 ? { ...wave, endsOn: dateAfter(2) } : wave,
      );
      const body = { ...stored, shownWaves };

      const answer = await publishAs(tx, host, host.staffId, competitionId, body);

      expect(await refusalOf(tx, answer, competitionId, true)).toEqual({
        status: 409,
        code: "competition_changed_during_edit",
        message: COMPETITION_CHANGED_DURING_EDIT_REASON,
        state: DRAFT_WITHOUT_ACKNOWLEDGEMENT,
      });
    });
  });

  it("a publish whose shown rule is not the rule in force is refused", async () => {
    await inRollback(async (tx) => {
      const host = await seedHost(tx);
      const competitionId = await createPaidDraft(tx, host);
      const otherHost = await seedHost(tx);
      const stored = await ownerAcknowledges(tx, host, competitionId);
      const body = { ...stored, feeRuleId: otherHost.feeRuleId };

      const answer = await publishAs(tx, host, host.ownerId, competitionId, body);

      expect(await refusalOf(tx, answer, competitionId, true)).toEqual({
        status: 409,
        code: "competition_changed_during_edit",
        message: COMPETITION_CHANGED_DURING_EDIT_REASON,
        state: DRAFT_WITHOUT_ACKNOWLEDGEMENT,
      });
    });
  });

  it("no fee rule in force at publish refuses a paid publish", async () => {
    await inRollback(async (tx) => {
      const host = await seedHost(tx);
      const competitionId = await createPaidDraft(tx, host);
      await tx
        .update(financeFeeRules)
        .set({ effectiveTo: new Date(Date.now() - 60_000) })
        .where(eq(financeFeeRules.id, host.feeRuleId));

      const answer = await publishAs(
        tx,
        host,
        host.ownerId,
        competitionId,
        await ownerAcknowledges(tx, host, competitionId),
      );

      expect(await refusalOf(tx, answer, competitionId, true)).toEqual({
        status: 422,
        code: "fee_rule_not_in_force",
        message:
          "Tarif layanan Lombakita belum dikonfigurasi, sehingga pendaftaran berbayar belum dapat diaktifkan. Hubungi tim Lombakita.",
        state: DRAFT_WITHOUT_ACKNOWLEDGEMENT,
      });
    });
  });
});

describe.skipIf(skipWithoutDatabase)("readiness answers what publish answers", () => {
  it("readiness answers what publish answers", async () => {
    await inRollback(async (tx) => {
      const host = await seedHost(tx);
      const readiness = (actorUserId: string, competitionId: string) =>
        resolveCompetitionPublishReadiness(actorUserId, competitionId, tx);

      const noAudienceId = await createDraft(tx, host);
      await saveOnlyCabang(tx, host, noAudienceId, { audience: [] });
      const noAudience = await readiness(host.ownerId, noAudienceId);

      const unverifiedId = await createPaidDraft(tx, host);
      await plantVerificationStatus(tx, host.institutionId, {
        verificationStatus: "pending_verification",
      });
      const unverified = await readiness(host.ownerId, unverifiedId);

      await plantNameChecked(tx, host.institutionId);
      const staffOnPaid = await readiness(host.staffId, unverifiedId);

      const freeId = await createFreeDraft(tx, host, { competitionAudience: false });
      const free = await readiness(host.staffId, freeId);

      expect({
        noAudience: noAudience.blockers,
        unverified: unverified.blockers,
        staffOnPaid: staffOnPaid.blockers,
        free: { canPublish: free.canPublish, blockers: free.blockers },
      }).toEqual({
        noAudience: ["competition_publish_validation_failed"],
        unverified: ["competition_institution_not_verified"],
        staffOnPaid: [],
        free: { canPublish: true, blockers: [] },
      });
    });
  });
});

describe.skipIf(skipWithoutDatabase)("the readiness answer for staff on a paid draft", () => {
  it("a staff member on a paid draft gets the same readiness as the owner", async () => {
    await inRollback(async (tx) => {
      const host = await seedHost(tx);
      const competitionId = await createPaidDraft(tx, host);
      await plantNameChecked(tx, host.institutionId);
      const outsiderId = await seedUser(tx, "outsider");
      const readinessOf = (actorUserId: string) =>
        resolveCompetitionPublishReadiness(actorUserId, competitionId, tx);

      const staff = await readinessOf(host.staffId);
      const owner = await readinessOf(host.ownerId);
      const outsider = await readinessOf(outsiderId);

      expect(staff.blockers).toEqual([]);
      expect(staff.canPublish).toBe(true);
      expect(owner.blockers).toEqual([]);
      expect(owner.canPublish).toBe(true);
      expect(outsider.blockers).toEqual(["forbidden"]);
    });
  });
});

describe.skipIf(skipWithoutDatabase)("readiness names the fee rule a paid publish needs", () => {
  it("readiness names the fee rule a paid publish needs", async () => {
    await inRollback(async (tx) => {
      const host = await seedHost(tx);
      const paidId = await createPaidDraft(tx, host);
      const freeId = await createFreeDraft(tx, host);
      await tx
        .update(financeFeeRules)
        .set({ effectiveTo: new Date(Date.now() - 60_000) })
        .where(eq(financeFeeRules.id, host.feeRuleId));

      const paid = await resolveCompetitionPublishReadiness(host.ownerId, paidId, tx);
      const free = await resolveCompetitionPublishReadiness(host.ownerId, freeId, tx);
      const refused = await publishAs(
        tx,
        host,
        host.ownerId,
        paidId,
        await ownerAcknowledges(tx, host, paidId),
      );

      expect({
        paid: { canPublish: paid.canPublish, blockers: paid.blockers },
        free: { canPublish: free.canPublish, blockers: free.blockers },
        publishStatus: refused.status,
        publishCode: errorOf(refused).code,
      }).toEqual({
        paid: { canPublish: false, blockers: ["fee_rule_not_in_force"] },
        free: { canPublish: true, blockers: [] },
        publishStatus: 422,
        publishCode: "fee_rule_not_in_force",
      });
    });
  });
});

describe.skipIf(skipWithoutDatabase)(
  "a paid publish needs the acknowledgement of the account that presses",
  () => {
    const FEE_CONSENT_REFUSAL = {
      status: 422,
      code: "competition_fee_disclosure_required",
      state: DRAFT_WITHOUT_ACKNOWLEDGEMENT,
    };

    it("a paid publish needs the acknowledgement of the account that presses", async () => {
      await inRollback(async (tx) => {
        const host = await seedHost(tx);
        const paidId = await createPaidDraft(tx, host);
        const freeId = await createFreeDraft(tx, host);

        const ownerWithoutFlag = await publishAs(tx, host, host.ownerId, paidId, {});
        const staffWithoutFlag = await publishAs(tx, host, host.staffId, paidId, {});
        const refusals = [
          await refusalOf(tx, ownerWithoutFlag, paidId),
          await refusalOf(tx, staffWithoutFlag, paidId),
        ];

        const body = await ownerAcknowledges(tx, host, paidId);
        const staff = await publishAs(tx, host, host.staffId, paidId, body);
        const acknowledgements = await acknowledgementRowsOf(tx, paidId);
        const staffFree = await publishAs(tx, host, host.staffId, freeId);

        expect({
          refusals,
          staff: { status: staff.status, stored: await statusOf(tx, paidId) },
          acknowledgedBy: acknowledgements.map((row) => ({
            userId: row.acknowledgedByUserId,
            role: row.acknowledgedByRole,
          })),
          staffFree: {
            status: staffFree.status,
            stored: await statusOf(tx, freeId),
            acknowledgements: (await acknowledgementRowsOf(tx, freeId)).length,
          },
        }).toEqual({
          refusals: [FEE_CONSENT_REFUSAL, FEE_CONSENT_REFUSAL],
          staff: { status: 200, stored: "published" },
          acknowledgedBy: body.shownWaves.map(() => ({
            userId: host.staffId,
            role: "institution_staff",
          })),
          staffFree: { status: 200, stored: "published", acknowledgements: 0 },
        });
      });
    });

    it("a staff press that shows the terms but does not tick the consent is refused", async () => {
      await inRollback(async (tx) => {
        const host = await seedHost(tx);
        const paidId = await createPaidDraft(tx, host);
        const shownTerms = await ownerAcknowledges(tx, host, paidId);
        const untickedBody = { ...shownTerms, feeDisclosureAcknowledged: false };

        const staffUnticked = await publishAs(tx, host, host.staffId, paidId, untickedBody);

        expect(await refusalOf(tx, staffUnticked, paidId)).toEqual(FEE_CONSENT_REFUSAL);
      });
    });

    it("an institution member cannot publish a paid draft", async () => {
      await inRollback(async (tx) => {
        const host = await seedHost(tx);
        const paidId = await createPaidDraft(tx, host);
        const memberId = await seedUser(tx, "member");
        await tx.insert(institutionMemberships).values({
          institutionId: host.institutionId,
          userId: memberId,
          membershipRole: "institution_member",
          status: "active",
        });

        const body = await ownerAcknowledges(tx, host, paidId);
        const answer = await publishAs(tx, host, memberId, paidId, body);

        expect(await refusalOf(tx, answer, paidId)).toEqual({
          status: 403,
          code: "forbidden",
          state: DRAFT_WITHOUT_ACKNOWLEDGEMENT,
        });
      });
    });
  },
);

describe.skipIf(skipWithoutDatabase)("the language of a fee consent at publish", () => {
  const TWO_WAVES = [
    { amount: 50_000, endsOn: dateAfter(1) },
    { amount: 75_000, endsOn: null },
  ];

  const languagesAfterPublish = async (tx: Database, shownLanguage?: string) => {
    const host = await seedHost(tx);
    const paidId = await createPaidDraft(tx, host, TWO_WAVES);
    const shownTerms = await ownerAcknowledges(tx, host, paidId);

    const answer = await publishAs(tx, host, host.ownerId, paidId, {
      ...shownTerms,
      shownLanguage,
    });
    const acknowledgements = await acknowledgementRowsOf(tx, paidId);

    return {
      status: answer.status,
      stored: await statusOf(tx, paidId),
      languages: acknowledgements.map((row) => row.acknowledgedLanguage),
    };
  };

  it("a paid publish stores the language the fee was read in", async () => {
    await inRollback(async (tx) => {
      expect(await languagesAfterPublish(tx, "en")).toEqual({
        status: 200,
        stored: "published",
        languages: ["en", "en"],
      });
    });
  });

  it("a paid publish without a language stores none and publishes", async () => {
    await inRollback(async (tx) => {
      expect(await languagesAfterPublish(tx)).toEqual({
        status: 200,
        stored: "published",
        languages: [null, null],
      });
    });
  });
});

describe.skipIf(skipWithoutDatabase)("the submission window of the event", () => {
  it("publish refuses a cabang whose submission deadline the event no longer holds", async () => {
    await inRollback(async (tx) => {
      const host = await seedHost(tx);
      const competitionId = await createDraft(tx, host);
      await saveOnlyCabang(tx, host, competitionId, {
        submissionDeadline: { date: dateAfter(7), time: "10:00" },
      });
      const moved = await patchCompetition(tx, host.ownerId, competitionId, {
        eventEndAt: wibInstantOf(6, "10:00").toISOString(),
      });
      expect(moved.status).toBe(200);

      const answer = await publishAs(tx, host, host.ownerId, competitionId);

      const error = errorOf(answer);
      expect({
        status: answer.status,
        code: error.code,
        failures: error.details?.failures,
        stored: await statusOf(tx, competitionId),
      }).toEqual({
        status: 422,
        code: "competition_publish_validation_failed",
        failures: [
          {
            field: "categories.0.submissionDeadline",
            code: "out_of_order",
            message: SUBMISSION_OUTSIDE_EVENT,
          },
        ],
        stored: "draft",
      });
      expect((await cabangRowsOf(tx, competitionId)).length).toBe(1);
    });
  });
});

describe.skipIf(skipWithoutDatabase)("the publish of content the page has read", () => {
  // A rule the institution is asked about, so a paid publish that goes through queues a notice.
  const plantRuleAwaitingConsent = async (tx: Database, host: Host): Promise<void> => {
    await tx.insert(financeFeeRules).values({
      institutionId: host.institutionId,
      currency: "IDR",
      basisPoints: 500,
      flatAmount: 0,
      asksConsent: true,
      effectiveFrom: new Date(Date.now() + 20 * DAY_MS),
    });
  };

  const saveTitle = async (
    tx: Database,
    actorUserId: string,
    competitionId: string,
    title: string,
  ): Promise<void> => {
    const saved = await patchCompetition(tx, actorUserId, competitionId, { title });
    expect(saved.status).toBe(200);
  };

  const expectRefusedForSaveBy = async (
    savedBy: (host: Host) => string,
    tx: Database,
  ): Promise<void> => {
    const host = await seedHost(tx);
    await plantRuleAwaitingConsent(tx, host);
    const competitionId = await createPaidDraft(tx, host);
    const body = await ownerAcknowledges(tx, host, competitionId);
    const seenLastEditedAt = await readCompetitionLastEditedAt(tx, competitionId);
    await saveTitle(tx, savedBy(host), competitionId, "Judul setelah halaman dibaca");

    const answer = await publishAs(tx, host, host.ownerId, competitionId, {
      ...body,
      seenLastEditedAt,
    });

    expect({
      ...(await refusalOf(tx, answer, competitionId)),
      details: errorOf(answer).details,
      searchSyncs: enqueueSpies.enqueueCompetitionSearchSync.mock.calls.length,
      feeNotices: enqueueSpies.enqueueFeeRuleNoticeAfterLombaChange.mock.calls.length,
    }).toEqual({
      status: 409,
      code: "competition_changed_since_seen",
      state: DRAFT_WITHOUT_ACKNOWLEDGEMENT,
      details: { changedParts: ["main_fields"] },
      searchSyncs: 0,
      feeNotices: 0,
    });
  };

  it("a publish refuses content saved after the page was read", async () => {
    await inRollback((tx) => expectRefusedForSaveBy((host) => host.staffId, tx));
  });

  it("a publish refuses content the publishing account itself saved after the page was read", async () => {
    await inRollback((tx) => expectRefusedForSaveBy((host) => host.ownerId, tx));
  });

  it("a save that lands while the publish waits for the row is refused", async () => {
    await inRollback(async (tx) => {
      const host = await seedHost(tx);
      const competitionId = await createFreeDraft(tx, host);
      const seenLastEditedAt = await readCompetitionLastEditedAt(tx, competitionId);
      const injections: number[] = [];
      const racingTx = withWriteBeforeFirstUpdateInTransaction(tx, async () => {
        injections.push(1);
        await updateCompetitionDraft(
          host.staffId,
          competitionId,
          { title: "Judul saat menunggu" },
          tx,
        );
      });

      const error = await refusalOfService(
        transitionCompetitionStatus(host.ownerId, competitionId, "published", racingTx, {
          seenLastEditedAt,
        }),
      );

      expect({
        status: error.httpStatus,
        code: error.code,
        changedParts: error.details?.changedParts,
        stored: await statusOf(tx, competitionId),
        injections: injections.length,
      }).toEqual({
        status: 409,
        code: "competition_changed_since_seen",
        changedParts: ["main_fields"],
        stored: "draft",
        injections: 1,
      });
    });
  });

  it("a press with the current time publishes", async () => {
    await inRollback(async (tx) => {
      const host = await seedHost(tx);
      const competitionId = await createFreeDraft(tx, host);
      await saveTitle(tx, host.staffId, competitionId, "Judul yang sudah dibaca");
      const seenLastEditedAt = await readCompetitionLastEditedAt(tx, competitionId);

      const answer = await publishAs(tx, host, host.ownerId, competitionId, { seenLastEditedAt });

      expect(seenLastEditedAt).toEqual(expect.any(String));
      expect(answer.status).toBe(200);
      expect(await statusOf(tx, competitionId)).toBe("published");
    });
  });

  it("a press with null on a lomba never edited publishes", async () => {
    await inRollback(async (tx) => {
      const host = await seedHost(tx);
      const competitionId = await createFreeDraft(tx, host);
      // The seeding saves stamp their parts, so their rows go for a competition nobody edited.
      await tx
        .delete(competitionPartEdits)
        .where(eq(competitionPartEdits.competitionId, competitionId));

      const answer = await publishAs(tx, host, host.ownerId, competitionId, {
        seenLastEditedAt: null,
      });

      expect(answer.status).toBe(200);
      expect(await statusOf(tx, competitionId)).toBe("published");
    });
  });

  it("a press without the field publishes", async () => {
    await inRollback(async (tx) => {
      const host = await seedHost(tx);
      const competitionId = await createFreeDraft(tx, host);
      await saveTitle(tx, host.staffId, competitionId, "Judul yang tidak dibaca");

      const answer = await publishAs(tx, host, host.ownerId, competitionId, {});

      expect(answer.status).toBe(200);
      expect(await statusOf(tx, competitionId)).toBe("published");
    });
  });
});
