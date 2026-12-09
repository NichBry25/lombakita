// @vitest-environment node
//
// THE PRIZES OF A PUBLISHED COMPETITION, THROUGH THE REAL ROUTES, AGAINST A REAL POSTGRES.
//
// Every competition is created through createCompetitionDraft, every cabang is written through the
// categories route, every prize list through the prizes route, and a published competition is reached
// through the publish route. Every test runs inside a transaction that is always rolled back.
//
// Rows that no production path reaches are written directly and named where they are: a host whose
// trust staff removed, and a competition that is archived.

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { TransactionRollbackError, asc, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import type { AuthenticatedSession } from "@/server/auth/access-core";
import * as schema from "@/server/db/schema";
import {
  competitionPrizes,
  competitions,
  financeFeeRules,
  institutionMemberships,
  institutionPaymentInstructions,
  institutions,
  pendingCabangEditNotices,
  users,
} from "@/server/db/schema";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";
import { shownFeeTermsOf } from "@/server/testing/shown-fee-terms";
import type { Database } from "@/server/db/client";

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

const batchControl = vi.hoisted(() => ({ fail: false }));

const enqueueSpies = vi.hoisted(() => ({
  enqueueCompetitionEdited: vi.fn(),
  enqueueCompetitionCancelled: vi.fn(),
  enqueueCompetitionSearchSync: vi.fn(),
  enqueueTeamInvitationDispatch: vi.fn(),
  enqueueRegistrationConfirmed: vi.fn(),
  enqueueRegistrationCancelled: vi.fn(),
  enqueuePaymentProofSubmitted: vi.fn(),
  enqueuePaymentOutcome: vi.fn(),
}));

vi.mock("@/server/async/enqueue", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/async/enqueue")>();
  return { ...actual, ...enqueueSpies };
});

vi.mock("@/server/competitions/cabang-edit-notice-batch", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/server/competitions/cabang-edit-notice-batch")>();
  return {
    ...actual,
    recordCabangEditNotices: async (
      ...args: Parameters<typeof actual.recordCabangEditNotices>
    ): Promise<void> => {
      if (batchControl.fail) throw new Error("notice row refused");
      return actual.recordCabangEditNotices(...args);
    },
    recordCompetitionWideEditNotices: async (
      ...args: Parameters<typeof actual.recordCompetitionWideEditNotices>
    ): Promise<void> => {
      if (batchControl.fail) throw new Error("notice row refused");
      return actual.recordCompetitionWideEditNotices(...args);
    },
  };
});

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

import {
  GET as getCategoriesRoute,
  PUT as putCategoriesRoute,
} from "@/app/api/v1/competitions/[competitionId]/categories/route";
import {
  GET as getPrizesRoute,
  PUT as putPrizesRoute,
} from "@/app/api/v1/competitions/[competitionId]/prizes/route";
import { POST as publishRoute } from "@/app/api/v1/institutions/[institutionSlug]/competitions/[competitionId]/publish/route";
import {
  createCompetitionDraft,
  updateCompetitionDraft,
} from "@/server/competitions/competition-service";
import { setCompetitionEligibilityForEditor } from "@/server/competitions/competition-eligibility-service";
import { replaceCompetitionContactsForEditor } from "@/server/competitions/competition-contacts-service";

beforeAll(() => {
  routeState.testRunStarted = true;
});

beforeEach(() => {
  routeState.transaction = null;
  routeState.actorUserId = null;
  batchControl.fail = false;
  for (const spy of Object.values(enqueueSpies)) {
    spy.mockReset();
    spy.mockResolvedValue({});
  }
});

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

const R = wibInstantOf(0, "10:00");

// ── Seeds ────────────────────────────────────────────────────────────────────────────────────

type Host = {
  ownerId: string;
  institutionId: string;
  institutionSlug: string;
};

const seedUser = async (tx: Database, label: string): Promise<string> => {
  const id = uniqueSuffix();
  const [user] = await tx
    .insert(users)
    .values({
      email: `prizecorr_${label}_${id}@example.test`,
      username: `prizecorr_${label}_${id}`,
      emailVerified: new Date(),
      role: "recruiter",
      candidateVerifiedAt: new Date(),
      recruiterVerifiedAt: new Date(),
      recruiterVerificationTier: "elevated",
    })
    .returning({ id: users.id });
  return user!.id;
};

const seedHost = async (tx: Database): Promise<Host> => {
  const id = uniqueSuffix();
  const ownerId = await seedUser(tx, "owner");
  const [institution] = await tx
    .insert(institutions)
    .values({
      slug: `prizecorr-inst-${id}`,
      institutionType: "company",
      displayName: `Koreksi ${id}`,
      verificationStatus: "verified",
    })
    .returning({ id: institutions.id, slug: institutions.slug });
  await tx.insert(institutionMemberships).values({
    institutionId: institution!.id,
    userId: ownerId,
    membershipRole: "institution_owner",
    status: "active",
  });
  await tx.insert(institutionPaymentInstructions).values({
    institutionId: institution!.id,
    bankName: "Bank Contoh",
    accountNumber: "1234567890",
    accountHolderName: "Panitia Lomba",
  });
  await tx.insert(financeFeeRules).values({
    institutionId: institution!.id,
    currency: "IDR",
    basisPoints: 250,
    flatAmount: 0,
    effectiveFrom: new Date(Date.now() - 30 * DAY_MS),
  });
  return { ownerId, institutionId: institution!.id, institutionSlug: institution!.slug };
};

// A draft that passes today's publish checklist, created through the production path.
const createDraft = async (tx: Database, host: Host): Promise<string> => {
  const draft = await createCompetitionDraft(
    host.ownerId,
    {
      institutionSlug: host.institutionSlug,
      title: "Olimpiade Sains Nasional",
      description: "Deskripsi kompetisi untuk pengujian.",
      slug: null,
      topics: ["essay", "debate"],
      mode: "individual",
      registrationStartAt: new Date(Date.now() + DAY_MS),
      registrationEndAt: R,
      eventStartAt: wibInstantOf(5, "10:00"),
      eventEndAt: wibInstantOf(7, "10:00"),
      resultAnnouncementAt: wibInstantOf(9, "10:00"),
    },
    tx,
  );
  await updateCompetitionDraft(host.ownerId, draft.id, { location: "online" }, tx);
  await setCompetitionEligibilityForEditor(host.ownerId, draft.id, { audience: ["umum"] }, tx);
  await replaceCompetitionContactsForEditor(
    host.ownerId,
    draft.id,
    { contacts: [{ name: "Panitia Uji", phone: "081234567890", roleLabel: "Panitia" }] },
    tx,
  );
  return draft.id;
};

// ── Routes ───────────────────────────────────────────────────────────────────────────────────

type Answer = { status: number; body: Record<string, unknown> };

const answerOf = async (response: Response): Promise<Answer> => ({
  status: response.status,
  body: (await response.json()) as Record<string, unknown>,
});

type ErrorBody = { code?: string; message?: string };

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

const getCategories = async (
  tx: Database,
  actorUserId: string,
  competitionId: string,
): Promise<Answer> => {
  stageActor(tx, actorUserId);
  const response = await getCategoriesRoute(
    new Request(`https://lombakita.test/api/v1/competitions/${competitionId}/categories`),
    { params: Promise.resolve({ competitionId }) },
  );
  return answerOf(response);
};

const putPrizes = async (
  tx: Database,
  actorUserId: string,
  competitionId: string,
  categoryId: string | null,
  prizes: unknown[],
): Promise<Answer> => {
  stageActor(tx, actorUserId);
  const response = await putPrizesRoute(
    new Request(`https://lombakita.test/api/v1/competitions/${competitionId}/prizes`, {
      method: "PUT",
      headers: { "content-type": "application/json", "X-Expected-User-Id": actorUserId },
      body: JSON.stringify({ ...(categoryId === null ? {} : { categoryId }), prizes }),
    }),
    { params: Promise.resolve({ competitionId }) },
  );
  return answerOf(response);
};

const getPrizes = async (
  tx: Database,
  actorUserId: string,
  competitionId: string,
  categoryId: string | null,
): Promise<Answer> => {
  stageActor(tx, actorUserId);
  const query = categoryId === null ? "" : `?categoryId=${categoryId}`;
  const response = await getPrizesRoute(
    new Request(`https://lombakita.test/api/v1/competitions/${competitionId}/prizes${query}`),
    { params: Promise.resolve({ competitionId }) },
  );
  return answerOf(response);
};

const publish = async (tx: Database, host: Host, competitionId: string): Promise<Answer> => {
  stageActor(tx, host.ownerId);
  const shownTerms = await shownFeeTermsOf(tx, host.institutionId, competitionId);
  const response = await publishRoute(
    new Request(
      `https://lombakita.test/api/v1/institutions/${host.institutionSlug}/competitions/${competitionId}/publish`,
      {
        method: "POST",
        headers: { "content-type": "application/json", "X-Expected-User-Id": host.ownerId },
        body: JSON.stringify({ feeDisclosureAcknowledged: false, ...shownTerms }),
      },
    ),
    { params: Promise.resolve({ institutionSlug: host.institutionSlug, competitionId }) },
  );
  return answerOf(response);
};

// ── Cabang and prize builders ────────────────────────────────────────────────────────────────

type StoredCabang = CabangRequest & { id: string };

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

// A draft with Biologi (free, individual) and Fisika (team of 2 to 4, minimum 3), both complete.
const draftWithTwoCabang = async (
  tx: Database,
  host: Host,
): Promise<{ competitionId: string; biologi: StoredCabang; fisika: StoredCabang }> => {
  const competitionId = await createDraft(tx, host);
  const firstAnswer = await getCategories(tx, host.ownerId, competitionId);
  const [first] = firstAnswer.body.categories as StoredCabang[];
  const saved = await putCategories(tx, host.ownerId, competitionId, [
    {
      ...first!,
      ...newCabang("Biologi", { registrationEnd: { date: dateAfter(1), time: null } }),
    },
    newCabang("Fisika", {
      mode: "team",
      minTeamSize: 2,
      maxTeamSize: 4,
      minimumParticipantEntries: 3,
    }),
  ]);
  expect(saved.status).toBe(200);
  const categories = saved.body.categories as StoredCabang[];
  return { competitionId, biologi: categories[0]!, fisika: categories[1]! };
};

type PrizeRow = {
  id: string;
  rankLabel: string | null;
  title: string;
  description: string | null;
  cashAmount: string | null;
  isCertificate: boolean;
  sortOrder: number;
};

const prizeRowsOf = (tx: Database, categoryId: string): Promise<PrizeRow[]> =>
  tx
    .select({
      id: competitionPrizes.id,
      rankLabel: competitionPrizes.rankLabel,
      title: competitionPrizes.title,
      description: competitionPrizes.description,
      cashAmount: competitionPrizes.cashAmount,
      isCertificate: competitionPrizes.isCertificate,
      sortOrder: competitionPrizes.sortOrder,
    })
    .from(competitionPrizes)
    .where(eq(competitionPrizes.categoryId, categoryId))
    .orderBy(asc(competitionPrizes.sortOrder));

const pendingEditsOf = (tx: Database, competitionId: string) =>
  tx
    .select({
      categoryId: pendingCabangEditNotices.categoryId,
      changedFields: pendingCabangEditNotices.changedFields,
    })
    .from(pendingCabangEditNotices)
    .where(eq(pendingCabangEditNotices.competitionId, competitionId))
    .orderBy(asc(pendingCabangEditNotices.categoryId));

type PrizeRequest = {
  id?: string;
  rankLabel: string | null;
  title: string;
  cashAmount: number | null;
  isCertificate: boolean;
  description: string | null;
};

const kept = (row: PrizeRow, overrides: Partial<PrizeRequest> = {}): PrizeRequest => ({
  id: row.id,
  rankLabel: row.rankLabel,
  title: row.title,
  cashAmount: row.cashAmount === null ? null : Number(row.cashAmount),
  isCertificate: row.isCertificate,
  description: row.description,
  ...overrides,
});

type PublishedWithPrizes = {
  host: Host;
  competitionId: string;
  biologi: StoredCabang;
  fisika: StoredCabang;
  p1: PrizeRow;
  p2: PrizeRow;
  f1: PrizeRow;
};

// Biologi holds P1 and P2 and Fisika holds F1, saved while the competition is a draft.
const publishedWithPrizes = async (tx: Database, host: Host): Promise<PublishedWithPrizes> => {
  const { competitionId, biologi, fisika } = await draftWithTwoCabang(tx, host);
  const biologiSaved = await putPrizes(tx, host.ownerId, competitionId, biologi.id, [
    {
      rankLabel: "Juara 1",
      title: "Juara satu",
      cashAmount: 1_000_000,
      isCertificate: true,
      description: "Piala.",
    },
    {
      rankLabel: "Juara 2",
      title: "Juara dua",
      cashAmount: 500_000,
      isCertificate: false,
      description: null,
    },
  ]);
  expect(biologiSaved.status).toBe(200);
  const fisikaSaved = await putPrizes(tx, host.ownerId, competitionId, fisika.id, [
    {
      rankLabel: null,
      title: "Sertifikat peserta",
      cashAmount: null,
      isCertificate: true,
      description: null,
    },
  ]);
  expect(fisikaSaved.status).toBe(200);
  const published = await publish(tx, host, competitionId);
  expect(published.status).toBe(200);
  const [p1, p2] = await prizeRowsOf(tx, biologi.id);
  const [f1] = await prizeRowsOf(tx, fisika.id);
  return { host, competitionId, biologi, fisika, p1: p1!, p2: p2!, f1: f1! };
};

// Planted directly: staff remove host trust through a screen this file does not touch.
const plantHostTrustRemoval = async (tx: Database, userId: string): Promise<void> => {
  await tx.update(users).set({ hostTrustRemovedAt: new Date() }).where(eq(users.id, userId));
};

// A database whose first UPDATE inside the service's own transaction runs `writeBeforeUpdate`
// first, as an unpublish from another request would between the read and the guarded write. The
// write itself goes through the unwrapped transaction. `transaction` is wrapped as well, because
// the update to intercept is made on the transaction the service opens.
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

// ── The tests ────────────────────────────────────────────────────────────────────────────────

const CORRECTIONS_SENTENCE =
  "Setelah lomba terbit, hadiah hanya bisa ditambah, nominalnya dinaikkan, atau judulnya diperbaiki.";
const LOCKED_CODE = "competition_prizes_locked_after_publish";

describe.skipIf(skipWithoutDatabase)("a prize correction on a published competition", () => {
  it("a published save raises an amount, corrects a title and adds a prize at the end", async () => {
    await inRollback(async (tx) => {
      const seed = await publishedWithPrizes(tx, await seedHost(tx));
      const { host, competitionId, biologi, fisika, p1, p2 } = seed;
      const idsBefore = [p1.id, p2.id];

      const answer = await putPrizes(tx, host.ownerId, competitionId, biologi.id, [
        kept(p1, { cashAmount: 1_500_000, title: "Juara satu (revisi)" }),
        kept(p2),
        {
          rankLabel: "Juara 3",
          title: "Juara tiga",
          cashAmount: 250_000,
          isCertificate: false,
          description: null,
        },
      ]);

      const stored = await prizeRowsOf(tx, biologi.id);
      const answered = answer.body.prizes as Array<{ id: string }>;
      expect(answer.status).toBe(200);
      expect(stored.map((row) => row.title)).toEqual([
        "Juara satu (revisi)",
        "Juara dua",
        "Juara tiga",
      ]);
      expect(stored.map((row) => row.cashAmount)).toEqual(["1500000.00", "500000.00", "250000.00"]);
      expect(stored.slice(0, 2).map((row) => row.id)).toEqual(idsBefore);
      expect(stored.map((row) => row.sortOrder)).toEqual([0, 1, 2]);
      expect(answered.map((row) => row.id)).toEqual(stored.map((row) => row.id));
      expect(await pendingEditsOf(tx, competitionId)).toEqual([
        { categoryId: biologi.id, changedFields: ["prizes"] },
      ]);
      expect((await pendingEditsOf(tx, competitionId)).map((row) => row.categoryId)).not.toContain(
        fisika.id,
      );
    });
  });

  it("a save that changes nothing answers 200 and records nothing", async () => {
    await inRollback(async (tx) => {
      const { host, competitionId, biologi, p1, p2 } = await publishedWithPrizes(
        tx,
        await seedHost(tx),
      );
      const before = await prizeRowsOf(tx, biologi.id);

      const answer = await putPrizes(tx, host.ownerId, competitionId, biologi.id, [
        kept(p1),
        kept(p2),
      ]);

      expect(answer.status).toBe(200);
      expect(await prizeRowsOf(tx, biologi.id)).toEqual(before);
      expect(await pendingEditsOf(tx, competitionId)).toEqual([]);
    });
  });

  it.each([
    [
      "lowers an amount",
      (s: PublishedWithPrizes) => [kept(s.p1, { cashAmount: 900_000 }), kept(s.p2)],
    ],
    [
      "empties an amount",
      (s: PublishedWithPrizes) => [kept(s.p1, { cashAmount: null }), kept(s.p2)],
    ],
    [
      "turns a certificate off",
      (s: PublishedWithPrizes) => [kept(s.p1, { isCertificate: false }), kept(s.p2)],
    ],
    [
      "changes a rank label",
      (s: PublishedWithPrizes) => [kept(s.p1), kept(s.p2, { rankLabel: "Juara 9" })],
    ],
    [
      "changes a description",
      (s: PublishedWithPrizes) => [kept(s.p1, { description: "Piala besar." }), kept(s.p2)],
    ],
    [
      "gives a description to a prize that had none",
      (s: PublishedWithPrizes) => [kept(s.p1), kept(s.p2, { description: "Baru." })],
    ],
    ["leaves a stored prize out", (s: PublishedWithPrizes) => [kept(s.p1)]],
    [
      "sends a stored prize without its id",
      (s: PublishedWithPrizes) => {
        const { id: _id, ...withoutId } = kept(s.p2);
        return [kept(s.p1), withoutId];
      },
    ],
    [
      "names an id twice",
      (s: PublishedWithPrizes) => [
        kept(s.p1, { cashAmount: 1_500_000 }),
        kept(s.p1, { cashAmount: 1_600_000 }),
        kept(s.p2),
      ],
    ],
    [
      "names an id that is not stored",
      (s: PublishedWithPrizes) => [kept(s.p1), kept(s.p2, { id: "tidak-ada" })],
    ],
    [
      "names the id of a prize of another cabang",
      (s: PublishedWithPrizes) => [kept(s.p1), kept(s.p2, { id: s.f1.id })],
    ],
  ])(
    "refuses a save that %s, leaves every prize row unchanged and records nothing",
    async (_label, listOf) => {
      await inRollback(async (tx) => {
        const seed = await publishedWithPrizes(tx, await seedHost(tx));
        const before = await prizeRowsOf(tx, seed.biologi.id);
        const fisikaBefore = await prizeRowsOf(tx, seed.fisika.id);

        const answer = await putPrizes(
          tx,
          seed.host.ownerId,
          seed.competitionId,
          seed.biologi.id,
          listOf(seed),
        );

        expect({
          status: answer.status,
          code: errorOf(answer).code,
          message: errorOf(answer).message,
          rows: await prizeRowsOf(tx, seed.biologi.id),
          fisikaRows: await prizeRowsOf(tx, seed.fisika.id),
          pending: await pendingEditsOf(tx, seed.competitionId),
        }).toEqual({
          status: 409,
          code: LOCKED_CODE,
          message: CORRECTIONS_SENTENCE,
          rows: before,
          fisikaRows: fisikaBefore,
          pending: [],
        });
      });
    },
  );

  it("refuses the id of a prize of another competition and leaves that prize unchanged", async () => {
    await inRollback(async (tx) => {
      const first = await publishedWithPrizes(tx, await seedHost(tx));
      const second = await publishedWithPrizes(tx, await seedHost(tx));
      const firstBefore = await prizeRowsOf(tx, first.biologi.id);
      const secondBefore = await prizeRowsOf(tx, second.biologi.id);

      const answer = await putPrizes(
        tx,
        first.host.ownerId,
        first.competitionId,
        first.biologi.id,
        [kept(first.p1), kept(second.p1, { cashAmount: 2_000_000 })],
      );

      expect({
        status: answer.status,
        code: errorOf(answer).code,
        message: errorOf(answer).message,
        firstRows: await prizeRowsOf(tx, first.biologi.id),
        secondRows: await prizeRowsOf(tx, second.biologi.id),
      }).toEqual({
        status: 409,
        code: LOCKED_CODE,
        message: CORRECTIONS_SENTENCE,
        firstRows: firstBefore,
        secondRows: secondBefore,
      });
    });
  });

  it("refuses a save of every stored prize plus one with the id of a prize of another competition", async () => {
    await inRollback(async (tx) => {
      const first = await publishedWithPrizes(tx, await seedHost(tx));
      const second = await publishedWithPrizes(tx, await seedHost(tx));
      const firstBefore = await prizeRowsOf(tx, first.biologi.id);
      const secondBefore = await prizeRowsOf(tx, second.biologi.id);

      const answer = await putPrizes(
        tx,
        first.host.ownerId,
        first.competitionId,
        first.biologi.id,
        [...firstBefore.map((row) => kept(row)), kept(second.p1)],
      );

      expect({
        status: answer.status,
        code: errorOf(answer).code,
        firstRows: await prizeRowsOf(tx, first.biologi.id),
        secondRows: await prizeRowsOf(tx, second.biologi.id),
        firstPending: await pendingEditsOf(tx, first.competitionId),
        secondPending: await pendingEditsOf(tx, second.competitionId),
      }).toEqual({
        status: 409,
        code: LOCKED_CODE,
        firstRows: firstBefore,
        secondRows: secondBefore,
        firstPending: [],
        secondPending: [],
      });
    });
  });

  it("a prize with no amount takes one", async () => {
    await inRollback(async (tx) => {
      const { host, competitionId, fisika, f1 } = await publishedWithPrizes(tx, await seedHost(tx));

      const answer = await putPrizes(tx, host.ownerId, competitionId, fisika.id, [
        kept(f1, { cashAmount: 100_000 }),
      ]);

      const stored = await prizeRowsOf(tx, fisika.id);
      expect(answer.status).toBe(200);
      expect(stored.map((row) => row.cashAmount)).toEqual(["100000.00"]);
      expect(await pendingEditsOf(tx, competitionId)).toEqual([
        { categoryId: fisika.id, changedFields: ["prizes"] },
      ]);
    });
  });

  it("a draft save ignores a prize id and replaces the list", async () => {
    await inRollback(async (tx) => {
      const host = await seedHost(tx);
      const { competitionId, biologi } = await draftWithTwoCabang(tx, host);

      const answer = await putPrizes(tx, host.ownerId, competitionId, biologi.id, [
        { id: "tidak-ada", title: "Hadiah baru", cashAmount: 100_000, isCertificate: false },
      ]);

      const stored = await prizeRowsOf(tx, biologi.id);
      expect(answer.status).toBe(200);
      expect(stored.map((row) => row.title)).toEqual(["Hadiah baru"]);
      expect(stored[0]!.id).not.toBe("tidak-ada");
    });
  });

  it("the editor read answers correctionsOnly by status", async () => {
    await inRollback(async (tx) => {
      const host = await seedHost(tx);
      const draft = await draftWithTwoCabang(tx, host);
      const draftRead = await getPrizes(tx, host.ownerId, draft.competitionId, draft.biologi.id);
      const published = await publishedWithPrizes(tx, host);
      const publishedRead = await getPrizes(
        tx,
        host.ownerId,
        published.competitionId,
        published.biologi.id,
      );
      // Written directly: no production path archives a hosted competition in this harness.
      await tx
        .update(competitions)
        .set({ status: "archived" })
        .where(eq(competitions.id, published.competitionId));
      const archivedRead = await getPrizes(
        tx,
        host.ownerId,
        published.competitionId,
        published.biologi.id,
      );

      expect({
        draft: [draftRead.body.locked, draftRead.body.correctionsOnly],
        published: [publishedRead.body.locked, publishedRead.body.correctionsOnly],
        archived: [archivedRead.body.locked, archivedRead.body.correctionsOnly],
      }).toEqual({
        draft: [false, false],
        published: [true, true],
        archived: [true, false],
      });
    });
  });

  it("a host whose trust was removed cannot take a correction and can send an unchanged list", async () => {
    await inRollback(async (tx) => {
      const seed = await publishedWithPrizes(tx, await seedHost(tx));
      const { host, competitionId, biologi, p1, p2 } = seed;
      const before = await prizeRowsOf(tx, biologi.id);
      await plantHostTrustRemoval(tx, host.ownerId);

      const raised = await putPrizes(tx, host.ownerId, competitionId, biologi.id, [
        kept(p1, { cashAmount: 1_500_000 }),
        kept(p2),
      ]);
      const rowsAfterRaise = await prizeRowsOf(tx, biologi.id);
      const pendingAfterRaise = await pendingEditsOf(tx, competitionId);
      const unchanged = await putPrizes(tx, host.ownerId, competitionId, biologi.id, [
        kept(p1),
        kept(p2),
      ]);

      expect({
        status: raised.status,
        code: errorOf(raised).code,
        rows: rowsAfterRaise,
        pending: pendingAfterRaise,
        unchanged: unchanged.status,
      }).toEqual({
        status: 403,
        code: "competition_public_edit_blocked_trust_removed",
        rows: before,
        pending: [],
        unchanged: 200,
      });
    });
  });

  it("a correction whose notice row cannot be written is not applied", async () => {
    await inRollback(async (tx) => {
      const { host, competitionId, biologi, p1, p2 } = await publishedWithPrizes(
        tx,
        await seedHost(tx),
      );
      const before = await prizeRowsOf(tx, biologi.id);
      batchControl.fail = true;

      let status: number | "thrown";
      try {
        const answer = await putPrizes(tx, host.ownerId, competitionId, biologi.id, [
          kept(p1, { cashAmount: 1_500_000, title: "Juara satu (revisi)" }),
          kept(p2),
        ]);
        status = answer.status;
      } catch {
        status = "thrown";
      }

      const after = await prizeRowsOf(tx, biologi.id);
      expect(status).not.toBe(200);
      expect(after.map((row) => [row.title, row.cashAmount])).toEqual(
        before.map((row) => [row.title, row.cashAmount]),
      );
      expect(await pendingEditsOf(tx, competitionId)).toEqual([]);
    });
  });

  it("a save for a competition that stopped being published after it was read is refused", async () => {
    await inRollback(async (tx) => {
      const { host, competitionId, biologi, p1, p2 } = await publishedWithPrizes(
        tx,
        await seedHost(tx),
      );
      const before = await prizeRowsOf(tx, biologi.id);
      const injectedWrites: Array<{ id: string }> = [];
      const racingTx = withWriteBeforeFirstUpdateInTransaction(tx, async () => {
        // Written directly: it stands for an unpublish landing between the read and the write.
        const rows = await tx
          .update(competitions)
          .set({ status: "archived" })
          .where(eq(competitions.id, competitionId))
          .returning({ id: competitions.id });
        injectedWrites.push(...rows);
      });

      const answer = await putPrizes(racingTx, host.ownerId, competitionId, biologi.id, [
        kept(p1, { cashAmount: 1_500_000 }),
        kept(p2),
      ]);

      // The injected write sits inside the service's own transaction, which the refusal rolls back.
      expect({
        injectedWrites: injectedWrites.length,
        status: answer.status,
        code: errorOf(answer).code,
        message: errorOf(answer).message,
        rows: await prizeRowsOf(tx, biologi.id),
      }).toEqual({
        injectedWrites: 1,
        status: 409,
        code: "competition_changed_during_edit",
        message:
          "Kompetisi ini baru saja diubah atau diterbitkan. Muat ulang halaman lalu coba lagi.",
        rows: before,
      });
    });
  });
});
